"""IPO reminders: while an IPO rated 🟢 Strong on checklist is open: one push as soon as it is Strong
(from day 1), then every 3 hours on the second-last and last bidding day (10:00 to 17:00 IST, trading days) to the phones that ticked "IPO" in 🔔 Alerts. Stops when bidding closes
or the rating drops. rating() mirrors ipoRating() in frontend/src/Ipo.jsx: change both together."""
import json
import threading
import time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from store import DB_PATH

IST = ZoneInfo("Asia/Kolkata")
FILE = DB_PATH.parent / "ipo_alerts.json"  # {"open_day": last day the market was seen open, "sent": {symbol: epoch}}
EVERY = 3 * 3600
START, END = "10:00", "17:00"
CHECK = 300


def second_last(close):
    """ISO date of the bidding day before the last one.
    shortcut: skips weekends only; with a holiday in between, reminders start on the last day."""
    d = date.fromisoformat(close) - timedelta(days=1)
    while d.weekday() > 4:
        d -= timedelta(days=1)
    return d.isoformat()


def rating(d, close, today):
    """(key, ups, downs) of an ipo_detail() result; close / today are ISO dates."""
    last_day = not close or close <= today
    ups = [c for c in d["checks"] if c["verdict"] == "up"]
    downs = [c for c in d["checks"] if c["verdict"] == "down"]
    demand = ("qib", "total")
    hard = [c for c in downs if last_day or c["key"] not in demand]
    n = (len(ups), len(downs))
    if not last_day and any(c["key"] in demand for c in downs) and len(hard) <= 1:
        return ("early", *n)
    qib, total = ((d.get("subscription") or {}).get("qib") or {}).get("times"), d.get("total_times")
    if len(hard) >= 3 or (last_day and (1 if qib is None else qib) < 1 and (1 if total is None else total) < 1):
        return ("weak", *n)
    if len(ups) >= 4 and len(hard) <= 1 and not any(c["key"] == "qib" for c in downs):
        return ("strong", *n)
    return ("mixed", *n)


def message(r, d, ups, downs, today):
    name = (r.get("company") or r["symbol"]).removesuffix(" Limited")
    close = datetime.strptime(r["close"], "%Y-%m-%d").strftime("%d %b")
    parts = [f"Strong on checklist ({ups} 👍 · {downs} 👎)",
             f"LAST DAY to apply: today, {close}" if r["close"] == today else f"Last day to apply: tomorrow, {close}" if (date.fromisoformat(r["close"]) - date.fromisoformat(today)).days == 1 else f"Apply by {close}"]
    if r.get("price_band"):
        parts.append(r["price_band"])
    if d.get("min_investment"):
        parts.append(f"1 lot ₹{d['min_investment']:,}")
    if d.get("total_times") is not None:
        parts.append(f"subscribed {d['total_times']}x")
    return f"🟢 IPO open: {name}", " · ".join(parts) + (
        ". Read the prospectus first; not advice." if r["close"] == today else ". Good time to review the company: business, financials, prospectus. Not advice.")


def tick(state, now, get_rows, get_detail, is_open, send):
    """One check; changes state and returns True if it changed."""
    today, hm = now.strftime("%Y-%m-%d"), now.strftime("%H:%M")
    if not START <= hm < END:
        return False
    changed = False
    if state.get("open_day") != today:  # weekends and holidays: no bidding, no reminder
        if not is_open():
            return False
        state["open_day"], changed = today, True
    sent = state.setdefault("sent", {})
    for r in get_rows():
        sym = r.get("symbol")
        if not sym or r.get("status") != "Open" or not r.get("open") or not r.get("close") or not r["open"] <= today <= r["close"]:
            continue
        if now.timestamp() - sent.get(sym, 0) < EVERY:
            continue
        if sym in sent and today < second_last(r["close"]):  # early days: one heads-up only
            continue
        try:
            d = get_detail(sym, "SME" if r.get("board") == "NSE SME" else "EQ")
            key, ups, downs = rating(d, r["close"], today)
        except Exception:  # this IPO's details are unavailable: try again at the next check
            continue
        if key == "strong":
            sent[sym], changed = now.timestamp(), True
            send(*message(r, d, ups, downs, today), "nse-ipo-" + sym)
    for sym in [s for s, t in sent.items() if now.timestamp() - t > 30 * 86400]:
        del sent[sym]
        changed = True
    return changed


def start(get_rows, get_detail, is_open, send):
    try:
        state = json.loads(FILE.read_text())
    except (OSError, ValueError):
        state = {}

    def loop():
        time.sleep(60)
        while True:
            try:
                if tick(state, datetime.now(IST), get_rows, get_detail, is_open, send):
                    FILE.write_text(json.dumps(state))
            except Exception:
                pass
            time.sleep(CHECK)
    threading.Thread(target=loop, name="ipo-alerts", daemon=True).start()
