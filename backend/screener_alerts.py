"""Phone alerts for the screeners: every 30 s in market hours, check which F&O stocks fully pass
5 Min Momentum, VWAP Pullback (with the high-volume filter) and Bullish / Bearish Intraday, and how the
Index ORB stands, and push only what is new since the last check. Each stock alerts once per screener per
day; what was already sent is kept on disk, so a restart doesn't repeat alerts. The rules mirror the
screeners on the page (Scans.jsx)."""
import json
import threading
import time
from datetime import datetime, timedelta, timezone

import push
from store import DB_PATH

IST = timezone(timedelta(hours=5, minutes=30))
FILE = DB_PATH.parent / "screener_alerts_sent.json"
EVERY = 30


def _n(v):
    return isinstance(v, (int, float))


def gt(a, b):
    return _n(a) and _n(b) and a > b


def lt(a, b):
    return _n(a) and _n(b) and a < b


def _intraday(r, bull):
    d, h = r.get("daily") or {}, r.get("hourly") or {}
    if bull:
        return all([gt(d.get("close"), d.get("sma20")), gt(d.get("close"), d.get("hi5")), gt(h.get("close"), h.get("sma20")),
                    gt(h.get("close"), h.get("hi5")), gt(d.get("rsi"), 60), gt(h.get("rsi"), 60)])
    return all([lt(d.get("close"), d.get("sma20")), lt(d.get("close"), d.get("lo5")), lt(h.get("close"), h.get("sma20")),
                lt(h.get("close"), h.get("lo5")), lt(d.get("rsi"), 40), lt(h.get("rsi"), 40)])


def _m5(r, bull):
    m = r.get("m5") or {}
    vol_ok = _n(m.get("vol")) and _n(m.get("vol_sma20")) and m["vol"] > m["vol_sma20"] * 1.5
    if bull:
        return vol_ok and gt(r.get("pct_prev"), 2) and gt(m.get("close"), m.get("vwap")) and gt(m.get("ema5"), m.get("ema9")) \
            and gt(m.get("ema9"), m.get("ema15")) and gt(m.get("rsi"), 55) and lt(m.get("rsi"), 75)
    return vol_ok and lt(r.get("pct_prev"), -2) and lt(m.get("close"), m.get("vwap")) and lt(m.get("ema5"), m.get("ema9")) \
        and lt(m.get("ema9"), m.get("ema15")) and lt(m.get("rsi"), 45) and gt(m.get("rsi"), 25)


def _pattern(m, bull):
    o, h, l, c, po, pc = (m.get(k) for k in ("o", "h", "l", "c", "po", "pc"))
    if not all(_n(x) for x in (o, h, l, c)):
        return False
    if bull:
        body = c - o
        return (body > 0 and o - l >= 2 * body and h - c <= body) or (_n(po) and _n(pc) and pc < po and o <= pc and c >= po)
    body = o - c
    return (body > 0 and h - o >= 2 * body and c - l <= body) or (_n(po) and _n(pc) and pc > po and o >= pc and c <= po)


def _vwap(r, bull):
    m = r.get("m3") or {}
    v, c = m.get("vwap"), m.get("c")
    if not (_n(v) and _n(c)):
        return False
    vol_ok = _n(m.get("vol")) and _n(m.get("vol_sma20")) and m["vol"] > m["vol_sma20"] * 1.5
    if bull:
        return vol_ok and gt(m.get("pc"), m.get("vwap1")) and gt(v, m.get("vwap3")) and _n(m.get("l")) and m["l"] <= v * 1.001 \
            and c > v and gt(c, m.get("o")) and c <= v * 1.003 and _pattern(m, True)
    return vol_ok and lt(m.get("pc"), m.get("vwap1")) and lt(v, m.get("vwap3")) and _n(m.get("h")) and m["h"] >= v * 0.999 \
        and c < v and lt(c, m.get("o")) and c >= v * 0.997 and _pattern(m, False)


CHECKS = [  # (screen, key, title, test)
    ("m5", "m5bull", "⚡ 5 Min Momentum ▲ Bullish", lambda r: _m5(r, True)),
    ("m5", "m5bear", "⚡ 5 Min Momentum ▼ Bearish", lambda r: _m5(r, False)),
    ("vwap", "vwbull", "↩️ VWAP Pullback ▲ Buy side", lambda r: _vwap(r, True)),
    ("vwap", "vwbear", "↩️ VWAP Pullback ▼ Sell side", lambda r: _vwap(r, False)),
    ("intraday", "bull", "🟢 Bullish Intraday", lambda r: _intraday(r, True)),
    ("intraday", "bear", "🔴 Bearish Intraday", lambda r: _intraday(r, False)),
]
ORB_STATES = {"extended": "breakout", "held": "pullback held", "failed": "failed"}
RNG = {5: "5 Min", 15: "15 Min", 30: "30 Min", 60: "1 Hour"}


def _load(today):
    try:
        d = json.loads(FILE.read_text())
        return set(d["sent"]) if d.get("day") == today else set()
    except (OSError, ValueError, KeyError):
        return set()


def _save(today, sent):
    try:
        FILE.write_text(json.dumps({"day": today, "sent": sorted(sent)}))
    except OSError:
        pass


def _group(out, sent, screen, key, title, syms, now, body=None):
    new = []
    for s in syms:
        if f"{key}:{s}" not in sent:
            sent.add(f"{key}:{s}")
            new.append(s)
    if new:
        out.append((screen, f"{title}: {', '.join(new[:6])}{' +' + str(len(new) - 6) if len(new) > 6 else ''}",
                    body or f"New at {now} IST. Check the chart before acting; not a buy/sell call.", f"nse-scr-{key}-{now}"))


def check_more(orb_scans, oic, volg, sent):
    """ORB Scanner (stock breakouts / breakdowns on each opening range, F&O, holding, volume above normal)
    and NSE (Change in OI stock contracts, Volume Gainers)."""
    now = datetime.now(IST).strftime("%H:%M")
    out = []
    for orm, scan in (orb_scans or {}).items():
        rows = [r for r in (scan or {}).get("rows") or [] if r.get("fo") and r.get("holding")
                and (r.get("vol_ratio_now") is None or r["vol_ratio_now"] > 1)]
        name = {5: "5 Min", 15: "15 Min", 30: "30 Min", 60: "1 Hour"}[orm]
        for sig, arrow in (("BREAKOUT", "▲ Breakout"), ("BREAKDOWN", "▼ Breakdown")):
            _group(out, sent, "orb", f"orb{orm}{sig}", f"⏱️ {name} ORB {arrow}", [r["symbol"] for r in rows if r.get("signal") == sig], now)
    names = {"Rise-in-OI-Rise": "Rise in OI and Rise in Price", "Slide-in-OI-Rise": "Slide in OI and Rise in Price",
             "Rise-in-OI-Slide": "Rise in OI and Slide in Price", "Slide-in-OI-Slide": "Slide in OI and Slide in Price"}
    for k, label in names.items():
        syms = sorted({c["symbol"] for c in ((oic or {}).get("contracts") or {}).get(k) or [] if c.get("inst") in ("OPTSTK", "FUTSTK")})
        _group(out, sent, "nse", f"oic{k}", f"🔄 Change in OI · {label}", syms, now)
    _group(out, sent, "nse", "volg", "🔊 Volume Gainers", [r["symbol"] for r in (volg or {}).get("rows") or []], now)
    return out


def check(rows, orb, sent):
    """New alerts as [(screen, title, body, tag)], adding them to sent."""
    now = datetime.now(IST).strftime("%H:%M")
    out = []
    fo = [r for r in rows or [] if r.get("fo")]
    for screen, key, title, test in CHECKS:
        new = []
        for r in fo:
            try:
                ok = test(r)
            except Exception:
                ok = False
            if ok and f"{key}:{r['symbol']}" not in sent:
                sent.add(f"{key}:{r['symbol']}")
                new.append(r["symbol"])
        if new:
            out.append((screen, f"{title}: {', '.join(new[:6])}{' +' + str(len(new) - 6) if len(new) > 6 else ''}",
                        f"New at {now} IST · all conditions met. Check the chart before acting; not a buy/sell call.", f"nse-scr-{key}-{now}"))
    for idx in (orb or {}).get("rows") or []:
        for g in idx.get("ranges") or []:
            st = g.get("state")
            if st not in ORB_STATES or not g.get("signal"):
                continue
            k = f"iorb:{idx['name']}:{g['orm']}:{g['signal']}:{st}"
            if k in sent:
                continue
            sent.add(k)
            arrow = "▲ Breakout" if g["signal"] == "BREAKOUT" else "▼ Breakdown"
            what = {"extended": f"{arrow} at {g.get('break_time')}", "held": f"{arrow} · pullback held at {g.get('held_time')}",
                    "failed": f"{arrow} failed at {g.get('failed_time') or now}"}[st]
            out.append(("iorb", f"📊 {idx['name']} · {RNG.get(g['orm'], g['orm'])} ORB", what, f"nse-iorb-{idx['name']}-{g['orm']}"))
    return out


def start(get_rows, get_orb, is_open, get_more=None):
    def loop():
        day, sent, primed = None, set(), False
        while True:
            try:
                today = datetime.now(IST).date().isoformat()
                if today != day:
                    day, sent = today, _load(today)
                    primed = bool(sent)
                if is_open():
                    alerts = check(get_rows(), get_orb(), sent)
                    if get_more:
                        try:
                            alerts += check_more(*get_more(), sent)
                        except Exception:
                            pass
                    if primed:  # the very first check of a day only records what is there (no burst on start-up)
                        for screen, title, body, tag in alerts:
                            push.send_all(title, body, tag=tag, screen=screen)
                    primed = True
                    _save(day, sent)
            except Exception:
                pass
            time.sleep(EVERY)
    threading.Thread(target=loop, name="screener-alerts", daemon=True).start()
