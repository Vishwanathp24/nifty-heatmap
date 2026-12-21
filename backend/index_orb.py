"""ORB Scanner > Index ORB: opening-range breakouts for Nifty 50, Bank Nifty and Sensex on the 5, 15, 30 and
60-minute opening ranges, with the pullback (retest) that often follows a breakout.

Today's 1-minute index candles come from Yahoo (^NSEI, ^NSEBANK, ^BSESN). For each range:
  break    = first completed 5-minute candle after the range that closes above its high (breakout) or below
             its low (breakdown)
  pullback = after the break, price comes back to the broken level (within PULL_BAND of it)
  held     = after that touch, a 5-minute candle closes beyond the break candle's close again (the retest held)
  failed   = a 5-minute candle closes back inside the range
"""
from datetime import datetime, timedelta, timezone

import sources

IST = timezone(timedelta(hours=5, minutes=30))
OPEN, CLOSE = 9 * 60 + 15, 15 * 60 + 30
INDICES = [("NIFTY 50", "%5ENSEI"), ("NIFTY BANK", "%5ENSEBANK"), ("SENSEX", "%5EBSESN")]
RANGES = (5, 15, 30, 60)
TF = 5             # break / confirmation candle, minutes
PULL_BAND = 0.0015  # 0.15% of the level counts as "back at the level"


def _hhmm(m):
    return f"{m // 60:02d}:{m % 60:02d}"


def _minutes(sym):
    """{minute of day: (o, h, l, c)} for the latest session, plus the session date and previous close."""
    r = sources.yahoo.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?interval=1m&range=1d", timeout=12)["chart"]["result"][0]
    q = r["indicators"]["quote"][0]
    bars, day = {}, None
    for t, o, h, l, c in zip(r.get("timestamp") or [], q["open"], q["high"], q["low"], q["close"]):
        if None in (o, h, l, c):
            continue
        ist = datetime.fromtimestamp(t, IST)
        m = ist.hour * 60 + ist.minute
        if OPEN <= m < CLOSE:
            bars[m], day = (o, h, l, c), ist.date().isoformat()
    meta = r.get("meta") or {}
    return bars, day, meta.get("chartPreviousClose"), meta.get("regularMarketPrice")


def _one(bars, orm, now_min):
    or_end = OPEN + orm
    opening = [bars[m] for m in range(OPEN, or_end) if m in bars]
    if not opening:
        return {"orm": orm, "state": "waiting", "label": "Range not formed yet"}
    hi, lo = max(b[1] for b in opening), min(b[2] for b in opening)
    out = {"orm": orm, "or_high": round(hi, 2), "or_low": round(lo, 2), "range_pct": round((hi - lo) / lo * 100, 2)}
    if now_min < or_end:
        return {**out, "state": "forming", "label": f"Range forming until {_hhmm(or_end)}"}

    def close(a, b):
        ms = [bars[m] for m in range(a, b) if m in bars]
        return ms[-1][3] if ms else None

    candles = []  # completed 5-minute candles after the range: (end, close, low, high)
    for start in range(or_end, CLOSE, TF):
        end = min(start + TF, CLOSE)
        if end > now_min:
            break
        ms = [bars[m] for m in range(start, end) if m in bars]
        if ms:
            candles.append((end, ms[-1][3], min(b[2] for b in ms), max(b[1] for b in ms)))
    brk = next(((i, c) for i, c in enumerate(candles) if c[1] > hi or c[1] < lo), None)
    if not brk:
        return {**out, "state": "inside", "label": "Inside the range: no break yet"}
    i, (b_end, b_close, _, _) = brk
    up = b_close > hi
    level = hi if up else lo
    out.update(signal="BREAKOUT" if up else "BREAKDOWN", break_time=_hhmm(b_end), break_price=round(b_close, 2), level=round(level, 2))
    after = candles[i + 1:]
    band = level * PULL_BAND
    touch = next((c for c in after if (c[2] <= level + band if up else c[3] >= level - band)), None)
    failed = next((c for c in after if (c[1] < hi if up else c[1] > lo)), None)
    held = None
    if touch:
        held = next((c for c in after if c[0] > touch[0] and (c[1] > b_close if up else c[1] < b_close)), None)
    last = after[-1][1] if after else b_close
    back_inside = (last < hi) if up else (last > lo)
    word = "breakout" if up else "breakdown"
    if back_inside:
        state, label = "failed", f"Failed: back inside the range (since {_hhmm(failed[0]) if failed else '—'})"
    elif held:
        state, label = "held", f"Pullback held at {_hhmm(held[0])}: retest of {round(level, 2)} worked"
    elif touch:
        state, label = "pullback", f"Pulling back: touched {round(level, 2)} at {_hhmm(touch[0])}, waiting for it to hold"
    else:
        state, label = "extended", f"{word.title()} at {_hhmm(b_end)}, no pullback to {round(level, 2)} yet"
    out.update(state=state, label=label, touch_time=_hhmm(touch[0]) if touch else None,
               held_time=_hhmm(held[0]) if held else None, failed_time=_hhmm(failed[0]) if failed else None,
               dist_pct=round((last - level) / level * 100 * (1 if up else -1), 2))
    return out


def snapshot():
    now = datetime.now(IST)
    rows = []
    for name, sym in INDICES:
        try:
            bars, day, prev, ltp = _minutes(sym)
        except (sources.SourceError, KeyError, IndexError, TypeError, ValueError):
            rows.append({"name": name, "error": True})
            continue
        live_day = day == now.date().isoformat()
        now_min = now.hour * 60 + now.minute if live_day else CLOSE
        last = bars[max(bars)][3] if bars else ltp
        vol = val = None
        if name != "SENSEX":  # total traded shares / value of the index's stocks (NSE index row); Sensex is BSE-only
            try:
                ir, _ = sources.constituents(name)
                vol, val = sources.f(ir.get("totalTradedVolume")), sources.f(ir.get("totalTradedValue"))
            except Exception:
                pass
        rows.append({"name": name, "day": day, "volume": vol, "value": val, "ltp": round(ltp or last, 2) if (ltp or last) else None,
                     "pct": round(((ltp or last) - prev) / prev * 100, 2) if prev and (ltp or last) else None,
                     "ranges": [_one(bars, orm, now_min) for orm in RANGES]})
    return {"rows": rows, "at": now.isoformat()}
