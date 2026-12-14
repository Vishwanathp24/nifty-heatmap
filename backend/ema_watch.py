"""Intraday Scanner > My Watchlist: EMA 5 / 9 / 21 crossovers for the stocks the user pastes (TradingView style,
e.g. NSE:SWIGGY,NSE:TVSMOTOR), plus the pullback after the crossover. Candles from Yahoo for each symbol on the chosen timeframe, cached briefly.

For each stock: the EMAs now, how they are stacked (5 > 9 > 21 bullish, 5 < 9 < 21 bearish, else mixed) and the
latest cross of 5 / 9, 9 / 21 and 5 / 21 (up or down, when, and how many candles ago)."""
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

import sources

IST = timezone(timedelta(hours=5, minutes=30))
TF = {"5m": ("5m", "5d"), "15m": ("15m", "1mo"), "30m": ("30m", "1mo"), "45m": ("15m", "1mo"), "1h": ("60m", "3mo"), "1d": ("1d", "1y")}
GROUP = {"45m": 45}  # Yahoo has no 45-minute candles: built from 15-minute ones, aligned to 09:15
TTL = 60
MAX_SYMBOLS = 60
_cache, _lock = {}, threading.Lock()


def parse(text):
    """'NSE:SWIGGY,NSE:BAJAJ_AUTO swiggy' -> ['SWIGGY', 'BAJAJ_AUTO'] (unique, order kept)."""
    out = []
    for tok in re.split(r"[\s,;]+", (text or "").upper()):
        tok = tok.split(":")[-1].strip()
        if tok and re.fullmatch(r"[A-Z0-9&_\-.]{1,25}", tok) and tok not in out:
            out.append(tok)
    return out[:MAX_SYMBOLS]


def _ema(vals, n):
    out, e, k = [], None, 2 / (n + 1)
    for i, v in enumerate(vals):
        if i < n - 1:
            out.append(None)
            continue
        e = sum(vals[i - n + 1:i + 1]) / n if e is None else v * k + e * (1 - k)
        out.append(e)
    return out


def _candles(sym, tf):
    interval, rng = TF[tf]
    last_err = None
    # TradingView writes '-' and '&' as '_' (BAJAJ_AUTO, M_M): try the NSE spellings
    for name in dict.fromkeys([sym, sym.replace("_", "-"), sym.replace("_", "&")]):
        try:
            r = sources.yahoo.get("https://query1.finance.yahoo.com/v8/finance/chart/" + quote(name + ".NS", safe="")
                                  + f"?interval={interval}&range={rng}", timeout=12)["chart"]["result"][0]
            q = r["indicators"]["quote"][0]
            rows = [(t, h, l, c) for t, h, l, c in zip(r.get("timestamp") or [], q["high"], q["low"], q["close"]) if None not in (h, l, c)]
            if tf in GROUP:
                rows = _group(rows, GROUP[tf])
            if rows:
                return name, rows, (r.get("meta") or {}).get("regularMarketPrice")
        except (sources.SourceError, KeyError, IndexError, TypeError, ValueError) as exc:
            last_err = exc
    raise LookupError(f"no data for {sym}") from last_err


def _group(rows, mins):
    """15-min (t, high, low, close) -> mins-minute candles starting 09:15 each day (time = bucket start)."""
    out = []
    for t, h, l, c in rows:
        d = datetime.fromtimestamp(t, IST)
        m = d.hour * 60 + d.minute - (9 * 60 + 15)
        if m < 0:
            continue
        start = d.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(minutes=9 * 60 + 15 + m // mins * mins)
        key = int(start.timestamp())
        if out and out[-1][0] == key:
            _, ph, pl, _ = out[-1]
            out[-1] = (key, max(ph, h), min(pl, l), c)
        else:
            out.append((key, h, l, c))
    return out


def _when(t, tf):
    d = datetime.fromtimestamp(t, IST)
    return d.strftime("%d %b") if tf == "1d" else d.strftime("%d %b %H:%M")


def _last_cross(a, b, ts, tf):
    """Latest index where series a crossed series b: up (a went above b) or down."""
    for i in range(len(a) - 1, 0, -1):
        if None in (a[i], b[i], a[i - 1], b[i - 1]):
            break
        up, was_up = a[i] > b[i], a[i - 1] > b[i - 1]
        if up != was_up:
            return {"dir": "up" if up else "down", "time": _when(ts[i], tf), "ago": len(a) - 1 - i}
    return None


TOUCH = 0.001  # within 0.1% of the EMA counts as touching it
AWAY = 0.003   # price must first close 0.3% beyond EMA 9 (a real move away) before a dip back counts as a pullback


def _pullback(e5, e9, e21, highs, lows, closes, ts, tf):
    """EMA crossover with pullback, in the direction of the latest EMA 9 / 21 cross:
       up:   9 crossed above 21 -> price dips back to EMA 9 (or 21) without closing below 21 -> a candle closes back
             above EMA 5 and above the previous close (the bounce)
       down: the mirror image.
    state: waiting (no pullback yet) / pullback (touching the EMA now, no bounce yet) / bounced / failed (closed beyond 21)."""
    n = len(closes)
    start = None
    for i in range(n - 1, 0, -1):  # the latest 9 / 21 cross
        if None in (e9[i], e21[i], e9[i - 1], e21[i - 1]):
            break
        if (e9[i] > e21[i]) != (e9[i - 1] > e21[i - 1]):
            start = i
            break
    if start is None:
        return None
    up = e9[start] > e21[start]
    # Walk forward from the cross; the latest pullback wins. phase: trend (armed) -> touched -> (bounce) -> trend;
    # a close beyond EMA 21 breaks it until price closes back beyond EMA 9 in the trend's direction.
    phase, touch, touch_ema, bounce, failed = "armed", None, None, None, None  # armed -> trend (moved away) -> touched
    for j in range(start + 1, n):
        if None in (e5[j], e9[j], e21[j]):
            continue
        beyond21 = closes[j] < e21[j] if up else closes[j] > e21[j]
        away = closes[j] >= e9[j] * (1 + AWAY) if up else closes[j] <= e9[j] * (1 - AWAY)
        if phase == "broken":
            if (closes[j] > e9[j]) if up else (closes[j] < e9[j]):
                phase = "armed"
            continue
        if beyond21:
            phase, failed = "broken", j
            continue
        hit21 = lows[j] <= e21[j] * (1 + TOUCH) if up else highs[j] >= e21[j] * (1 - TOUCH)
        hit9 = lows[j] <= e9[j] * (1 + TOUCH) if up else highs[j] >= e9[j] * (1 - TOUCH)
        if phase == "armed":
            if away:
                phase = "trend"
        elif phase == "trend" and (hit9 or hit21):
            phase, touch, touch_ema = "touched", j, "EMA 21" if hit21 else "EMA 9"
        elif phase == "touched":
            if (hit9 or hit21) and ((lows[j] < lows[touch]) if up else (highs[j] > highs[touch])):
                touch, touch_ema = j, "EMA 21" if hit21 else "EMA 9"  # still dipping: the deepest candle is the touch
            elif (closes[j] > e5[j] and closes[j] > highs[touch]) if up else (closes[j] < e5[j] and closes[j] < lows[touch]):
                phase, bounce = "armed", j  # bounced: closed beyond EMA 5 and beyond the dip candle's high (low)
    w = lambda k: _when(ts[k], tf) if k is not None else None
    last_bounce_fresh = bounce is not None and (touch is None or bounce > touch)
    state = "failed" if phase == "broken" else "pullback" if phase == "touched" else "bounced" if last_bounce_fresh else "waiting"
    ref = failed if state == "failed" else touch if state == "pullback" else bounce if state == "bounced" else start
    if state not in ("pullback", "bounced"):
        touch = touch_ema = None
    return {"dir": "up" if up else "down", "state": state, "cross": w(start), "touch": w(touch), "touch_ema": touch_ema,
            "bounce": w(bounce) if state == "bounced" else None, "failed": w(failed) if state == "failed" else None, "ago": n - 1 - ref}


def one(sym, tf):
    key = (sym, tf)
    with _lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < TTL:
            return hit[1]
    try:
        name, rows, ltp = _candles(sym, tf)
        ts, highs, lows, closes = [x[0] for x in rows], [x[1] for x in rows], [x[2] for x in rows], [x[3] for x in rows]
        e5, e9, e21 = _ema(closes, 5), _ema(closes, 9), _ema(closes, 21)
        r = lambda v: round(v, 2) if v is not None else None
        a, b, c = e5[-1], e9[-1], e21[-1]
        stack = "bull" if None not in (a, b, c) and a > b > c else "bear" if None not in (a, b, c) and a < b < c else "mixed"
        out = {"symbol": sym, "nse": name, "ltp": r(ltp or closes[-1]), "close": r(closes[-1]), "ema5": r(a), "ema9": r(b),
               "ema21": r(c), "stack": stack, "candle": _when(ts[-1], tf),
               "x59": _last_cross(e5, e9, ts, tf), "x921": _last_cross(e9, e21, ts, tf), "x521": _last_cross(e5, e21, ts, tf),
               "pullback": _pullback(e5, e9, e21, highs, lows, closes, ts, tf)}
    except LookupError as exc:
        out = {"symbol": sym, "error": str(exc)}
    with _lock:
        _cache[key] = (time.time(), out)
    return out


def scan(text, tf="15m"):
    tf = tf if tf in TF else "15m"
    syms = parse(text)
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=6) as ex:  # a few at a time, so a 15-stock list loads in a couple of seconds
        rows = list(ex.map(lambda x: one(x, tf), syms))
    return {"tf": tf, "rows": rows, "at": datetime.now(IST).isoformat()}
