"""Intraday Scanner > Premium Breakout: the "options premium breakout (GTT)" rules, tracked for Nifty and Bank Nifty.

At 09:20, 09:30 and then every 15 minutes (09:45, 10:00, ... 15:00) a snapshot picks, for the nearest expiry of each
index, one call and one put whose premium is between Rs 50 and Rs 100, choosing the strike with the most open interest
among liquid ones (traded today, bid / ask spread under 3%). For each it works out the strategy's levels:
  trigger = premium x 2, i.e. +100% (the GTT buy price), target 1 = trigger + 10, target 2 = trigger + 20,
  reference stop = trigger - 10 (1:1 against target 1; the strategy leaves the stop to the trader).
Every minute after that the live premium is checked: which side reaches its trigger first (that is the strategy's
entry; it says to cancel the other order), then target 1, target 2 or the reference stop.
A rule tracker, not a recommendation: it never says which to buy beyond what the rules themselves decide."""
import json
import threading
import time
from datetime import datetime, timedelta, timezone

from store import DB_PATH

IST = timezone(timedelta(hours=5, minutes=30))
FILE = DB_PATH.parent / "premium_breakout.json"
INDICES = ("NIFTY", "BANKNIFTY")
LO, HI = 50, 100            # premium band, Rs
TRIGGER_X = 2.0             # trigger = premium x 2 (+100%)
T1, T2, STOP = 10, 20, 10   # points from the trigger
MAX_SPREAD = 0.03           # liquid: bid / ask spread under 3% of the premium
SNAPS = [9 * 60 + 20, 9 * 60 + 30] + list(range(9 * 60 + 45, 15 * 60 + 1, 15))
_lock = threading.Lock()
_state = {"day": None, "snaps": []}


def _hhmm(m):
    return f"{m // 60:02d}:{m % 60:02d}"


def _mid(o):
    b, a = o.get("bid"), o.get("ask")
    if b and a and b > 0 and a > 0:
        return (b + a) / 2
    return o.get("mark")


def _pick(chain, side):
    """The highest-OI liquid strike on one side with a premium of Rs 50-100."""
    best = None
    for row in chain or []:
        o = row.get(side) or {}
        p = _mid(o)
        if not p or not (LO <= p <= HI) or not o.get("vol") or not o.get("oi"):
            continue
        b, a = o.get("bid"), o.get("ask")
        if b and a and (a - b) / p > MAX_SPREAD:
            continue
        if best is None or o["oi"] > best["oi"]:
            best = {"strike": row["k"], "premium": round(p, 2), "oi": o["oi"], "vol": o["vol"]}
    if best:
        tr = round(best["premium"] * TRIGGER_X, 1)
        best.update(trigger=tr, t1=round(tr + T1, 1), t2=round(tr + T2, 1), stop=round(tr - STOP, 1),
                    status="waiting", hit_at=None, t1_at=None, t2_at=None, stop_at=None, last=best["premium"], high=best["premium"])
    return best


def _price(data, code, strike, side):
    for e in data.get("expiries") or []:
        if e.get("code") == code:
            for row in e.get("chain") or []:
                if row.get("k") == strike:
                    return _mid(row.get(side) or {})
    return None


def _load(today):
    try:
        d = json.loads(FILE.read_text())
        return d["snaps"] if d.get("day") == today else []
    except (OSError, ValueError, KeyError):
        return []


def _save():
    try:
        FILE.write_text(json.dumps({"day": _state["day"], "snaps": _state["snaps"]}))
    except OSError:
        pass


def tick(get_chain, notify=None):
    """Called every minute in market hours: take a snapshot when one is due, then update every open setup.
    get_chain(symbol) -> index option data; notify(title, body, tag) sends a phone alert."""
    now = datetime.now(IST)
    today, m = now.date().isoformat(), now.hour * 60 + now.minute
    with _lock:
        if _state["day"] != today:
            _state.update(day=today, snaps=_load(today))
        done = {s["time"] for s in _state["snaps"]}
    due = [t for t in SNAPS if t <= m < t + 15 and _hhmm(t) not in done and m <= 15 * 60 + 10]
    datas = {}
    for sym in INDICES:
        try:
            datas[sym] = get_chain(sym)
        except Exception:
            datas[sym] = None
    if due:
        t = due[-1]
        snap = {"time": _hhmm(t), "rows": []}
        for sym, d in datas.items():
            e = next((x for x in (d or {}).get("expiries") or [] if x.get("chain")), None)
            if not e:
                continue
            snap["rows"].append({"index": sym, "expiry": e["code"], "spot": d.get("spot"), "lot": d.get("lot"),
                                 "ce": _pick(e["chain"], "call"), "pe": _pick(e["chain"], "put"), "first": None})
        with _lock:
            _state["snaps"].append(snap)
        if notify and snap["rows"]:
            lines = []
            for r in snap["rows"]:
                part = [f"{r['index']} {r['expiry'][:6]}"]
                for k in ("ce", "pe"):
                    x = r[k]
                    if x:
                        part.append(f"{int(x['strike'])} {k.upper()} ₹{x['premium']:.0f}→trigger ₹{x['trigger']:.0f} (T {x['t1']:.0f}/{x['t2']:.0f})")
                lines.append(" · ".join(part))
            notify(f"💥 Premium Breakout {snap['time']}", "\n".join(lines) + "\nGTT on both; when one triggers, cancel the other.", f"nse-pbo-{snap['time']}")
    # update every open setup with the live premium
    alerts = []
    with _lock:
        for snap in _state["snaps"]:
            for r in snap["rows"]:
                d = datas.get(r["index"])
                if not d:
                    continue
                for k, side in (("ce", "call"), ("pe", "put")):
                    x = r.get(k)
                    if not x or x["status"] in ("t2", "stopped", "cancelled"):
                        continue
                    p = _price(d, r["expiry"], x["strike"], side)
                    if not p:
                        continue
                    x["last"], x["high"] = round(p, 2), round(max(x["high"], p), 2)
                    hm = _hhmm(m)
                    if x["status"] == "waiting" and p >= x["trigger"]:
                        x["status"], x["hit_at"] = "triggered", hm
                        if not r["first"]:
                            r["first"] = k
                            other = r["pe" if k == "ce" else "ce"]
                            if other and other["status"] == "waiting":
                                other["status"] = "cancelled"
                            alerts.append((f"🚀 {r['index']} {int(x['strike'])} {k.upper()} hit its trigger ₹{x['trigger']:.0f} ({snap['time']} setup)",
                                           f"Premium ₹{p:.1f} at {hm}. Rule: cancel the {'PE' if k == 'ce' else 'CE'} order. T1 ₹{x['t1']:.0f} · T2 ₹{x['t2']:.0f} · ref stop ₹{x['stop']:.0f}"))
                    elif x["status"] in ("triggered", "t1"):
                        if p <= x["stop"]:
                            x["status"], x["stop_at"] = "stopped", hm
                            alerts.append((f"🛑 {r['index']} {int(x['strike'])} {k.upper()} back to the reference stop ₹{x['stop']:.0f}", f"Premium ₹{p:.1f} at {hm} ({snap['time']} setup)"))
                        elif p >= x["t2"]:
                            x["status"], x["t2_at"] = "t2", hm
                            x["t1_at"] = x["t1_at"] or hm
                            alerts.append((f"🎯 {r['index']} {int(x['strike'])} {k.upper()} reached target 2 ₹{x['t2']:.0f}", f"Premium ₹{p:.1f} at {hm} ({snap['time']} setup)"))
                        elif p >= x["t1"] and x["status"] == "triggered":
                            x["status"], x["t1_at"] = "t1", hm
                            alerts.append((f"🎯 {r['index']} {int(x['strike'])} {k.upper()} reached target 1 ₹{x['t1']:.0f}", f"Premium ₹{p:.1f} at {hm} ({snap['time']} setup)"))
        _save()
    if notify:
        for title, body in alerts:
            notify(title, body, "nse-pbo-hit-" + title[:40])


def snapshot():
    now = datetime.now(IST)
    with _lock:
        if _state["day"] != now.date().isoformat():
            _state.update(day=now.date().isoformat(), snaps=_load(now.date().isoformat()))
        snaps = json.loads(json.dumps(_state["snaps"]))
    nxt = next((_hhmm(t) for t in SNAPS if t > now.hour * 60 + now.minute), None)
    return {"day": _state["day"], "snaps": list(reversed(snaps)), "next": nxt,
            "rules": {"band": [LO, HI], "trigger_x": TRIGGER_X, "t1": T1, "t2": T2, "stop": STOP}}


def start(get_chain, is_open, notify=None):
    def loop():
        while True:
            try:
                if is_open():
                    tick(get_chain, notify)
            except Exception:
                pass
            time.sleep(60)
    threading.Thread(target=loop, name="premium-breakout", daemon=True).start()
