"""FII / DII page, stock by stock. NSE's daily FII / DII figure is one market-wide total without stock names, so this uses the
two official sources that do name stocks:
  deals()    - bulk and block deals (large trades NSE publishes after the close with the client's name); the client is
               read as foreign (F) or Indian institution (D) from its name, anyone else is left out
  holdings() - the quarterly shareholding reports: FII % and DII % of each live stock, and the change from the quarter before,
               plus the named large trades since that report and the daily delivery % (everyone's, not only FII / DII)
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
DELIV_FILE = DB_PATH.parent / "delivery.json"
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


def share_factor(subject):
    """How many shares one old share became: 'Bonus 3:1' -> 4, 'Split From Rs 10 To Rs 2' -> 5. 1 for anything else."""
    m = re.search(r"bonus\D*(\d+)\s*:\s*(\d+)", subject, re.I)
    if m:
        return (int(m[1]) + int(m[2])) / int(m[2])
    m = re.search(r"(?:split|sub-division|consolidation).*?from\s+r[se]\.?\s*([\d.]+).*?to\s+r[se]\.?\s*([\d.]+)", subject, re.I)
    return float(m[1]) / float(m[2]) if m else 1


def _share_changes(since, today):
    """symbol -> [[ex-date, factor]]: bonuses and splits, so trades after one are counted in the report's shares."""
    out = {}
    for x in sources.nse.get(sources.NSE_API + f"corporates-corporateActions?index=equities&from_date={since:%d-%m-%Y}&to_date={today:%d-%m-%Y}", timeout=40):
        f = share_factor(x.get("subject") or "")
        if f != 1 and x.get("series") in ("EQ", "BE"):
            out.setdefault(x["symbol"], []).append([datetime.strptime(x["exDate"], "%d-%b-%Y").date().isoformat(), f])
    return out


# ---- delivery %: NSE's end-of-day file, last six trading days
_v = _load(DELIV_FILE, {"files": {}, "days": {}})  # files: date in the file name -> trading date inside it


def parse_delivery(text):
    day, out = None, {}
    for r in csv.reader(io.StringIO(text)):
        r = [x.strip() for x in r]
        if len(r) >= 15 and r[1] in ("EQ", "BE", "BZ") and (p := _num(r[14])) is not None:
            day = day or datetime.strptime(r[2], "%d-%b-%Y").date().isoformat()
            out[r[0]] = p
    return day, out


def _refresh_delivery(today):
    files, days, seen = dict(_v["files"]), dict(_v["days"]), set()
    for back in range(16):
        d = today - timedelta(days=back)
        if d.weekday() > 4:
            continue
        name = d.isoformat()
        if files.get(name) not in days:
            try:
                day, got = parse_delivery(sources.nse.get(f"https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{d:%d%m%Y}.csv", raw=True, timeout=30).decode("utf-8", "replace"))
            except sources.SourceError:
                continue  # not published yet
            if not got:
                continue
            days[day] = got
            if day == name or back:  # on a holiday NSE serves the day before under the holiday's name
                files[name] = day
            seen.add(day)
        else:
            seen.add(files[name])
        if len(seen) == 6:
            break
    if seen:
        _v.update(days={k: days[k] for k in seen}, files={k: v for k, v in files.items() if v in seen})
        _save(DELIV_FILE, _v)


_d = {"at": 0.0, "busy": False, "data": _load(DEALS_FILE, None)}
_lock = threading.Lock()


def _refresh_deals():
    try:
        today = datetime.now(IST).date()
        url = sources.NSE_API + "historicalOR/bulk-block-short-deals?optionType={}&from={:%d-%m-%Y}&to={:%d-%m-%Y}&csv=true"
        since = _quarter_ends(today)[-1] + timedelta(days=1)  # back to the oldest report a company can still be on
        texts = [sources.nse.get(url.format(t, since, today), raw=True, timeout=40).decode("utf-8", "replace")
                 for t in ("bulk_deals", "block_deals")]
        rows = parse_deals(*texts)
        if rows:
            long, first = {}, (today - timedelta(days=DEAL_DAYS)).isoformat()
            for r in rows:
                long.setdefault(r["symbol"], []).append([r["date"], r["who"], r["qty"] if r["side"] == "BUY" else -r["qty"], r["cr"] if r["side"] == "BUY" else -r["cr"]])
            try:
                changes = _share_changes(since, today)
            except (sources.SourceError, KeyError, ValueError):
                changes = (_d["data"] or {}).get("changes")  # None = unknown: no % of the company is shown
            _d["data"] = {"rows": [r for r in rows if r["date"] >= first], "fetched_at": datetime.now(IST).isoformat(), "long": long, "changes": changes}
            _save(DEALS_FILE, _d["data"])
        _refresh_delivery(today)
    except sources.SourceError:
        _d["at"] = time.time() - DEALS_REFRESH + 120  # try again in 2 minutes
    finally:
        _d["busy"] = False


def deals():
    with _lock:
        if time.time() - _d["at"] > DEALS_REFRESH and not _d["busy"]:
            _d.update(at=time.time(), busy=True)
            threading.Thread(target=_refresh_deals, name="fii-deals", daemon=True).start()
    d = _d["data"]
    return {"rows": d["rows"], "fetched_at": d["fetched_at"]} if d else {"rows": [], "loading": True}


def _since(symbol, quarter, shares):
    """Named large trades after the report date: net ₹ crore, % of the company and number of trades, for FII (f) and DII (d)."""
    data = _d["data"] or {}
    if "long" not in data:
        return {}
    changes, out = data.get("changes"), {}
    for w, k in (("F", "f"), ("D", "d")):
        ts = [t for t in data["long"].get(symbol, ()) if t[1] == w and t[0] > quarter]
        if not ts:
            continue
        out.update({k + "_cr": round(sum(t[3] for t in ts), 2), k + "_n": len(ts)})
        if shares and changes is not None:
            net = 0
            for day, _, qty, _ in ts:
                for ex, f in changes.get(symbol, ()):
                    if quarter < ex <= day:
                        qty /= f
                net += qty
            out[k + "_pct"] = round(100 * net / shares, 2)
    return out


# ---- quarterly shareholding
_TAG = re.compile(r"<[^>]*:ShareholdingAsAPercentageOfTotalNumberOfShares[^>]*contextRef=\"(\w+)_ContextI\"[^>]*>([^<]*)<")
_PARTS = {"fii": "InstitutionsForeign", "dii": "InstitutionsDomestic", "mf": "MutualFundsOrUTI", "pro": "ShareholdingOfPromoterAndPromoterGroup"}
_h = {"at": 0.0, "busy": False, "data": _load(HOLD_FILE, {}), "total": 0}  # data: symbol -> {quarter end: {url, fii, dii, mf, pro}}


_SHARES = re.compile(r"<[^>]*:NumberOfShares\s[^>]*contextRef=\"ShareholdingPattern_ContextI\"[^>]*>([^<]*)<")


def parse_holding(xml):
    v = dict(_TAG.findall(xml))
    whole = _num(v.get("ShareholdingPattern"))
    if not whole or "InstitutionsForeign" not in v and "InstitutionsDomestic" not in v:
        return None
    sh = _SHARES.search(xml)
    return {**{k: round(100 * (_num(v.get(tag, 0)) or 0) / whole, 2) for k, tag in _PARTS.items()}, "sh": _num(sh[1]) if sh else None}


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
        newest = {s: max(q for sym, q in want if sym == s) for s, _ in want}
        todo = [(s, q, url) for (s, q), url in sorted(want.items(), key=lambda kv: kv[0][1], reverse=True) if (had := data.get(s, {}).get(q, {})).get("url") != url or q == newest[s] and "sh" not in had]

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
    deals()  # keeps the trades and the delivery file fresh
    ddays = sorted(_v["days"], reverse=True)
    rows = []
    for s, qs in list(_h["data"].items()):
        meta = stocks.get(s)
        if not meta:
            continue
        ends = sorted(qs, reverse=True)
        cur, old = qs[ends[0]], None
        if len(ends) > 1 and 80 <= (date.fromisoformat(ends[0]) - date.fromisoformat(ends[1])).days <= 100:
            old = qs[ends[1]]
        dl = [_v["days"][d].get(s) for d in ddays]
        before = [x for x in dl[1:] if x is not None]
        now = dl[0] if dl else None
        t = _since(s, ends[0], cur.get("sh"))
        rows.append({"symbol": s, "company": meta.get("company"), "sector": meta.get("sector"), "fo": bool(meta.get("fo")), "quarter": ends[0],
                     **{k: cur[k] for k in _PARTS}, **{k + "_chg": round(cur[k] - old[k], 2) if old else None for k in _PARTS},
                     **{k: t.get(k) for k in ("f_cr", "f_pct", "f_n", "d_cr", "d_pct", "d_n")},
                     "dlv": now, "dlv_chg": round(now - sum(before) / len(before), 2) if now is not None and len(before) >= 3 else None})
    return {"rows": rows, "dlv_day": ddays[0] if ddays else None, "loading": _h["busy"] and sum(r["fii_chg"] is not None for r in rows) < _h["total"] * 0.97 or not rows, "total": _h["total"] or len(stocks)}
