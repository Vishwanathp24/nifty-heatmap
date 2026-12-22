"""Intraday Scanner > Premium Breakout > BTST: a "buy today, sell tomorrow" option-premium rule set, tracked on Nifty.

Rules tracked (one setup per trading day):
  09:20  mark one call and one put of the weekly expiry whose premium is nearest Rs 62.50, inside Rs 50-75
         (on expiry day, next week's expiry). No strike in the band = that side is skipped.
  alert  = marked premium x 1.5. Whichever side reaches its alert first is the rule's entry (at the alert price);
         the other side is dropped. Only one entry per day.
  stop   = half the entry price. No target.
  exit   = 09:25 on the next trading day, whatever the price (a gap below the stop exits at the open price).
A rule tracker, not a recommendation: it shows what the rules did, never what to buy."""
import json
import threading
import time
from datetime import datetime, timedelta, timezone

from store import DB_PATH

IST = timezone(timedelta(hours=5, minutes=30))
FILE = DB_PATH.parent / "btst.json"
SYMBOL = "NIFTY"
LO, HI, AIM = 50, 75, 62.5
ALERT_X = 1.5
MARK = 9 * 60 + 20        # 09:20 mark
EXIT = 9 * 60 + 25        # 09:25 next-day exit
LAST = 15 * 60 + 30       # entries only during the session
KEEP = 60                 # days of history kept
_lock = threading.Lock()
_state = {"days": None}   # {date: setup}


def _hhmm(m):
    return f"{m // 60:02d}:{m % 60:02d}"


def _px(o):
    """Option price: last traded price, else the mid of bid / ask."""
    if o.get("mark"):
        return o["mark"]
    b, a = o.get("bid"), o.get("ask")
    return (b + a) / 2 if b and a and b > 0 and a > 0 else None


def _load():
    if _state["days"] is None:
        try:
            _state["days"] = json.loads(FILE.read_text()).get("days") or {}
        except (OSError, ValueError):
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


def _expiry(data, today):
    """Nearest expiry with a chain; on expiry day, the next one."""
    exps = [e for e in data.get("expiries") or [] if e.get("chain")]
    for e in exps:
        if (e.get("expiry") or "")[:10] != today:
            return e
    return None


def _pick(chain, side):
    best = None
    for row in chain or []:
        o = row.get(side) or {}
        p = _px(o)
        if not p or not (LO <= p <= HI):
            continue
        if best is None or abs(p - AIM) < abs(best["mark"] - AIM):
            best = {"strike": row["k"], "mark": round(p, 2)}
    if best:
        best.update(alert=round(best["mark"] * ALERT_X, 2), last=best["mark"], high=best["mark"], status="waiting")
    return best


def _price(data, code, strike, side):
    for e in data.get("expiries") or []:
        if e.get("code") == code:
            for row in e.get("chain") or []:
                if row.get("k") == strike:
                    return _px(row.get(side) or {})
    return None


def tick(get_chain, notify=None):
    now = datetime.now(IST)
    today, m = now.date().isoformat(), now.hour * 60 + now.minute
    try:
        data = get_chain(SYMBOL)
    except Exception:
        return
    if not data:
        return
    alerts = []
    with _lock:
        days = _load()
        # 1) yesterday's (or older) open trade: stop on a gap, else exit at 09:25
        for d, s in days.items():
            if d >= today or s.get("status") != "holding":
                continue
            x = s[s["side"]]
            p = _price(data, s["expiry"], x["strike"], "call" if s["side"] == "ce" else "put")
            if not p:
                continue
            x["last"], x["high"] = round(p, 2), round(max(x.get("high") or 0, p), 2)
            if p <= s["stop"]:
                s.update(status="stopped", exit=round(p, 2), exit_at=f"{today} {_hhmm(m)}", gap=True)
            elif m >= EXIT:
                s.update(status="exited", exit=round(p, 2), exit_at=f"{today} {_hhmm(m)}")
            else:
                continue
            s["pnl_pct"] = round((s["exit"] - s["entry"]) / s["entry"] * 100, 1)
            alerts.append((f"🌅 BTST exit · {SYMBOL} {int(x['strike'])} {s['side'].upper()} at ₹{s['exit']:.1f}",
                           f"Entry ₹{s['entry']:.1f} on {d} → {s['pnl_pct']:+.1f}% ({'gap below the stop' if s.get('gap') else '09:25 exit'})"))
        # 2) today's 09:20 mark
        if m >= MARK and today not in days and m < LAST:
            e = _expiry(data, today)
            if e:
                s = {"expiry": e["code"], "expiry_date": (e.get("expiry") or "")[:10], "marked_at": _hhmm(m), "spot": data.get("spot"),
                     "ce": _pick(e["chain"], "call"), "pe": _pick(e["chain"], "put"), "status": "waiting", "side": None}
                if not s["ce"] and not s["pe"]:
                    s["status"] = "skipped"
                days[today] = s
                if notify and s["status"] == "waiting":
                    parts = [f"{int(s[k]['strike'])} {k.upper()} ₹{s[k]['mark']:.1f} → alert ₹{s[k]['alert']:.1f}" for k in ("ce", "pe") if s[k]]
                    notify(f"🌙 BTST marked {s['marked_at']} · {SYMBOL} {s['expiry'][:6]}", " · ".join(parts) + "\nFirst to +50% is the rule's entry; stop = half.", "nse-btst-mark")
        # 3) today's setup: first side to its alert, then the stop
        s = days.get(today)
        if s and s["status"] in ("waiting", "holding") and m < LAST:
            for k, side in (("ce", "call"), ("pe", "put")):
                x = s.get(k)
                if not x or (s["side"] and s["side"] != k):
                    continue
                p = _price(data, s["expiry"], x["strike"], side)
                if not p:
                    continue
                x["last"], x["high"] = round(p, 2), round(max(x["high"], p), 2)
                if s["status"] == "waiting" and p >= x["alert"]:
                    s.update(status="holding", side=k, entry=x["alert"], entry_at=_hhmm(m), stop=round(x["alert"] / 2, 2))
                    other = s["pe" if k == "ce" else "ce"]
                    if other:
                        other["status"] = "dropped"
                    x["status"] = "entered"
                    alerts.append((f"🚀 BTST entry · {SYMBOL} {int(x['strike'])} {k.upper()} reached ₹{x['alert']:.1f} (+50%)",
                                   f"Premium ₹{p:.1f} at {_hhmm(m)}. Rule: stop ₹{s['stop']:.1f} (half), no target, exit 09:25 next trading day."))
                elif s["status"] == "holding" and s["side"] == k and p <= s["stop"]:
                    s.update(status="stopped", exit=s["stop"], exit_at=f"{today} {_hhmm(m)}", pnl_pct=-50.0)
                    alerts.append((f"🛑 BTST stop · {SYMBOL} {int(x['strike'])} {k.upper()} at ₹{s['stop']:.1f}", f"Premium ₹{p:.1f} at {_hhmm(m)}"))
        if s and s["status"] == "waiting" and m >= LAST - 1:
            s["status"] = "no_trade"
        _save()
    if notify:
        for title, body in alerts:
            notify(title, body, "nse-btst-" + title[:30])


def snapshot():
    now = datetime.now(IST)
    with _lock:
        days = json.loads(json.dumps(_load()))
    rows = [{"day": d, **s} for d, s in sorted(days.items(), reverse=True)]
    done = [r for r in rows if r.get("pnl_pct") is not None]
    wins = [r for r in done if r["pnl_pct"] > 0]
    return {"today": now.date().isoformat(), "rows": rows,
            "stats": {"trades": len(done), "wins": len(wins), "avg_pct": round(sum(r["pnl_pct"] for r in done) / len(done), 1) if done else None,
                      "best": max((r["pnl_pct"] for r in done), default=None), "worst": min((r["pnl_pct"] for r in done), default=None),
                      "no_trade": sum(1 for r in rows if r["status"] in ("no_trade", "skipped"))},
            "rules": {"band": [LO, HI], "aim": AIM, "alert_x": ALERT_X, "mark": _hhmm(MARK), "exit": _hhmm(EXIT)}}


def start(get_chain, is_open, notify=None):
    def loop():
        while True:
            try:
                if is_open():
                    tick(get_chain, notify)
            except Exception:
                pass
            time.sleep(60)
    threading.Thread(target=loop, name="btst", daemon=True).start()
