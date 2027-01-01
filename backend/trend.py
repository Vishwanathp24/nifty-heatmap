"""Scanner tab: Trending Stocks (indicator table on 15-minute and 1-hour candles)
plus Bullish Intraday, Bearish Intraday and BTST condition scans (daily + 1-hour).

Indicators (standard settings, as on TradingView):
  VWAP           session VWAP from today's candles (typical price x volume)
  EMA 5, 9, 21   exponential moving averages of close (9/21 also on the previous candle, for crossovers)
  Supertrend     ATR 10, multiplier 3
  RSI 14         Wilder smoothing
  ADX / DI+ / DI-  14, Wilder smoothing

NSE publishes no intraday OHLC history, so candles come from Yahoo Finance
15-minute data (last month); 1-hour candles are built from them on NSE's
09:15-aligned hours (09:15, 10:15, ... 15:15), like chart platforms. The last
candle is the one still forming, so values move during the session.
Pass/fail thresholds are applied in the browser.
"""
import hashlib
import json
import pickle
import threading
import time
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

import sources
from store import DB_PATH
from concurrent.futures import ThreadPoolExecutor

OPEN, CLOSE = 9 * 60 + 15, 15 * 60 + 30


def _ema(vals, n):
    if len(vals) < n:
        return None
    e = sum(vals[:n]) / n
    k = 2 / (n + 1)
    for v in vals[n:]:
        e = v * k + e * (1 - k)
    return e


def _wilder(vals, n):
    """Wilder's running average (RMA), seeded with the first n-value mean."""
    if len(vals) < n:
        return []
    out = [sum(vals[:n]) / n]
    for v in vals[n:]:
        out.append((out[-1] * (n - 1) + v) / n)
    return out  # aligned to vals[n-1:]


def _rsi(closes, n=14):
    if len(closes) <= n:
        return None
    gains = [max(b - a, 0) for a, b in zip(closes, closes[1:])]
    losses = [max(a - b, 0) for a, b in zip(closes, closes[1:])]
    g, l = _wilder(gains, n)[-1], _wilder(losses, n)[-1]
    return 100.0 if l == 0 else 100 - 100 / (1 + g / l)


def _true_ranges(c):
    return [c[0]["h"] - c[0]["l"]] + [max(b["h"] - b["l"], abs(b["h"] - a["c"]), abs(b["l"] - a["c"])) for a, b in zip(c, c[1:])]


def _adx(c, n=14):
    if len(c) < 2 * n + 1:
        return None, None, None
    tr = _true_ranges(c)[1:]
    pdm, mdm = [], []
    for a, b in zip(c, c[1:]):
        up, down = b["h"] - a["h"], a["l"] - b["l"]
        pdm.append(up if up > down and up > 0 else 0.0)
        mdm.append(down if down > up and down > 0 else 0.0)
    atr, sp, sm = _wilder(tr, n), _wilder(pdm, n), _wilder(mdm, n)
    dip = [100 * p / a if a else 0 for p, a in zip(sp, atr)]
    dim = [100 * m / a if a else 0 for m, a in zip(sm, atr)]
    dx = [100 * abs(p - m) / (p + m) if p + m else 0 for p, m in zip(dip, dim)]
    adx = _wilder(dx, n)
    return (adx[-1] if adx else None), dip[-1], dim[-1]


def _supertrend(c, n=10, mult=3.0):
    if len(c) < n + 1:
        return None, None
    atr = _wilder(_true_ranges(c), n)
    st = direction = None
    fub = flb = None
    for i, a in enumerate(atr):
        k = i + n - 1
        hl2 = (c[k]["h"] + c[k]["l"]) / 2
        ub, lb = hl2 + mult * a, hl2 - mult * a
        prev_close = c[k - 1]["c"] if k else c[k]["c"]
        fub = ub if fub is None or ub < fub or prev_close > fub else fub
        flb = lb if flb is None or lb > flb or prev_close < flb else flb
        if direction is None:
            direction = 1 if c[k]["c"] > fub else -1
        elif direction == -1 and c[k]["c"] > fub:
            direction = 1
        elif direction == 1 and c[k]["c"] < flb:
            direction = -1
        st = flb if direction == 1 else fub
    return st, direction


def _vwap(c):
    day = c[-1]["d"]
    pv = vol = 0.0
    for b in c:
        if b["d"] == day and b["v"]:
            pv += (b["h"] + b["l"] + b["c"]) / 3 * b["v"]
            vol += b["v"]
    return pv / vol if vol else None


def indicators(c):
    if len(c) < 30:
        return None
    closes = [b["c"] for b in c]
    st, sd = _supertrend(c)
    adx, dip, dim = _adx(c)
    r = lambda v, d=2: round(v, d) if v is not None else None
    return {"close": r(closes[-1]), "vwap": r(_vwap(c)), "ema5": r(_ema(closes, 5)), "ema9": r(_ema(closes, 9)),
            "ema21": r(_ema(closes, 21)), "ema9_p": r(_ema(closes[:-1], 9)), "ema21_p": r(_ema(closes[:-1], 21)),
            "atr": r((_wilder(_true_ranges(c), 14) or [None])[-1]),  # ATR 14 (Wilder): the stock's normal candle range
            "prev_hi": r(c[-2]["h"]), "prev_lo": r(c[-2]["l"]),
            "open": r(c[-1]["o"]), "high": r(c[-1]["h"]), "prev_open": r(c[-2]["o"]), "prev_close": r(c[-2]["c"]),  # latest and previous candle "day_hi": r(max(b["h"] for b in c if b.get("d") == c[-1].get("d")) if c[-1].get("d") else None),
            "st": r(st), "st_dir": sd, "rsi": r(_rsi(closes), 1), "adx": r(adx, 1), "dip": r(dip, 1), "dim": r(dim, 1),
            "candle": c[-1]["t"], "bars": len(c)}


def yahoo_5m(symbol):
    """5-minute candles, last 5 sessions (for the 5-min momentum screens)."""
    # Yahoo adds a flat 15:25 bar carrying the closing-auction volume; it is not a real 5-min candle
    return [b for b in yahoo_15m(symbol, "5m", "5d") if not (b["m"] >= 925 and b["o"] == b["h"] == b["l"] == b["c"])]


def m5_metrics(c):
    """5-min momentum screens (Chartink style, [0] = latest candle, still forming in market hours):
    close vs VWAP, EMA 5 / 9 / 15, RSI 14, and the candle's volume vs SMA(volume, 20) of the 20 candles before it."""
    if len(c) < 30:
        return None
    closes, vols = [b["c"] for b in c], [b["v"] for b in c]
    r = lambda v, d=2: round(v, d) if v is not None else None
    prev20 = vols[-21:-1]
    return {"close": r(closes[-1]), "vwap": r(_vwap(c)), "ema5": r(_ema(closes, 5)), "ema9": r(_ema(closes, 9)),
            "ema15": r(_ema(closes, 15)), "rsi": r(_rsi(closes), 1), "vol": vols[-1],
            "vol_sma20": r(sum(prev20) / 20, 0) if len(prev20) == 20 else None, "candle": c[-1]["t"], "day": c[-1]["d"]}


def m3_metrics(c):
    """3-min VWAP pullback screens (Chartink style, [0] = latest 3-minute candle of today, still forming in
    market hours): the latest and previous candles, VWAP now / 1 / 3 candles back, and the candle's volume vs
    SMA(volume, 20) of the 20 candles before it (today's candles only)."""
    c = [b for b in c if b["d"] == c[-1]["d"]] if c else []
    if len(c) < 5:
        return None
    vw, pv, vol = [], 0.0, 0.0
    for b in c:  # running VWAP after each candle
        if b["v"]:
            pv += (b["h"] + b["l"] + b["c"]) / 3 * b["v"]
            vol += b["v"]
        vw.append(pv / vol if vol else None)
    r = lambda v, d=2: round(v, d) if v is not None else None
    cur, prev = c[-1], c[-2]
    prev20 = [b["v"] for b in c[-21:-1]]
    return {"o": r(cur["o"]), "h": r(cur["h"]), "l": r(cur["l"]), "c": r(cur["c"]), "po": r(prev["o"]), "pc": r(prev["c"]),
            "vwap": r(vw[-1]), "vwap1": r(vw[-2]), "vwap3": r(vw[-4]), "vol": cur["v"],
            "vol_sma20": r(sum(prev20) / 20, 0) if len(prev20) == 20 else None, "candle": cur["t"]}


def yahoo_15m(symbol, interval="15m", rng="1mo"):
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/" + quote(symbol + ".NS", safe="")
           + f"?interval={interval}&range={rng}")
    r = sources.yahoo.get(url, timeout=12)["chart"]["result"][0]
    q = r["indicators"]["quote"][0]
    out = []
    for t, o, h, l, c, v in zip(r.get("timestamp") or [], q["open"], q["high"], q["low"], q["close"], q["volume"]):
        if None in (o, h, l, c):
            continue
        ist = datetime.fromtimestamp(t, timezone.utc) + timedelta(hours=5, minutes=30)
        m = ist.hour * 60 + ist.minute
        if OPEN <= m < CLOSE:
            out.append({"d": ist.date().isoformat(), "m": m, "t": f"{m // 60:02d}:{m % 60:02d}",
                        "o": o, "h": h, "l": l, "c": c, "v": v or 0})
    return out


def yahoo_daily(symbol):
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/" + quote(symbol + ".NS", safe="")
           + "?interval=1d&range=2y")
    r = sources.yahoo.get(url, timeout=12)["chart"]["result"][0]
    q = r["indicators"]["quote"][0]
    out = []
    for t, o, h, l, c, v in zip(r.get("timestamp") or [], q["open"], q["high"], q["low"], q["close"], q["volume"]):
        if None in (o, h, l, c):
            continue
        d = (datetime.fromtimestamp(t, timezone.utc) + timedelta(hours=5, minutes=30)).date().isoformat()
        if not v and o == h == l == c:
            continue  # market holiday: Yahoo adds a flat, zero-volume row (e.g. 2 Oct)
        out.append({"d": d, "o": o, "h": h, "l": l, "c": c, "v": v or 0})
    return out


def with_today(daily, c15, nse_quote=None):
    """Daily history (fetched once a day) + today's candle: NSE's official open / high /
    low / last price / volume when available (as Chartink uses), else rebuilt from the
    15-min data."""
    if not c15:
        return daily
    day = c15[-1]["d"]
    bars = [b for b in c15 if b["d"] == day]
    today = {"d": day, "o": bars[0]["o"], "h": max(b["h"] for b in bars), "l": min(b["l"] for b in bars),
             "c": bars[-1]["c"], "v": sum(b["v"] for b in bars)}
    q = nse_quote or {}
    if q.get("ltp") and q.get("open") and q.get("high") and q.get("low"):
        today.update(o=q["open"], h=q["high"], l=q["low"], c=q["ltp"], v=q.get("volume") or today["v"])
    return [b for b in daily if b["d"] < day] + [today]


def _sma(vals, n):
    return sum(vals[-n:]) / n if len(vals) >= n else None


def _ema_series(vals, n):
    if len(vals) < n:
        return []
    e = sum(vals[:n]) / n
    out = [e]
    k = 2 / (n + 1)
    for v in vals[n:]:
        e = v * k + e * (1 - k)
        out.append(e)
    return out


def _momentum(d):
    """High Momentum scan values (Chartink): MACD (12, 26, 9), CCI 20, MFI 14, SMA / EMA 200 and
    whether today's RSI is above each of the 3 sessions before it."""
    c = [b["c"] for b in d]
    out = {}
    fast, slow = _ema_series(c, 12), _ema_series(c, 26)
    if slow:
        macd = [f - s for f, s in zip(fast[len(fast) - len(slow):], slow)]
        sig = _ema_series(macd, 9)
        if sig:
            out["macd"], out["macd_sig"] = macd[-1], sig[-1]
    if len(d) >= 20:
        tp = [(b["h"] + b["l"] + b["c"]) / 3 for b in d[-20:]]
        m = sum(tp) / 20
        md = sum(abs(x - m) for x in tp) / 20
        out["cci20"] = (tp[-1] - m) / (0.015 * md) if md else 0.0
    if len(d) >= 15:
        tp = [(b["h"] + b["l"] + b["c"]) / 3 for b in d[-15:]]
        pos = sum(tp[i] * d[-15 + i]["v"] for i in range(1, 15) if tp[i] > tp[i - 1])
        neg = sum(tp[i] * d[-15 + i]["v"] for i in range(1, 15) if tp[i] < tp[i - 1])
        out["mfi14"] = 100.0 if neg == 0 else 100 - 100 / (1 + pos / neg)
    if len(c) >= 200:
        out["sma200"] = _sma(c, 200)
        out["ema200"] = _ema(c, 200)
    rs = [_rsi(c[:len(c) - i]) for i in range(1, 4)]
    if all(v is not None for v in rs):
        out["rsi_max3"] = max(rs)
    return out


def momentum_score(m):
    """Momentum score 0-100 from daily_metrics: 50 = no clear push. Averages 30, RSI 25, place in the 20-day range 20,
    1-week move 15, MACD 10. A part without data (new listings) is left out and the rest scaled up; None when too little is left."""
    if not m or not m.get("close"):
        return None
    c, clip, parts = m["close"], lambda v: max(0.0, min(1.0, v)), []
    for k in ("ema9", "ema21", "sma200"):
        if m.get(k):
            parts.append((10, 1.0 if c > m[k] else 0.0))
    if m.get("rsi") is not None:
        parts.append((25, clip((m["rsi"] - 30) / 40)))
    if m.get("hi20") and m.get("lo20") and m["hi20"] > m["lo20"]:
        parts.append((20, clip((c - m["lo20"]) / (m["hi20"] - m["lo20"]))))
    if m.get("chg5") is not None:
        parts.append((15, clip((m["chg5"] + 5) / 10)))
    if m.get("macd") is not None and m.get("macd_sig") is not None:
        parts.append((10, 1.0 if m["macd"] > m["macd_sig"] else 0.0))
    w = sum(p[0] for p in parts)
    return round(sum(a * b for a, b in parts) / w * 100) if w >= 70 else None


def daily_metrics(d):
    """Values for the Chartink-style daily conditions (latest bar = today)."""
    if len(d) < 25:
        return None
    c = [b["c"] for b in d]
    r = lambda v, k=2: round(v, k) if v is not None else None
    prev5 = d[-6:-1]
    return {"date": d[-1]["d"], "close": r(c[-1]), "open": r(d[-1]["o"]), "prev_open": r(d[-2]["o"]),
            "prev_close": r(c[-2]), "sma20": r(_sma(c, 20)), "rsi": r(_rsi(c), 1),
            "ema9": r(_ema(c, 9)), "ema21": r(_ema(c, 21)), "ema9_p": r(_ema(c[:-1], 9)), "ema21_p": r(_ema(c[:-1], 21)),
            "hi5": r(max(b["h"] for b in prev5)), "lo5": r(min(b["l"] for b in prev5)),
            "vol": d[-1]["v"], "vol_sma5": r(_sma([b["v"] for b in d], 5), 0),
            "vol_prev5": [b["v"] for b in prev5],  # volumes of the 5 sessions before today (oldest first)
            "high250": r(max(b["h"] for b in d[-250:])), "days": len(d),
            "hi20": r(max(b["h"] for b in d[-20:])), "lo20": r(min(b["l"] for b in d[-20:])),
            "chg5": r((c[-1] / c[-6] - 1) * 100) if len(c) > 5 and c[-6] else None,
            **{k: r(v, 2) for k, v in _momentum(d).items()}}


def weekly_metrics(d):
    """Weekly candles (Monday-Friday) from the daily bars, for the Option Selling W score: close, 10-week average,
    5 / 10-week EMAs, weekly RSI 14, the 26-week high / low and the 4-week change. The current week is still forming."""
    from datetime import date as _date
    wk = []
    for b in d:
        y, w, _ = _date.fromisoformat(b["d"]).isocalendar()
        if wk and wk[-1]["k"] == (y, w):
            x = wk[-1]
            x["h"], x["l"], x["c"] = max(x["h"], b["h"]), min(x["l"], b["l"]), b["c"]
        else:
            wk.append({"k": (y, w), "h": b["h"], "l": b["l"], "c": b["c"]})
    if len(wk) < 20:
        return None
    c = [x["c"] for x in wk]
    r = lambda v, k=2: round(v, k) if v is not None else None
    return {"close": r(c[-1]), "sma10": r(_sma(c, 10)), "ema5": r(_ema(c, 5)), "ema10": r(_ema(c, 10)), "rsi": r(_rsi(c), 1),
            "hi26": r(max(x["h"] for x in wk[-26:])), "lo26": r(min(x["l"] for x in wk[-26:])),
            "chg4": r((c[-1] / c[-5] - 1) * 100) if c[-5] else None}


def hourly_metrics(h):
    if len(h) < 25:
        return None
    c = [b["c"] for b in h]
    r = lambda v, k=2: round(v, k) if v is not None else None
    prev5 = h[-6:-1]
    return {"close": r(c[-1]), "sma20": r(_sma(c, 20)), "rsi": r(_rsi(c), 1),
            "hi5": r(max(b["h"] for b in prev5)), "lo5": r(min(b["l"] for b in prev5)), "candle": h[-1]["t"]}


def to_hourly_clock(c15):
    """1-hour candles on clock hours (09:15-10:00, 10:00-11:00, ... 15:00-15:30), as
    Chartink builds them; used by the Bullish / Bearish Intraday scans."""
    out = []
    for b in c15:
        slot = max(b["m"] // 60 * 60, OPEN)
        if out and out[-1]["d"] == b["d"] and out[-1]["m"] == slot:
            h = out[-1]
            h["h"], h["l"], h["c"], h["v"] = max(h["h"], b["h"]), min(h["l"], b["l"]), b["c"], h["v"] + b["v"]
        else:
            out.append({**b, "m": slot, "t": f"{slot // 60:02d}:{slot % 60:02d}"})
    return out


def to_hourly(c15, mins=60):
    """15-min candles -> 30-min / 1-hour candles aligned to 09:15."""
    out = []
    for b in c15:
        slot = OPEN + (b["m"] - OPEN) // mins * mins
        if out and out[-1]["d"] == b["d"] and out[-1]["m"] == slot:
            h = out[-1]
            h["h"], h["l"], h["c"], h["v"] = max(h["h"], b["h"]), min(h["l"], b["l"]), b["c"], h["v"] + b["v"]
        else:
            out.append({**b, "m": slot, "t": f"{slot // 60:02d}:{slot % 60:02d}"})
    return out


def scan_flags(t15, t30, d, h):
    """Which scans a stock passes, with the app's default thresholds (Trending:
    RSI 60, ADX 25, both 15-min and 30-min; the other three are fixed rules)."""
    def trend_ok(t, bull):
        if not t or t.get("vwap") is None:
            return False
        c = t["close"]
        above = (lambda v: v is not None and (c > v if bull else c < v))
        return (above(t["vwap"]) and above(t["ema5"]) and above(t["ema9"]) and above(t["ema21"]) and t["st_dir"] == (1 if bull else -1)
                and t["rsi"] is not None and (t["rsi"] > 60 if bull else t["rsi"] < 40)
                and t["adx"] is not None and t["adx"] > 25 and (t["dip"] > t["dim"] if bull else t["dim"] > t["dip"]))
    f = {"trend_bull": trend_ok(t15, True) and trend_ok(t30, True),
         "trend_bear": trend_ok(t15, False) and trend_ok(t30, False), "bull": False, "bear": False, "btst": False}
    if d and h and None not in (d["sma20"], d["rsi"], h["sma20"], h["rsi"]):
        f["bull"] = (d["close"] > d["sma20"] and d["close"] > d["hi5"] and h["close"] > h["sma20"]
                     and h["close"] > h["hi5"] and d["rsi"] > 60 and h["rsi"] > 60)
        f["bear"] = (d["close"] < d["sma20"] and d["close"] < d["lo5"] and h["close"] < h["sma20"]
                     and h["close"] < h["lo5"] and d["rsi"] < 40 and h["rsi"] < 40)
    if d and d["vol_sma5"] and d["rsi"] is not None:
        f["btst"] = (d["vol"] > 3 * d["vol_sma5"] and d["rsi"] > 65 and d["open"] > d["prev_open"]
                     and d["close"] > d["prev_close"] and d["close"] >= 0.85 * d["high250"])
    return f


def pack_step(t):
    """One replayed candle for the page: [code, RSI, ADX]. The page only compares the prices, so `code` keeps each
    comparison as one base-4 digit (0 no value, 1 below, 2 equal, 3 above), lowest digit first: close vs VWAP, EMA 5,
    EMA 9, EMA 21; EMA 9 vs EMA 21; DI+ vs DI-; Supertrend direction vs 0. lib.js unpackStep is the reader."""
    if not t:
        return 0
    cmp = lambda a, b: 0 if a is None or b is None else 2 + (a > b) - (a < b)
    c, code = t["close"], 0
    for d in (cmp(t["st_dir"], 0), cmp(t["dip"], t["dim"]), cmp(t["ema9"], t["ema21"]),
              cmp(c, t["ema21"]), cmp(c, t["ema9"]), cmp(c, t["ema5"]), cmp(c, t["vwap"])):
        code = code * 4 + d
    return [code, t["rsi"], t["adx"]]


def radar_times(c15, daily, now_min, memo=None):
    """Replay today's 15-minute candles: for each scan, the time the stock's current
    run of meeting every condition began ("on radar since"), as the close time of the
    first qualifying candle (capped at now for the candle still forming).
    memo (a dict kept per stock) reuses the values of candles whose data, and all data before them, did not change."""
    if not c15:
        return {}
    day = c15[-1]["d"]
    first = next(i for i, b in enumerate(c15) if b["d"] == day)
    hist = [b for b in daily if b["d"] < day]
    since, steps = {}, []
    pack = pack_step
    old, new = memo or {}, {}
    vals = lambda bars: tuple(tuple(b.values()) for b in bars)
    key = hash((vals(c15[:first]), vals(hist)))
    for i in range(first, len(c15)):
        key = hash((key, vals(c15[i:i + 1])))
        if key not in old:
            part = c15[:i + 1]
            t15, t60, t30 = indicators(part), indicators(to_hourly(part)), indicators(to_hourly(part, 30))
            old[key] = (scan_flags(t15, t30, daily_metrics(with_today(hist, part)), hourly_metrics(to_hourly_clock(part))),
                        pack(t15), pack(t60), pack(t30))
        flags, p15, p60, p30 = new[key] = old[key]
        end = min(c15[i]["m"] + 15, now_min, CLOSE)
        hhmm = f"{end // 60:02d}:{end % 60:02d}"
        steps.append([hhmm, p15, p60, p30])  # 30-min last: the page reads by position
        for k, ok in flags.items():
            if ok:
                since.setdefault(k, hhmm)
            else:
                since.pop(k, None)
    if memo is not None:
        memo.clear()
        memo.update(new)
    since["steps"] = steps  # per-candle indicator values, so the page can time any settings
    return since




def fill_tail(c15, day_bars, session):
    """Yahoo sometimes lacks the last 15-min candle(s) of the session (e.g. 15:15-15:30).
    Rebuild any missing candles after Yahoo's last one from NSE's per-minute bars
    ({minute: [o, h, l, c, ...]}) that the engine keeps for the current session."""
    if not day_bars or not session:
        return c15
    today = [b for b in c15 if b["d"] == session]
    if not today and c15 and c15[-1]["d"] > session:
        return c15
    last = today[-1]["m"] if today else OPEN - 15
    out = list(c15)
    for slot in range(last + 15, CLOSE, 15):
        ms = [day_bars[m] for m in range(slot, slot + 15) if m in day_bars]
        if ms:
            out.append({"d": session, "m": slot, "t": f"{slot // 60:02d}:{slot % 60:02d}", "o": ms[0][0],
                        "h": max(b[1] for b in ms), "l": min(b[2] for b in ms), "c": ms[-1][3], "v": 0})
    return out


def yahoo_1m_today(symbol):
    """Latest session's 1-minute OHLCV from Yahoo: (date, {minute: (o, h, l, c, v)})."""
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/" + quote(symbol + ".NS", safe="")
           + "?interval=1m&range=1d")
    r = sources.yahoo.get(url, timeout=12)["chart"]["result"][0]
    q = r["indicators"]["quote"][0]
    out, day = {}, None
    for t, o, h, l, c, v in zip(r.get("timestamp") or [], q["open"], q["high"], q["low"], q["close"], q["volume"]):
        if None in (o, h, l, c):
            continue
        ist = datetime.fromtimestamp(t, timezone.utc) + timedelta(hours=5, minutes=30)
        m = ist.hour * 60 + ist.minute
        if OPEN <= m < CLOSE:
            day = ist.date().isoformat()
            out[m] = (o, h, l, c, v or 0)
    return day, out


def first_minute(y1m, prev):
    """The 9:15 one-minute candle with yesterday's close (First Minute screens). None until the
    9:16 candle has started (the first one is final only then) or when Yahoo lacks that minute."""
    b = y1m.get(OPEN)
    if not b or not prev or max(y1m) <= OPEN:
        return None
    return {"o": round(b[0], 2), "h": round(b[1], 2), "l": round(b[2], 2), "c": round(b[3], 2), "prev": prev}


def today_from_minutes(session, y1m, nse_bars, ltp=None, size=15):
    """Today's 15-min candles built minute by minute: Yahoo 1-min OHLCV where present
    (true intra-minute high/low), NSE's per-minute bars for minutes Yahoo lacks (it
    often drops the last 15 minutes), and the final close set to NSE's price (the
    official close after 15:30), as Chartink and charts show it."""
    mins = dict(y1m)
    for m, b in (nse_bars or {}).items():
        if m not in mins and OPEN <= m < CLOSE:
            mins[m] = (b[0], b[1], b[2], b[3], 0)
    out = []
    for m in sorted(mins):
        o, h, l, c, v = mins[m]
        slot = OPEN + (m - OPEN) // size * size
        if out and out[-1]["m"] == slot:
            b = out[-1]
            b["h"], b["l"], b["c"], b["v"] = max(b["h"], h), min(b["l"], l), c, b["v"] + v
        else:
            out.append({"d": session, "m": slot, "t": f"{slot // 60:02d}:{slot % 60:02d}", "o": o, "h": h, "l": l, "c": c, "v": v})
    if out and ltp:
        b = out[-1]
        b["c"], b["h"], b["l"] = ltp, max(b["h"], ltp), min(b["l"], ltp)
    return out


# The last full pass is kept on disk, so a restart shows it at once instead of empty lists for minutes.
# Used only by the same version of this file, and in market hours only when it is a few minutes old.
SAVED = DB_PATH.parent / "trend_rows.json"
HISTORY = DB_PATH.parent / "trend_history.pkl"  # candles before today + daily bars: fetched once a day, reused after a restart
HISTORY_V = 1  # raise when the stored candle format changes
CODE = hashlib.md5(Path(__file__).read_bytes()).hexdigest()


class TrendScan:
    def __init__(self, engine):
        self.engine = engine
        self.lock = threading.Lock()
        self.rows = {}  # sym -> {"15": {...}, "60": {...}, "daily": {...}, "hourly": {...}, "at": epoch}
        self.daily = {}  # sym -> (fetched_on_date, [daily bars]) — history refreshed once a day
        self.memo = {}  # sym -> values of today's closed candles (radar_times)
        self.dirty = False  # history fetched since it was last saved
        self.warmed = None  # date whose history was fetched before the open
        self.hist = {}  # (sym, "15") -> (session, [15-min candles before that session])
        self.cycle = {"state": "starting", "done": 0, "total": 0, "started": None, "finished": None}
        self.thread = None
        self._restore()

    def _restore(self):
        try:
            d = json.loads(SAVED.read_text())
            age = time.time() - d["at"]
            if d["code"] == CODE and age < (1200 if self._market_hours() else 4 * 86400):
                self.rows, self.cycle["finished"] = d["rows"], d["finished"]
        except FileNotFoundError:
            pass
        except Exception:
            traceback.print_exc(limit=1)
        try:
            d = pickle.loads(HISTORY.read_bytes())  # our own file, written by _save
            if d["v"] == HISTORY_V:
                self.hist, self.daily = d["hist"], d["daily"]
        except FileNotFoundError:
            pass
        except Exception:
            traceback.print_exc(limit=1)

    def _save_history(self):
        if not self.dirty:
            return
        try:
            self.dirty = False
            tmp = HISTORY.with_suffix(".tmp")
            tmp.write_bytes(pickle.dumps({"v": HISTORY_V, "hist": self.hist, "daily": self.daily}, protocol=5))
            tmp.replace(HISTORY)
        except Exception:
            traceback.print_exc(limit=1)

    def _warm(self, syms):
        """Weekdays 8:00-9:15: fetch the candles before today, so the first pass after the open needs one request per stock."""
        now = datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)
        day, m = now.date().isoformat(), now.hour * 60 + now.minute
        if now.weekday() > 4 or not 480 <= m < OPEN or self.warmed == day:
            return
        self.warmed = day

        def one(s):
            for kind, fetch in (("15", yahoo_15m), ("5", yahoo_5m)):
                try:
                    if (self.hist.get((s, kind, "next")) or (None,))[0] != day:
                        self.hist[(s, kind, "next")] = (day, [b for b in fetch(s) if b["d"] < day])
                        self.dirty = True
                except Exception:
                    pass  # fetched after the open instead
        with ThreadPoolExecutor(max_workers=4) as ex:
            list(ex.map(one, syms))
        self._save_history()

    def _pause(self):
        """Seconds to the next pass: 15 in market hours; else 30 minutes, but never past 8:00 or the 9:15 open on a weekday."""
        if self._market_hours():
            return 15
        now = datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)
        s = now.hour * 3600 + now.minute * 60 + now.second
        waits = [t * 60 - s for t in (480, OPEN) if t * 60 > s] if now.weekday() < 5 else []
        return max(5, min([1800, *waits]))

    def _save(self):
        try:
            with self.lock:
                text = json.dumps({"code": CODE, "at": time.time(), "finished": self.cycle["finished"], "rows": self.rows})
            tmp = SAVED.with_suffix(".tmp")
            tmp.write_text(text)
            tmp.replace(SAVED)
        except Exception:
            traceback.print_exc(limit=1)

    def ensure_started(self):
        if self.thread is None or not self.thread.is_alive():
            self.thread = threading.Thread(target=self._loop, name="trend-scan", daemon=True)
            self.thread.start()

    def _market_hours(self):
        now = datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)
        m = now.hour * 60 + now.minute
        return now.weekday() < 5 and OPEN <= m <= CLOSE + 5

    def _loop(self):
        while True:
            uni = self.engine.uni
            if not uni:
                time.sleep(5)
                continue
            if self.engine.backfill.get("state") != "idle" or not self.engine.backfill.get("at") or not self.engine.quotes:
                time.sleep(5)  # wait for NSE's per-minute bars + quotes (used to complete today's candles)
                continue
            syms = sorted(uni["scan"])
            self.cycle = {"state": "running", "done": 0, "total": len(syms),
                          "started": datetime.now(timezone.utc).isoformat(), "finished": self.cycle.get("finished")}
            # 4 stocks at a time (Yahoo calls stay paced by the shared client); one pass fits well inside 3 minutes
            with ThreadPoolExecutor(max_workers=4) as ex:
                list(ex.map(lambda s: self._scan_one(s, uni), syms))
            self.cycle["state"] = "idle"
            self.cycle["finished"] = datetime.now(timezone.utc).isoformat()
            self._save()
            self._save_history()
            self._warm(syms)
            time.sleep(self._pause())  # continuous refresh in market hours (one pass takes about a minute)

    def _history(self, s, kind, session, fetch):
        """Candles before today, fetched once per session (they don't change during the day)."""
        hit = self.hist.get((s, kind))
        if not hit or hit[0] != session:
            hit = self.hist.pop((s, kind, "next"), None)  # fetched before the open
            if not hit or hit[0] != session:
                hit = (session, [b for b in fetch(s) if b["d"] < session])
            self.dirty = True
            self.hist[(s, kind)] = hit
        return hit[1]

    def _scan_one(self, s, uni):
        try:
            with self.engine.lock:
                day_bars, session = dict(self.engine.bars.get(s) or {}), self.engine.session
                ltp = ((self.engine.quotes or {}).get(s) or {}).get("ltp")
            y_day, y1m = yahoo_1m_today(s)
            minutes = bool(session and y_day in (session, None) and (y1m or day_bars))
            if minutes:
                # history once a day, today rebuilt from 1-minute data every pass
                c15 = self._history(s, "15", session, yahoo_15m) + today_from_minutes(session, y1m, day_bars, ltp)
            else:
                c15 = fill_tail(yahoo_15m(s), day_bars, session)
            h1 = to_hourly(c15)
            try:  # 3-min candles of today, from 1-minute data (VWAP pullback screens)
                c3 = today_from_minutes(session, y1m, day_bars, ltp, size=3) if minutes else []
            except Exception:
                c3 = []
            try:  # 5-min candles: history once per session + today rebuilt from 1-minute data
                c5 = (self._history(s, "5", session, yahoo_5m) + today_from_minutes(session, y1m, day_bars, ltp, size=5)) if minutes else yahoo_5m(s)
            except Exception:
                c5 = []
            today = datetime.now(timezone.utc).date().isoformat()
            if self.daily.get(s, (None,))[0] != today:
                self.daily[s] = (today, yahoo_daily(s))
                self.dirty = True
            q = (self.engine.quotes or {}).get(s)
            nse_q = q if q and self.engine.session == (c15[-1]["d"] if c15 else None) else None
            d1 = with_today(self.daily[s][1], c15, nse_q)
            row = {"15": indicators(c15), "30": indicators(to_hourly(c15, 30)), "60": indicators(h1), "m5": m5_metrics(c5), "m3": m3_metrics(c3), "m1": first_minute(y1m, (q or {}).get("prev")) if minutes and y_day == session else None, "daily": daily_metrics(d1), "weekly": weekly_metrics(d1),
                   "hourly": hourly_metrics(to_hourly_clock(c15)), "at": time.time()}
            now = datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)
            now_min = now.hour * 60 + now.minute if now.date().isoformat() == (c15[-1]["d"] if c15 else "") else CLOSE
            row["since"] = radar_times(c15, self.daily[s][1], now_min, self.memo.setdefault(s, {}))
            with self.lock:
                self.rows[s] = row
        except Exception:
            traceback.print_exc(limit=1)
        with self.lock:
            self.cycle["done"] += 1

    def momentum(self):
        """{symbol: momentum score} for the live stock list."""
        with self.lock:
            rows = dict(self.rows)
        return {s: momentum_score(r.get("daily")) for s, r in rows.items()}

    def snapshot(self):
        self.ensure_started()
        eng = self.engine
        out = []
        with eng.lock:
            stocks = dict(eng.uni["stocks"]) if eng.uni else {}
            quotes = dict(eng.quotes or {})
        with self.lock:
            rows = dict(self.rows)
        for s, row in rows.items():
            meta = stocks.get(s)
            if not meta:
                continue
            q = quotes.get(s) or {}
            prev = q.get("prev")
            ltp = q.get("ltp")
            out.append({"symbol": s, "company": meta.get("company"), "sector": meta.get("sector"),
                        "sectors": meta.get("sectors", []), "fo": meta.get("fo"),
                        "ltp": ltp, "pct_prev": round((ltp - prev) / prev * 100, 2) if ltp and prev else None,
                        "tf15": row["15"], "tf30": row.get("30"), "tf60": row["60"], "m5": row.get("m5"), "m3": row.get("m3"), "m1": row.get("m1"), "daily": row.get("daily"), "weekly": row.get("weekly"), "hourly": row.get("hourly"),
                        "since": {k: v for k, v in row.get("since", {}).items() if k != "steps"},
                        "steps": row.get("since", {}).get("steps", [])})
        return {"rows": out, "cycle": self.cycle, "fetched_at": datetime.now(timezone.utc).isoformat()}
