"""FII / DII page, stock by stock. NSE's daily FII / DII figure is one market-wide total without stock names, so this uses the
two official sources that do name stocks:
  deals()    - bulk and block deals (large trades NSE publishes after the close with the client's name); the client is
               read as foreign (F) or Indian institution (D) from its name, anyone else is left out
  holdings() - the quarterly shareholding reports: FII % and DII % of each live stock, and the change from the quarter before
Published data never changes, so both are kept on disk and only new reports are fetched."""
import csv
import io
import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import sources
from store import DB_PATH

IST = timezone(timedelta(hours=5, minutes=30))
DEALS_FILE = DB_PATH.parent / "fii_deals.json"
HOLD_FILE = DB_PATH.parent / "fii_holdings.json"
DEAL_DAYS = 31
DEALS_REFRESH = 30 * 60
HOLD_REFRESH = 6 * 3600

# Indian institutions: mutual funds, insurers, pension funds and banks
_DII = re.compile(r"\bMUTUAL FUND\b|\b(LIFE|GENERAL) INSURANCE ?(CO|COMPANY|CORPORATION|LIMITED|LTD)|LIFE INSURANCE CORPORATION|\bNPS TRUST\b|\bSBI PENSION\b|"
                  r"EMPLOYEES PROVIDENT FUND|\b(STATE BANK OF INDIA|CANARA BANK|HDFC BANK|ICICI BANK|AXIS BANK|KOTAK MAHINDRA BANK|PUNJAB NATIONAL BANK|BANK OF BARODA|SIDBI|NABARD)\b")
# Companies registered in India are not foreign investors, even when the group is ("... INDIA PRIVATE LIMITED")
_LOCAL = re.compile(r"\b(PRIVATE|PVT)\.? *(LIMITED|LTD)|\bLLP\b|\bHUF\b|\(INDIA\)|INDIA LIMITED")
# Foreign: how overseas funds are registered (Mauritius, Singapore PTE, PCC, VCC, PLC, SICAV...) and well-known names
_FII = re.compile(r"MAURITIUS|SINGAPORE|\bPTE\b|\bPLC\b|\bICAV\b|\bSICAV\b|\bPCC\b|\bVCC\b|\bOEIC\b|\bICVC\b|\bLUX\b|\bLLC\b|\bL\.? ?P\.?$|\bINC\.?$|\bFD INC\b|\bB\.? ?V\.?$|\bPTY\b|"
                  r"\bODI\b|MASTER FUND|EMERGING MARKET|GOLDMAN SACHS|MORGAN STANLEY|SOCIETE GENERALE|BNP PARIBAS|CITIGROUP|NOMURA|\bUBS\b|J\.? ?P\.? ?MORGAN|MERRILL|\bBOFA\b|BARCLAYS|"
                  r"DEUTSCHE|CREDIT SUISSE|COPTHALL|MARSHALL WACE|NORGES|GOVERNMENT PENSION FUND|KUWAIT INVESTMENT|ABU DHABI|MONETARY AUTHORITY OF|FIDELITY|VANGUARD|BLACKROCK|ISHARES|"
                  r"CAPITAL GROUP|AMERICAN FUNDS|SMALLCAP WORLD|\bGQG\b|WILLIAM BLAIR|TEMPLETON|ALLIANZ GLOBAL|LOMBARD ODIER|NATIXIS|RETIREMENT|PRUDENTIAL ASSURANCE|NIPPON INDIA INVESTMENT UNIT|"
                  r"ADVANCED SERIES TRUST|HSBC INSTITUTIONAL TRUST|MANULIFE PROVIDENT|SEQUOIA CAPITAL GLOBAL|IBM DIVERSIFIED|AMANSA HOLDING|INDIA ACORN|THINK INDIA OPP|\bELEVATION CAPITAL V\b|PEAK XV PARTNERS|SAIF PARTNERS|NEXUS VENTURES")


def who(name):
    n = " ".join(name.upper().split())
    if _DII.search(n):
        return "D"
    if _FII.search(n) and not (_LOCAL.search(n) and not re.search(r"SINGAPORE|MAURITIUS|\bPTE\b|AMANSA HOLDING", n)):
        return "F"
    return None


def _num(v):
    try:
        return float(str(v).replace(",", ""))
    except ValueError:
        return None


def _load(path, empty):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return empty


def _save(path, data):
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, separators=(",", ":")))
    except OSError:
        pass


def parse_deals(bulk, block):
    """Two NSE csv texts -> deals by foreign / Indian institutions. NSE lists many block deals in the bulk file too:
    one client's trades in a stock on one side of one day count once (the larger of the two files' totals)."""
    groups = {}
    for kind, text in (("bulk", bulk), ("block", block)):
        for row in csv.DictReader(io.StringIO(text.lstrip("\ufeff"))):
            r = {(k or "").strip(): (v or "").strip() if isinstance(v, str) else v for k, v in row.items()}
            client, side = " ".join(r.get("Client Name", "").split()), r.get("Buy / Sell", "").upper()
            qty, price = _num(r.get("Quantity Traded")), _num(r.get("Trade Price / Wght. Avg. Price"))
            w = who(client)
            if not w or not qty or not price or side not in ("BUY", "SELL"):
                continue
            try:
                day = datetime.strptime(r["Date"].title(), "%d-%b-%Y").date().isoformat()
            except (KeyError, ValueError):
                continue
            g = groups.setdefault((day, r["Symbol"], client, side), {"who": w, "company": r.get("Security Name"), "bulk": [0, 0], "block": [0, 0]})
            g[kind][0] += qty
            g[kind][1] += qty * price
    out = []
    for (day, sym, client, side), g in groups.items():
        kind = "bulk" if g["bulk"][0] >= g["block"][0] else "block"
        qty, value = g[kind]
        out.append({"date": day, "symbol": sym, "company": g["company"], "client": client, "who": g["who"], "side": side,
                    "qty": int(qty), "price": round(value / qty, 2), "cr": round(value / 1e7, 2), "block": g["block"][0] > 0})
    out.sort(key=lambda d: (d["date"], d["cr"]), reverse=True)
    return out


_d = {"at": 0.0, "busy": False, "data": _load(DEALS_FILE, None)}
_lock = threading.Lock()


def _refresh_deals():
    try:
        today = datetime.now(IST).date()
        url = sources.NSE_API + "historicalOR/bulk-block-short-deals?optionType={}&from={:%d-%m-%Y}&to={:%d-%m-%Y}&csv=true"
        texts = [sources.nse.get(url.format(t, today - timedelta(days=DEAL_DAYS), today), raw=True, timeout=40).decode("utf-8", "replace")
                 for t in ("bulk_deals", "block_deals")]
        rows = parse_deals(*texts)
        if rows:
            _d["data"] = {"rows": rows, "fetched_at": datetime.now(IST).isoformat()}
            _save(DEALS_FILE, _d["data"])
    except sources.SourceError:
        _d["at"] = time.time() - DEALS_REFRESH + 120  # try again in 2 minutes
    finally:
        _d["busy"] = False


def deals():
    with _lock:
        if time.time() - _d["at"] > DEALS_REFRESH and not _d["busy"]:
            _d.update(at=time.time(), busy=True)
            threading.Thread(target=_refresh_deals, name="fii-deals", daemon=True).start()
    return _d["data"] or {"rows": [], "loading": True}


# ---- quarterly shareholding
_TAG = re.compile(r"<[^>]*:ShareholdingAsAPercentageOfTotalNumberOfShares[^>]*contextRef=\"(\w+)_ContextI\"[^>]*>([^<]*)<")
_PARTS = {"fii": "InstitutionsForeign", "dii": "InstitutionsDomestic", "mf": "MutualFundsOrUTI", "pro": "ShareholdingOfPromoterAndPromoterGroup"}
_h = {"at": 0.0, "busy": False, "data": _load(HOLD_FILE, {}), "total": 0}  # data: symbol -> {quarter end: {url, fii, dii, mf, pro}}


def parse_holding(xml):
    v = dict(_TAG.findall(xml))
    whole = _num(v.get("ShareholdingPattern"))
    if not whole or "InstitutionsForeign" not in v and "InstitutionsDomestic" not in v:
        return None
    return {k: round(100 * (_num(v.get(tag, 0)) or 0) / whole, 2) for k, tag in _PARTS.items()}


def _quarter_ends(today):
    """The last three quarter ends, newest first."""
    out, y, q = [], today.year, (today.month - 1) // 3
    for _ in range(3):
        if q == 0:
            y, q = y - 1, 4
        out.append(date(y, q * 3, 31 if q in (1, 4) else 30))
        q -= 1
    return out


def _refresh_holdings(symbols):
    try:
        today = datetime.now(IST).date()
        ends = _quarter_ends(today)
        keys = {f"{d:%d-%b-%Y}".upper(): d.isoformat() for d in ends}
        listing = sources.nse.get(sources.NSE_API + f"corporate-share-holdings-master?index=equities&from_date={ends[-1] + timedelta(days=1):%d-%m-%Y}&to_date={today:%d-%m-%Y}", timeout=60)
        latest = {}  # (symbol, quarter) -> newest filing (a revised report replaces the first one)
        for x in listing:
            q = keys.get((x.get("date") or "").upper())
            if q and x.get("symbol") in symbols and (x.get("xbrl") or "").startswith("https://nsearchives.nseindia."):
                k, n = (x["symbol"], q), int(_num(x.get("recordId")) or 0)
                if k not in latest or n > latest[k][0]:
                    latest[k] = (n, x["xbrl"])
        want = {}
        for s in symbols:  # the two newest quarters each company has reported
            for q in sorted((q for (sym, q) in latest if sym == s), reverse=True)[:2]:
                want[(s, q)] = latest[(s, q)][1]
        _h["total"] = len({s for s, _ in want})
        data, new = _h["data"], 0
        todo = [(s, q, url) for (s, q), url in sorted(want.items(), key=lambda kv: kv[0][1], reverse=True) if data.get(s, {}).get(q, {}).get("url") != url]

        def read(job):
            time.sleep(0.5)  # leave room for the live prices, which use the same connection
            try:
                return job, parse_holding(sources.nse.get(job[2], raw=True, timeout=30).decode("utf-8", "replace"))
            except sources.SourceError:
                return job, None
        with ThreadPoolExecutor(3) as pool:
            for (s, q, url), got in pool.map(read, todo):
                if got:
                    data[s] = {**data.get(s, {}), q: {"url": url, **got}}
                    new += 1
                    if new % 20 == 0:
                        _save(HOLD_FILE, data)
        if new:
            _save(HOLD_FILE, data)
    except sources.SourceError:
        _h["at"] = time.time() - HOLD_REFRESH + 300
    finally:
        _h["busy"] = False


def holdings(stocks):
    """stocks: the live list (symbol -> meta). Rows with the newest reported quarter and the change from the one before it."""
    with _lock:
        if stocks and time.time() - _h["at"] > HOLD_REFRESH and not _h["busy"]:
            _h.update(at=time.time(), busy=True)
            threading.Thread(target=_refresh_holdings, args=(set(stocks),), name="fii-holdings", daemon=True).start()
    rows = []
    for s, qs in list(_h["data"].items()):
        meta = stocks.get(s)
        if not meta:
            continue
        ends = sorted(qs, reverse=True)
        cur, old = qs[ends[0]], None
        if len(ends) > 1 and 80 <= (date.fromisoformat(ends[0]) - date.fromisoformat(ends[1])).days <= 100:
            old = qs[ends[1]]
        rows.append({"symbol": s, "company": meta.get("company"), "sector": meta.get("sector"), "fo": bool(meta.get("fo")), "quarter": ends[0],
                     **{k: cur[k] for k in _PARTS}, **{k + "_chg": round(cur[k] - old[k], 2) if old else None for k in _PARTS}})
    return {"rows": rows, "loading": _h["busy"] and sum(r["fii_chg"] is not None for r in rows) < _h["total"] * 0.97 or not rows, "total": _h["total"] or len(stocks)}
