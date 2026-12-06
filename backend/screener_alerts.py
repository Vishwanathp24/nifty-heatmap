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


def _trend_tf(t, bull):
    if not t:
        return False
    c = t.get("close")
    side = (lambda v: gt(c, v)) if bull else (lambda v: lt(c, v))
    return all([side(t.get("vwap")), side(t.get("ema5")), side(t.get("ema9")), t.get("st_dir") == (1 if bull else -1),
                gt(t.get("rsi"), 60) if bull else lt(t.get("rsi"), 40), gt(t.get("adx"), 25),
                gt(t.get("dip"), t.get("dim")) if bull else gt(t.get("dim"), t.get("dip"))])


def _setup_score(r, bull, bias, nifty, vol_ratio):
    t = r.get("tf15") or {}
    c = t.get("close")
    rsi, adx = t.get("rsi"), t.get("adx")
    if bull:
        res = [bias == "BULLISH", gt(r.get("pct_prev"), nifty), gt(c, t.get("vwap")), gt(t.get("ema9"), t.get("ema21")), t.get("st_dir") == 1,
               _n(rsi) and 55 <= rsi <= 75, _n(adx) and adx >= 20 and gt(t.get("dip"), t.get("dim")), _n(vol_ratio) and vol_ratio >= 1.2]
    else:
        res = [bias == "BEARISH", lt(r.get("pct_prev"), nifty), lt(c, t.get("vwap")), lt(t.get("ema9"), t.get("ema21")), t.get("st_dir") == -1,
               _n(rsi) and 25 <= rsi <= 45, _n(adx) and adx >= 20 and gt(t.get("dim"), t.get("dip")), _n(vol_ratio) and vol_ratio >= 1.2]
    return sum(bool(x) for x in res)


def check_rest(rows, live, gl, sent):
    """Trending Stocks (all 14 conditions, 15 min + 1 hour, RSI 60 / ADX 25), Trade Setup (6 or more of 8 checks, the
    page's default), Volume > 5 Days and NSE Gainers / Losers (F&O Securities)."""
    now = datetime.now(IST).strftime("%H:%M")
    out = []
    live = live or {}
    L = {s["symbol"]: s for s in live.get("stocks") or []}
    bias = (live.get("bias") or {}).get("label")
    nifty = ((live.get("indices") or {}).get("nifty50") or {}).get("pct_prev")
    fo = []
    for r in rows or []:
        if not r.get("fo"):
            continue
        s = L.get(r["symbol"]) or {}
        fo.append({**r, "pct_prev": s.get("pct_prev", r.get("pct_prev")), "vol_ratio": s.get("vol_ratio")})
    for bull, word in ((True, "▲ Bullish"), (False, "▼ Bearish")):
        _group(out, sent, "trend", f"trend{int(bull)}", f"📈 Trending Stocks {word}",
               [r["symbol"] for r in fo if _trend_tf(r.get("tf15"), bull) and _trend_tf(r.get("tf60"), bull)], now)
        _group(out, sent, "setup", f"setup{int(bull)}", f"🎯 Trade Setup {'▲ Long' if bull else '▼ Short'}",
               [r["symbol"] for r in fo if r.get("tf15") and _setup_score(r, bull, bias, nifty, r["vol_ratio"]) >= 6], now)
    for up, word in ((True, "▲ Price up"), (False, "▼ Price down")):
        hits = []
        for r in fo:
            d = r.get("daily") or {}
            p5, v = d.get("vol_prev5") or [], d.get("vol")
            if len(p5) == 5 and _n(v) and all(v > x for x in p5) and (gt(r.get("pct_prev"), 0) if up else lt(r.get("pct_prev"), 0)):
                hits.append(r["symbol"])
        _group(out, sent, "vol5", f"vol5{int(up)}", f"📊 Volume > 5 Days {word}", hits, now)
    for side, word in (("gainers", "▲ Top gainers"), ("losers", "▼ Top losers")):
        _group(out, sent, "nse", f"gl{side}", f"🏆 NSE F&O {word}", [r["symbol"] for r in ((gl or {}).get(side) or {}).get("FOSec") or []], now)
    return out


def check_unused(rows, orb_scans, volscan, candles, sent):
    """Unused Screeners page: Common Stocks, BTST Stocks, EMA 9/21 + RSI (15 min), Volume Spike (F&O, 3x the 20-day
    average) and Candlestick patterns."""
    now = datetime.now(IST).strftime("%H:%M")
    out = []
    fo = [r for r in rows or [] if r.get("fo")]
    orb_ok = lambda r: r.get("fo") and r.get("holding") and (r.get("vol_ratio_now") is None or r["vol_ratio_now"] > 1)
    for bull, word in ((True, "▲ Bullish"), (False, "▼ Bearish")):
        sig = "BREAKOUT" if bull else "BREAKDOWN"
        orb_sets = [{r["symbol"] for r in ((orb_scans or {}).get(o) or {}).get("rows") or [] if r.get("signal") == sig and orb_ok(r)} for o in (15, 30, 60)]
        common = [r["symbol"] for r in fo if _trend_tf(r.get("tf15"), bull) and _trend_tf(r.get("tf60"), bull) and _intraday(r, bull)
                  and all(r["symbol"] in st for st in orb_sets)]
        _group(out, sent, "unused", f"common{int(bull)}", f"🤝 Common Stocks {word}", common, now)
        ema = []
        for r in fo:
            t = r.get("tf15") or {}
            if (gt(t.get("ema9"), t.get("ema21")) and gt(t.get("rsi"), 60)) if bull else (lt(t.get("ema9"), t.get("ema21")) and lt(t.get("rsi"), 40)):
                ema.append(r["symbol"])
        _group(out, sent, "unused", f"ema{int(bull)}", f"📐 EMA 9/21 + RSI {word}", ema, now)
        spikes = [r["symbol"] for r in (volscan or {}).get("rows") or [] if "fo" in (r.get("lists") or []) and gt(r.get("ratio"), 3)
                  and (gt(r.get("pct_prev"), 0) if bull else lt(r.get("pct_prev"), 0))]
        _group(out, sent, "unused", f"vspike{int(bull)}", f"🔊 Volume Spike {word}", spikes, now)
        side = "bull" if bull else "bear"
        pats = [f"{r['symbol']} ({next(p['name'] for p in r['patterns'] if p.get('side') == side)})" for r in (candles or {}).get("rows") or []
                if any(p.get("side") == side for p in r.get("patterns") or [])]
        _group(out, sent, "unused", f"candle{int(bull)}", f"🕯️ Candlestick {word}", pats, now)
    btst = []
    for r in fo:
        d = r.get("daily") or {}
        if _n(d.get("vol")) and _n(d.get("vol_sma5")) and d["vol"] > 3 * d["vol_sma5"] and gt(d.get("rsi"), 65) and gt(d.get("open"), d.get("prev_open")) \
                and gt(d.get("close"), d.get("prev_close")) and _n(d.get("high250")) and _n(d.get("close")) and d["close"] >= 0.85 * d["high250"]:
            btst.append(r["symbol"])
    _group(out, sent, "unused", "btst", "🌙 BTST Stocks", btst, now)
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
                            more = get_more()
                            alerts += check_more(*more[:3], sent)
                            alerts += check_rest(get_rows(), *more[3:], sent)
                            alerts += check_unused(get_rows(), more[0], *more[5:], sent)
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
