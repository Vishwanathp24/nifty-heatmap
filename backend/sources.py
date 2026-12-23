"""HTTP access to public market-data endpoints. No login, no API keys.

NSE (nseindia.com)  : indices, index constituents with live quotes, per-minute
                      price series, market status, FII/DII, GIFT Nifty
NSE archives        : daily CM bhavcopy (per-stock daily volume history)
BSE (bseindia.com)  : Sensex (a BSE index — NSE does not publish it)
Yahoo Finance       : overseas indices for the Global Cues panel only

All of these are the exchanges' own public website feeds, not contracted APIs,
so every call is rate-limited, retried once, and failures surface as
SourceError for the caller to degrade gracefully.
"""
import csv
import io
import math
import re
import threading
import time
import zipfile
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote

import requests
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"


class SourceError(Exception):
    pass


class _Client:
    def __init__(self, referer, min_gap):
        self.s = requests.Session()
        self.s.headers.update({"User-Agent": UA, "Accept": "application/json, text/plain, */*", "Referer": referer})
        self.min_gap, self.lock, self.last = min_gap, threading.Lock(), 0.0

    def get(self, url, timeout=15, raw=False):
        err = None
        for attempt in range(2):
            with self.lock:  # global pacing across threads
                wait = self.min_gap - (time.time() - self.last)
                if wait > 0:
                    time.sleep(wait)
                self.last = time.time()
            try:
                r = self.s.get(url, timeout=timeout)
                if r.status_code == 404:
                    raise SourceError(f"404 {url}")
                r.raise_for_status()
                return r.content if raw else r.json()
            except SourceError:
                raise
            except (requests.RequestException, ValueError) as exc:
                err = exc
                self._fresh_session()  # a failed pooled connection can stay broken; retry on a new one
                time.sleep(0.6 * (attempt + 1))
        raise SourceError(f"{type(err).__name__}: {url}")

    def _fresh_session(self):
        headers = dict(self.s.headers)
        self.s.close()
        self.s = requests.Session()
        self.s.headers.clear()
        self.s.headers.update(headers)


nse = _Client("https://www.nseindia.com/", 0.22)   # ~4.5 req/s ceiling
bse = _Client("https://www.bseindia.com/", 0.5)
bse.s.headers["Origin"] = "https://www.bseindia.com"  # BSE API rejects requests without it
yahoo = _Client("https://finance.yahoo.com/", 0.3)
# Yahoo answers 429 to the full browser signature; a plain UA without Referer is accepted.
yahoo.s.headers = requests.utils.default_headers()
yahoo.s.headers["User-Agent"] = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"

NSE_API = "https://www.nseindia.com/api/"
NEXT = NSE_API + "NextApi/apiClient/"


def f(v):
    try:
        return float(str(v).replace(",", "")) if v not in (None, "", "-") else None
    except ValueError:
        return None


def all_indices():
    """{indexSymbol: {last, open, high, low, prev, pct, adv, dec, unch}}"""
    out = {}
    for x in nse.get(NSE_API + "allIndices").get("data", []):
        out[x.get("indexSymbol") or x.get("index")] = {
            "name": x.get("index"), "last": f(x.get("last")), "open": f(x.get("open")), "high": f(x.get("high")),
            "low": f(x.get("low")), "prev": f(x.get("previousClose")),
            "adv": int(f(x.get("advances")) or 0), "dec": int(f(x.get("declines")) or 0), "unch": int(f(x.get("unchanged")) or 0),
            # reference closes for the weekly / monthly heatmap (NSE: one week ago, ~30 days ago)
            "week": f(x.get("oneWeekAgoVal")), "week_date": x.get("oneWeekAgo"),
            "month": f(x.get("oneMonthAgoVal")), "month_date": x.get("date30dAgo"),
            "year": f(x.get("oneYearAgoVal")), "year_date": x.get("date365dAgo"),
            "year_high": f(x.get("yearHigh")), "year_low": f(x.get("yearLow")),  # 52-week high / low (NSE)
        }
    if not out:
        raise SourceError("allIndices returned no data")
    return out


def _nse_time(v):
    """NSE feeds mix '2026-09-25 16:00:28' and '25-Sep-2026 16:00:28'; normalise to ISO (IST, naive)."""
    for fmt in ("%Y-%m-%d %H:%M:%S", "%d-%b-%Y %H:%M:%S"):
        try:
            return datetime.strptime(v, fmt).isoformat()
        except (TypeError, ValueError):
            continue
    return None


# ---- bonus issues and share splits ----------------------------------------------------------
# On the ex-date NSE's feeds can still carry the old previous close (Bosch, 23 Dec 2026: bonus 3:1 + split
# Rs 10 -> 2 = 20 shares for 1, shown as -94%), and older volumes count the old, fewer shares.
_corp = {"next": 0.0, "map": {}}
_corp_lock = threading.Lock()


def share_factor(subject):
    """New shares per old share: "Bonus 3:1" -> 4, "Face Value Split ... From Rs 10/- ... To Rs 2/- ..." -> 5, else 1."""
    s, out = subject or "", 1.0
    m = re.search(r"bonus\D*?(\d+)\s*:\s*(\d+)", s, re.I)
    if m and int(m[2]):
        out *= (int(m[1]) + int(m[2])) / int(m[2])
    if re.search(r"split|sub-?\s*division|consolidation", s, re.I):
        m = re.search(r"from\s+r[se]\.?\s*([\d.]+).*?to\s+r[se]\.?\s*([\d.]+)", s, re.I)
        if m and float(m[1]) and float(m[2]):
            out *= float(m[1]) / float(m[2])
    return out


def corp_factors():
    """{symbol: [(ex-date ISO, factor)]} of the last 45 days, up to today. Refreshed every 3 hours; keeps the last
    good answer when NSE fails (retry in 10 minutes)."""
    if time.time() >= _corp["next"] and _corp_lock.acquire(blocking=not _corp["next"]):
        try:
            if time.time() >= _corp["next"]:
                _corp["next"] = time.time() + 600
                today = datetime.now(IST).date()
                rows = nse.get(NSE_API + f"corporates-corporateActions?index=equities&from_date={today - timedelta(days=45):%d-%m-%Y}&to_date={today:%d-%m-%Y}")
                per = {}
                for x in rows or []:
                    k = share_factor(x.get("subject"))
                    if k != 1 and x.get("symbol") and x.get("series") in ("EQ", "BE", "SM", "ST"):
                        ex = datetime.strptime(x["exDate"], "%d-%b-%Y").date().isoformat()
                        per.setdefault(x["symbol"], {}).setdefault(ex, {})[x["subject"]] = k  # the same action can be listed twice
                _corp["map"] = {s: [(ex, math.prod(v.values())) for ex, v in sorted(d.items())] for s, d in per.items()}
                midnight = datetime.combine(today + timedelta(days=1), datetime.min.time(), IST).timestamp()
                _corp["next"] = min(time.time() + 3 * 3600, midnight + 60)
        except (SourceError, KeyError, TypeError, ValueError, AttributeError):
            pass
        finally:
            _corp_lock.release()
    return _corp["map"]


def adj_prev(sym, prev, ref):
    """Previous close on today's share count. Only corrected when the old one clearly doesn't fit the price (ref:
    today's open), so a feed that is already adjusted, or any later day, is left alone."""
    acts = corp_factors().get(sym)
    if not acts or not prev or not ref or prev <= 0 or ref <= 0:
        return prev
    ex, k = acts[-1]
    if (datetime.now(IST).date() - date.fromisoformat(ex)).days > 5:  # the last session is at most a long weekend old
        return prev
    return round(prev / k, 2) if abs(math.log(prev / k / ref)) < abs(math.log(prev / ref)) else prev


def vol_factor(sym, day, session):
    """Multiply a raw volume of `day` by this to compare it with `session` (ISO dates)."""
    return math.prod(k for ex, k in corp_factors().get(sym, ()) if day < ex <= session)


def constituents(index_symbol):
    """(index_row, {symbol: quote}) for one NSE index, from the market-watch API."""
    d = nse.get(NEXT + "marketWatchApi?functionName=getIndicesData&symbol=" + quote(index_symbol)).get("data") or {}
    rows = d.get("data") or []
    if not rows:
        raise SourceError("no constituents for " + index_symbol)
    index_row, stocks = None, {}
    for r in rows:
        if not r.get("series"):
            index_row = r
            continue
        sym = r.get("symbol")
        stocks[sym] = {
            "symbol": sym, "company": (r.get("companyName") or sym).title(),
            "ltp": f(r.get("lastPrice")), "open": f(r.get("open")), "high": f(r.get("dayHigh")), "low": f(r.get("dayLow")),
            "prev": f(r.get("previousClose")), "volume": f(r.get("totalTradedVolume")), "ffmc": f(r.get("ffmc")),
            "updated": _nse_time(r.get("lastUpdateTime")),
        }
        stocks[sym]["prev"] = adj_prev(sym, stocks[sym]["prev"], stocks[sym]["open"] or stocks[sym]["ltp"])
    return index_row, stocks


_preopen_done = {}  # pre-open timestamp -> a complete result (all Nifty 50 members + NSE value); pre-open data never changes after 9:08


def preopen():
    """Pre-open session (9:00-9:08 IST) for Nifty 50 and F&O stocks: advances / declines from each stock's
    pre-open price, NSE's Nifty 50 pre-open value, and for F&O an estimate (members' pre-open % changes
    weighted by free-float market cap, the way Nifty itself is weighted)."""
    from config import FO_INDEX
    d = nse.get(NSE_API + "market-data-pre-open?key=FO")
    rows = d.get("data") or []
    if not rows:
        raise SourceError("no pre-open data")
    if d.get("timestamp") in _preopen_done:
        return _preopen_done[d.get("timestamp")]
    chg = {r["metadata"]["symbol"]: f(r["metadata"].get("pChange")) for r in rows}

    def group(index_symbol):
        _, quotes = constituents(index_symbol)
        members = [(s, chg[s], q.get("ffmc") or 0) for s, q in quotes.items() if chg.get(s) is not None]
        weight = sum(w for _, _, w in members)
        ranked = sorted(members, key=lambda m: m[1])
        return {"up": sum(p > 0 for _, p, _ in members), "down": sum(p < 0 for _, p, _ in members),
                "unchanged": sum(p == 0 for _, p, _ in members),
                "est_pct": round(sum(p * w for _, p, w in members) / weight, 2) if weight else None,
                "gainers": [[s, p] for s, p, _ in ranked[::-1][:3] if p > 0],
                "losers": [[s, p] for s, p, _ in ranked[:3] if p < 0]}

    n50 = group("NIFTY 50")
    # NSE's own Nifty 50 pre-open value: the index opens at its pre-open price, so today's open vs the
    # previous close (as on NSE's pre-open page). Before the pre-open closes (open still 0) the estimate stays.
    at = str(d.get("timestamp") or "")  # "02-Nov-2026 09:09:31"; during 9:00-9:08 the index open is not set yet
    try:
        idx = all_indices().get("NIFTY 50") or {}
        if idx.get("open") and idx.get("prev") and at[12:17] >= "09:08":
            n50.update(value=idx["open"], change=round(idx["open"] - idx["prev"], 2), pct=round((idx["open"] - idx["prev"]) / idx["prev"] * 100, 2))
    except SourceError:
        pass
    out = {"at": d.get("timestamp"), "nifty50": n50, "fo": group(FO_INDEX)}
    # NSE's member lists sometimes come back short during the session: keep only a complete reading
    if n50.get("value") and n50["up"] + n50["down"] + n50["unchanged"] >= 50:
        _preopen_done.clear()
        _preopen_done[out["at"]] = out
    return out


def minute_series(symbol):
    """Today's (or the last session's) normal-market per-minute prices:
    [(date, minute_of_day, price)]. NSE encodes IST clock time as a UTC epoch."""
    d = nse.get(NEXT + "GetQuoteApi?functionName=getSymbolChartData&symbol=" + quote(symbol + "EQN") + "&days=1D")
    out = []
    last_po, first_nm = None, True
    for p in d.get("grapthData") or []:
        if len(p) >= 3 and p[2] == "PO" and p[1] is not None:
            last_po = float(p[1])
        if len(p) < 3 or p[2] != "NM" or p[1] is None:
            continue
        # The first normal-market point repeats the pre-open auction price (the
        # official open). Charts leave it out of the 09:15 candle, so skip it too.
        if first_nm:
            first_nm = False
            if last_po is not None and float(p[1]) == last_po:
                continue
        t = datetime.fromtimestamp(p[0] / 1000, timezone.utc)
        out.append((t.date(), t.hour * 60 + t.minute, float(p[1])))
    return out


def yahoo_opening(symbol, session):
    """Opening-range high/low from Yahoo's 1-minute OHLC candles for `session`
    (YYYY-MM-DD): {orm_minutes: (high, low)} for each fully covered window.
    Unlike NSE's per-minute series (one price per minute) these candles carry each
    minute's true high/low, and the 09:15 candle starts at the first continuous-
    market trade (no pre-open auction price), matching chart platforms."""
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/" + quote(symbol + ".NS", safe="")
           + "?interval=1m&range=1d")
    r = yahoo.get(url, timeout=10)["chart"]["result"][0]
    q = r["indicators"]["quote"][0]
    mins = {}
    for t, h, l in zip(r.get("timestamp") or [], q.get("high") or [], q.get("low") or []):
        if h is None or l is None:
            continue
        ist = datetime.fromtimestamp(t, timezone.utc) + timedelta(hours=5, minutes=30)
        if ist.date().isoformat() == session:
            mins[ist.hour * 60 + ist.minute] = (h, l)
    out = {}
    for orm in (5, 15, 30, 60):
        window = [mins[m] for m in range(9 * 60 + 15, 9 * 60 + 15 + orm) if m in mins]
        last = max(mins) if mins else 0
        if window and last >= 9 * 60 + 15 + orm:  # window fully elapsed in Yahoo's data
            out[orm] = (round(max(h for h, _ in window), 2), round(min(l for _, l in window), 2))
    return out


def market_status():
    for row in nse.get(NSE_API + "marketStatus").get("marketState", []):
        if row.get("market") == "Capital Market":
            return {"status": row.get("marketStatus"), "message": row.get("marketStatusMessage"), "trade_date": row.get("tradeDate")}
    raise SourceError("no Capital Market status")


def market_stats():
    """NSE home page > Market Statistics: every stock traded on NSE today, advances / declines / unchanged."""
    d = nse.get(NSE_API + "NextApi/apiClient?functionName=getMarketStatistics").get("data") or {}
    s = d.get("snapshotCapitalMarket") or {}
    if not s.get("total"):
        raise SourceError("no market statistics")
    return {"total": s["total"], "up": s.get("advances") or 0, "down": s.get("declines") or 0, "unch": s.get("unchange") or 0, "as_of": d.get("asOnDate"),
            "high52": (d.get("fiftyTwoWeek") or {}).get("high"), "low52": (d.get("fiftyTwoWeek") or {}).get("low"),
            "upper": (d.get("circuit") or {}).get("upper"), "lower": (d.get("circuit") or {}).get("lower")}


def fii_dii():
    out = {}
    for row in nse.get(NSE_API + "fiidiiTradeReact"):
        key = {"FII/FPI": "fii", "DII": "dii"}.get(row.get("category"))
        if key:
            out[key] = {"date": row.get("date"), "buy": f(row.get("buyValue")), "sell": f(row.get("sellValue")), "net": f(row.get("netValue"))}
    if not out:
        raise SourceError("no FII/DII rows")
    return out


def gift_nifty():
    g = (nse.get(NSE_API + "NextApi/apiClient?functionName=getGiftNifty").get("data") or {}).get("giftNifty") or {}
    if not g.get("lastprice"):
        raise SourceError("no GIFT Nifty")
    as_of = None
    try:
        as_of = datetime.strptime(g.get("timestmp", ""), "%d-%b-%Y %H:%M").replace(tzinfo=IST).isoformat()
    except ValueError:
        pass
    return {"label": "GIFT Nifty", "last": f(g["lastprice"]), "change": f(g.get("daychange")), "pct": f(g.get("perchange")),
            "status": "Futures", "as_of": as_of, "note": "NSE IX · exp " + (g.get("expirydate") or "")}


def sensex():
    """BSE's own feed first; BSE's bot protection blocks some networks (403), so
    fall back to Yahoo Finance's daily Sensex candles (same OHLC values)."""
    try:
        return _sensex_bse()
    except SourceError:
        return _sensex_yahoo()


def _sensex_yahoo():
    r = yahoo.get("https://query1.finance.yahoo.com/v8/finance/chart/%5EBSESN?interval=1d&range=5d", timeout=8)["chart"]["result"][0]
    q = r["indicators"]["quote"][0]
    rows = [(o, h, l, c) for o, h, l, c in zip(q["open"], q["high"], q["low"], q["close"]) if c is not None]
    if len(rows) < 2:
        raise SourceError("no Sensex from Yahoo")
    (o, h, l, c), prev = rows[-1], rows[-2][3]
    last = r["meta"].get("regularMarketPrice") or c
    t = r["meta"].get("regularMarketTime")
    return {"last": round(last, 2), "open": round(o, 2), "high": round(h, 2), "low": round(l, 2), "prev": round(prev, 2),
            "as_of": datetime.fromtimestamp(t, IST).strftime("%d %b %y | %H:%M") if t else None, "source": "Yahoo Finance"}


def _sensex_bse():
    rows = bse.get("https://api.bseindia.com/RealTimeBseIndiaAPI/api/GetSensexData/w")
    x = rows[0] if isinstance(rows, list) and rows else {}
    last = f(x.get("ltp"))
    if not last:
        raise SourceError("no Sensex")
    return {"last": last, "open": f(x.get("I_open")), "high": f(x.get("High")), "low": f(x.get("Low")),
            "prev": f(x.get("Prev_Close")), "as_of": x.get("dttm")}


def bhavcopy_volumes(day):
    """{symbol: total traded volume} for EQ-series stocks on `day`, from NSE's archive."""
    url = f"https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{day:%Y%m%d}_F_0000.csv.zip"
    content = nse.get(url, timeout=30, raw=True)
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        with z.open(z.namelist()[0]) as fh:
            rows = csv.DictReader(io.TextIOWrapper(fh, encoding="utf-8"))
            return {r["TckrSymb"]: int(float(r["TtlTradgVol"] or 0)) for r in rows if r.get("SctySrs") == "EQ"}


GLOBAL_SYMBOLS = [("Dow Jones", "^DJI"), ("S&P 500", "^GSPC"), ("Nasdaq", "^IXIC"), ("Nikkei 225", "^N225"), ("Hang Seng", "^HSI")]


def global_index(label, symbol):
    meta = yahoo.get("https://query1.finance.yahoo.com/v8/finance/chart/" + quote(symbol), timeout=8)["chart"]["result"][0]["meta"]
    price, prev = meta.get("regularMarketPrice"), meta.get("chartPreviousClose") or meta.get("previousClose")
    if not price:
        raise SourceError("no price for " + symbol)
    period, now, status = meta.get("currentTradingPeriod") or {}, time.time(), "Closed"
    for key, name in (("regular", "Open"), ("pre", "Pre-market"), ("post", "Post-market")):
        p = period.get(key) or {}
        if p.get("start", 0) <= now < p.get("end", 0):
            status = name
            break
    t = meta.get("regularMarketTime")
    return {"label": label, "last": round(price, 2), "change": round(price - prev, 2) if prev else None,
            "pct": round((price - prev) / prev * 100, 2) if prev else None, "status": status,
            "as_of": datetime.fromtimestamp(t, IST).isoformat() if t else None, "note": "Yahoo Finance"}
