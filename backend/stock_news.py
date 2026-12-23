"""Stock News: price-relevant company filings from NSE's corporate announcements page, usually within a minute.
The filing time, NSE's subject and NSE's own summary are kept, with the link to the filed document. The rules in
stock_news_rules.py drop routine filings. Items are kept KEEP days in stock_news.json."""
import json
import re
import threading
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import requests

import policy
import stock_news_rules as rules
from store import DB_PATH

IST = ZoneInfo("Asia/Kolkata")
FILE = DB_PATH.parent / "stock_news.json"  # {"done": [days already complete], "items": {id: raw item}, "last": newest filing}
KEEP = 7
FAST, SLOW = 45, 300  # seconds between checks: weekdays 7 AM to midnight, and other times
URL = "https://www.nseindia.com/api/corporate-announcements?index=equities"
HEAD = {"User-Agent": policy.UA["User-Agent"], "Referer": "https://www.nseindia.com/companies-listing/corporate-filings-announcements"}
DOC = re.compile(r"https://nsearchives\.nseindia\.(com|in)/")

_lock = threading.Lock()
_state = {"done": [], "items": {}, "last": ""}
_status = {"checked_at": None, "error": None, "loading": True}


def _fetch(day=None):
    q = f"&from_date={day:%d-%m-%Y}&to_date={day:%d-%m-%Y}" if day else ""
    r = requests.get(URL + q, headers=HEAD, timeout=20)
    r.raise_for_status()
    d = r.json()
    return d if isinstance(d, list) else d.get("data") or []


def parse(row):
    text = policy.clean(row.get("voiceSummary") or row.get("attchmntText") or "")
    doc = row.get("attchmntFile") or ""
    return {"id": str(row["seq_id"]), "at": row["sort_date"][:16], "symbol": row["symbol"], "company": re.sub(r"\s+(Ltd\.?|Limited)$", "", (row.get("sm_name") or row["symbol"]).strip()),
            "subject": (row.get("desc") or "").strip(), "text": text, "url": doc if DOC.match(doc) else None}


def _add(rows):
    with _lock:
        for row in rows:
            try:
                it = parse(row)
            except (KeyError, TypeError):
                continue
            _state["last"] = max(_state["last"], it["at"])
            if rules.classify(it["subject"], it["text"]):
                _state["items"][it["id"]] = it


def refresh():
    today = datetime.now(IST).date()
    before = _state["last"]
    rows = _fetch()
    oldest = min((r["sort_date"][:16] for r in rows), default="")
    # the page lists only the newest filings: read whole days when it does not reach back to the last check
    if not before or oldest > before:
        first = datetime.fromisoformat(before).date() if before else today - timedelta(days=KEEP - 1)
        d = max(first, today - timedelta(days=KEEP - 1))
        while d <= today:
            _add(_fetch(d))
            d += timedelta(days=1)
            time.sleep(0.5)
    _add(rows)
    cut = (today - timedelta(days=KEEP - 1)).isoformat()
    with _lock:
        _state["items"] = {k: v for k, v in _state["items"].items() if v["at"] >= cut}
        if _state["last"] != before:
            tmp = FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(_state, ensure_ascii=False))
            tmp.replace(FILE)
    _status.update(checked_at=datetime.now(IST).isoformat(), error=None, loading=False)


def _loop():
    fails = 0
    while True:
        try:
            refresh()
            fails = 0
        except Exception as exc:  # keep showing what we have; back off up to 10 minutes
            fails += 1
            _status.update(error=type(exc).__name__, loading=False)
        now = datetime.now(IST)
        wait = FAST if now.weekday() < 5 and now.hour >= 7 else SLOW
        time.sleep(min(wait * 2 ** min(fails, 4), 600) if fails else wait)


_started = False


def start():
    global _started
    with _lock:
        if _started:
            return
        _started = True
    try:
        _state.update(json.loads(FILE.read_text()))
    except (OSError, ValueError):
        pass
    threading.Thread(target=_loop, daemon=True, name="stock-news").start()


def snapshot(days=1):
    """Filings of the last `days` x 24 hours, newest first. A repeat of the same news by the same company on the same day is folded into the first one."""
    with _lock:
        raw = sorted(_state["items"].values(), key=lambda i: (i["at"], i["id"]))
    caps, pct = policy._state["caps"].get("s") or {}, policy._day_changes()
    out, first = [], {}
    cut = (datetime.now(IST) - timedelta(days=days)).strftime("%Y-%m-%d %H:%M")
    for it in raw:
        c = rules.classify(it["subject"], it["text"])
        if not c:
            continue
        kin = first.setdefault((it["symbol"], it["at"][:10]), [])
        twin = next((o for o in kin if (o["kind"] == c[0] == "Exchange query") or rules.same(o["text"], it["text"])), None)
        if twin:
            continue
        o = {**it, "kind": c[0], "tone": c[1], "points": rules.points(it["text"])}
        kin.append(o)
        if it["at"] >= cut:
            out.append(o)
    stocks = {s: {"cap": (caps.get(s) or [None, None])[1], "pct": pct.get(s)} for s in {i["symbol"] for i in out}}
    items = [{k: v for k, v in o.items() if k != "text"} for o in reversed(out)]
    return {"items": items, "stocks": stocks, **_status}
