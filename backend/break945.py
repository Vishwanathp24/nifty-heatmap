"""Intraday Scanner > Premium Breakout > 9:45 Break: an option-selling rule set (CA Kaushal Somani, KpsoClub), tracked on Nifty.

Rules tracked (one trade a day):
  09:15-09:45  mark Nifty's high and low
  signal  = first 3-minute candle that closes outside that range; its high (upside) or low (downside) is the trigger.
            A later candle closing outside on the other side, before the trigger breaks, replaces it.
  entry   = Nifty trades beyond the trigger: sell the at-the-money put (upside) or call (downside) of the nearest
            expiry, and buy the same type 200 points further out as the hedge
  exit    = sold option down 30 points (target), up 50 points (stop), or 15:15
Option prices are read from NSE's chain about once a minute, only while the app is running, so days it missed keep
the index signal alone. A rule tracker, not a recommendation."""
import json
import threading
import time
from datetime import datetime, timedelta, timezone

import sources
from store import DB_PATH

IST = timezone(timedelta(hours=5, minutes=30))
FILE = DB_PATH.parent / "break945.json"
SYMBOL, YAHOO = "NIFTY", "%5ENSEI"
OPEN, RANGE_END, EXIT = 9 * 60 + 15, 9 * 60 + 45, 15 * 60 + 15
TF = 3                # signal candle, minutes
STEP, HEDGE = 50, 200  # strike gap, hedge distance
TARGET, STOP = 30, 50  # premium points
LATE = 4              # minutes after the break in which the chain price still counts as the entry price
KEEP = 60
_lock = threading.Lock()
_state = {"days": None, "past": None, "now": None}


def _hhmm(m):
    return f"{m // 60:02d}:{m % 60:02d}"


def _load():
    if _state["days"] is None:
        try:
            _state["days"] = json.loads(FILE.read_text())["days"]
        except (OSError, ValueError, KeyError):
            _state["days"] = {}
    return _state["days"]


def _save():
    days = _state["days"]
    for k in sorted(days)[:-KEEP]:
        days.pop(k, None)
    try:
        FILE.write_text(json.dumps({"days": days}))
    except OSError:
        pass


def _bars(rng):
    """{date: {minute of day: (high, low, close)}} from Yahoo's 1-minute Nifty candles."""
    r = sources.yahoo.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{YAHOO}?interval=1m&range={rng}", timeout=12)["chart"]["result"][0]
    q, out = r["indicators"]["quote"][0], {}
    for t, h, l, c in zip(r.get("timestamp") or [], q["high"], q["low"], q["close"]):
        if None not in (h, l, c):
            d = datetime.fromtimestamp(t, IST)
            out.setdefault(d.date().isoformat(), {})[d.hour * 60 + d.minute] = (h, l, c)
    return out


def signal(bars, now_min):
    """The index side of the rules for one day, as far as now_min."""
    opening = [bars[m] for m in range(OPEN, RANGE_END) if m in bars]
    if not opening:
        return {"state": "before"}
    hi, lo = max(b[0] for b in opening), min(b[1] for b in opening)
    out = {"high": round(hi, 2), "low": round(lo, 2)}
    if now_min < RANGE_END:
        return {**out, "state": "forming"}
    sig = None  # (side, trigger, candle end)
    for m in range(RANGE_END, min(now_min + 1, EXIT)):
        b = bars.get(m)
        if b and sig and (b[0] > sig[1] if sig[0] == "up" else b[1] < sig[1]):
            return {**out, "state": "entry", "side": sig[0], "trigger": round(sig[1], 2), "signal_at": _hhmm(sig[2]), "entry_min": m, "entry_at": _hhmm(m)}
        end = m + 1
        if (end - RANGE_END) % TF == 0 and end <= now_min:  # a 3-minute candle has just finished
            c = [bars[x] for x in range(end - TF, end) if x in bars]
            if c:
                side = "up" if c[-1][2] > hi else "down" if c[-1][2] < lo else None
                if side and (not sig or sig[0] != side):
                    sig = (side, max(x[0] for x in c) if side == "up" else min(x[1] for x in c), end)
    if now_min >= EXIT:
        return {**out, "state": "none"}
    if sig:
        return {**out, "state": "signal", "side": sig[0], "trigger": round(sig[1], 2), "signal_at": _hhmm(sig[2])}
    return {**out, "state": "inside"}


def _move(bars, s):
    """Nifty points from the trigger to 15:15, plus = the way of the break."""
    last = [bars[m][2] for m in range(s["entry_min"], EXIT) if m in bars]
    return round((last[-1] - s["trigger"]) * (1 if s["side"] == "up" else -1), 1) if last else None


def _px(data, code, strike, key):
    """Last traded price, else the middle of bid and ask."""
    for e in data.get("expiries") or []:
        if e.get("code") == code:
            for row in e.get("chain") or []:
                if row["k"] == strike:
                    o = row.get(key) or {}
                    b, a = o.get("bid"), o.get("ask")
                    return o.get("mark") or ((a + b) / 2 if a and b else None)
    return None


def _enter(s, data):
    e = next((e for e in data.get("expiries") or [] if e.get("chain")), None)
    if not e:
        return
    put = s["side"] == "up"
    key = "put" if put else "call"
    k = round(s["trigger"] / STEP) * STEP
    h = k - HEDGE if put else k + HEDGE
    p, hp = _px(data, e["code"], k, key), _px(data, e["code"], h, key)
    if p and hp:
        s["leg"] = {"type": "PE" if put else "CE", "expiry": e["code"], "strike": k, "hedge": h, "entry": round(p, 2), "hedge_entry": round(hp, 2),
                    "target": round(p - TARGET, 2), "stop": round(p + STOP, 2), "last": round(p, 2), "hedge_last": round(hp, 2), "status": "open"}


def _follow(s, data, m):
    x = s["leg"]
    key = "put" if x["type"] == "PE" else "call"
    p, hp = _px(data, x["expiry"], x["strike"], key), _px(data, x["expiry"], x["hedge"], key)
    if not p:
        return
    x["last"] = round(p, 2)
    if hp:
        x["hedge_last"] = round(hp, 2)
    # target fills at its own price; a stop is counted at the price seen, which can be worse
    done = ("target", x["target"]) if p <= x["target"] else ("stop", x["last"]) if p >= x["stop"] else ("time", x["last"]) if m >= EXIT else None
    if done:
        x.update(status=done[0], exit=done[1], exit_at=_hhmm(m))
    out = x.get("exit", x["last"])
    x["pts"] = round(x["entry"] - out, 2)
    x["net"] = round(x["pts"] + x["hedge_last"] - x["hedge_entry"], 2)


def _say_entry(s):
    up, x = s["side"] == "up", s.get("leg")
    title = f"⏰ 9:45 Break · Nifty broke {'up' if up else 'down'} at {s['entry_at']}"
    if not x:
        return title, f"Level {s['trigger']:,.2f}. Option prices were not available, so this trade is not tracked."
    goal = f"Target ₹{x['target']:.1f}" if x["target"] > 0 else "No target (premium under ₹30)"
    return title, (f"Rule: sell {x['strike']} {x['type']} ₹{x['entry']:.1f}, hedge {x['hedge']} {x['type']} ₹{x['hedge_entry']:.1f}.\n"
                   f"{goal}, stop ₹{x['stop']:.1f}, or 3:15 PM. Rule tracker, not advice.")


def _say_exit(s):
    x = s["leg"]
    head = {"target": "✅ 9:45 Break · target hit", "stop": "🛑 9:45 Break · stop hit", "time": "🕒 9:45 Break · closed at 3:15"}[x["status"]]
    return f"{head} · {x['strike']} {x['type']}", (f"Sold ₹{x['entry']:.1f}, exit ₹{x['exit']:.1f} at {x['exit_at']}: {x['pts']:+.1f} points. "
                                                   f"With the hedge {x['net']:+.1f}, before charges.")


def tick(get_chain, now=None, get_bars=_bars, notify=None):
    now = now or datetime.now(IST)
    today, m = now.date().isoformat(), now.hour * 60 + now.minute
    say = None
    with _lock:
        s = _load().get(today)
    if not s:
        bars = get_bars("1d").get(today) or {}
        s = signal(bars, m)
        _state["now"] = {"day": today, **s}
        if s["state"] != "entry":
            return
        if m - s["entry_min"] <= LATE:
            _enter(s, get_chain(SYMBOL) or {})
            if not s.get("leg") and m - s["entry_min"] < LATE:
                return  # chain not ready: try again next minute
            say = _say_entry(s)  # a break found late (after a restart) sends nothing
    elif (s.get("leg") or {}).get("status") == "open":
        _follow(s, get_chain(SYMBOL) or {}, m)
        if s["leg"]["status"] != "open":
            say = _say_exit(s)
    else:
        return
    with _lock:
        _load()[today] = s
        _save()
    if notify and say:
        notify(*say, "nse-945-" + ("exit" if (s.get("leg") or {}).get("exit_at") else "break"))


def fill_past(now=None, get_bars=_bars):
    """Once a day: the last sessions' index signals for days the app did not follow, and Nifty's move to 15:15."""
    now = now or datetime.now(IST)
    today, m = now.date().isoformat(), now.hour * 60 + now.minute
    mark = (today, m >= EXIT + 5)
    if _state["past"] == mark:
        return
    got = get_bars("7d")
    with _lock:
        days = _load()
        for d, bars in got.items():
            if d == today and not mark[1]:
                continue
            s = days.get(d) or signal(bars, EXIT)
            if s["state"] == "entry":
                s["move"] = _move(bars, s)
            days[d] = s
        _save()
    _state["past"] = mark


def snapshot():
    import index_options
    now = datetime.now(IST)
    today = now.date().isoformat()
    with _lock:
        days = json.loads(json.dumps(_load()))
    cur = days.get(today) or (_state["now"] if (_state["now"] or {}).get("day") == today else None)
    rows = [{"day": d, **s} for d, s in sorted(days.items(), reverse=True)]
    done = [r["leg"] for r in rows if r.get("leg") and r["leg"]["status"] != "open"]
    return {"today": today, "now": {"day": today, **cur} if cur else None, "rows": [r for r in rows if r["day"] != today], "lot": index_options.lot_size(SYMBOL),
            "stats": {"trades": len(done), "wins": sum(1 for x in done if x["net"] > 0), "net": round(sum(x["net"] for x in done), 1)}}


def start(get_chain, is_open, notify=None):
    def loop():
        while True:
            for job in (fill_past, lambda: is_open() and tick(get_chain, notify=notify)):
                try:
                    job()
                except Exception:
                    pass
            time.sleep(45)
    threading.Thread(target=loop, name="break945", daemon=True).start()
