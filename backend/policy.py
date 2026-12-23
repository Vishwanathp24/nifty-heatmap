"""Policy News: official government and regulator announcements with the market sector they are about.
Sources (public pages): PIB "All Releases" (ministries and Cabinet, one page per day), RBI press releases and
notifications (RSS), SEBI press releases and circulars. Only headlines and links are kept. A headline is shown
when a rule in policy_rules.py matches it; the rest (tributes, visits, auctions, routine orders) is left out.
Items are kept KEEP days in policy.json, so the list survives a restart and grows past what the feeds hold."""
import html
import json
import re
import threading
import time
from datetime import date, datetime, timedelta
from email.utils import parsedate_to_datetime
from zoneinfo import ZoneInfo

import requests

import policy_rules
from store import DB_PATH

IST = ZoneInfo("Asia/Kolkata")
FILE = DB_PATH.parent / "policy.json"  # {"days": [PIB days already complete], "items": {id: raw item}}
KEEP = 90
BACKFILL = 30
EVERY = 900
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36"}
PIB = "https://www.pib.gov.in/allRel.aspx?reg=3&lang=1"
RBI = {"RBI press release": "https://www.rbi.org.in/pressreleases_rss.xml", "RBI notification": "https://www.rbi.org.in/notifications_rss.xml"}
SEBI = {"SEBI press release": "https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=6&ssid=23&smid=0",
        "SEBI circular": "https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=1&ssid=7&smid=0"}

_lock = threading.Lock()
_state = {"days": [], "items": {}}
_status = {"checked_at": None, "errors": {}, "loading": True}


def clean(s):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html.unescape(s))).strip()


def _get(s, url, data=None):
    r = s.post(url, data=data, timeout=25) if data else s.get(url, timeout=25)
    r.raise_for_status()
    r.encoding = "utf-8"
    return r.text


def parse_pib(page, day):
    """Items of one PIB day: releases are grouped under a ministry heading."""
    out, ministry = [], ""
    for head, prid, title in re.findall(r"(?s)<h3[^>]*>(.*?)</h3>|href='/PressReleaseDetail\.aspx\?PRID=(\d+)'[^>]*>(.*?)</a>", page):
        if head:
            ministry = clean(head)
        elif clean(title):
            out.append({"id": "pib" + prid, "date": day, "src": "PIB", "agency": ministry or "Government of India", "title": clean(title),
                        "url": f"https://www.pib.gov.in/PressReleasePage.aspx?PRID={prid}"})
    return out


def _form(page):
    f = {n: html.unescape(v) for n, v in re.findall(r'<input type="hidden" name="([^"]+)"[^>]*?value="([^"]*)"', page)}
    for n, body in re.findall(r'(?s)<select name="([^"]+)".*?>(.*?)</select>', page):
        m = re.search(r'<option selected="selected" value="([^"]*)"', body) or re.search(r'<option value="([^"]*)"', body)
        f[n] = m[1] if m else ""
    return f


def fetch_pib(done, today):
    """Today and yesterday every time; older days once. Yields (day, items, complete)."""
    s = requests.Session()
    s.headers.update(UA)
    form = _form(_get(s, PIB))
    for back in range(BACKFILL + 1):
        d = today - timedelta(days=back)
        if d.isoformat() in done:
            continue
        p = "ctl00$ContentPlaceHolder1$ddl"
        want = {p + "day": str(d.day), p + "Month": str(d.month), p + "Year": str(d.year)}
        page = _get(s, PIB, {**form, **want, "__EVENTTARGET": p + "day"})
        got = _form(page)
        if any(got.get(k) != v for k, v in want.items()):
            raise ValueError("PIB returned another day")
        yield d.isoformat(), parse_pib(page, d.isoformat()), back > 1
        time.sleep(0.4)


def fetch_rbi(label, url):
    t = _get(requests.Session(), url)
    out = []
    for x in re.findall(r"(?s)<item>(.*?)</item>", t):
        g = lambda k: (re.search(rf"(?s)<{k}>\s*(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?\s*</{k}>", x) or ["", ""])[1]
        link = html.unescape(g("link")).strip().replace("http://", "https://")
        try:
            day = parsedate_to_datetime(g("pubDate").strip()).date().isoformat()
        except (TypeError, ValueError):
            continue
        if link.startswith("https://") and "rbi.org.in" in link:
            out.append({"id": "rbi" + link.split("?")[-1], "date": day, "src": "RBI", "agency": label, "title": clean(g("title")), "url": link})
    return out


def fetch_sebi(label, url):
    s = requests.Session()
    s.headers.update(UA)
    out = []
    for row in re.findall(r"(?s)<tr[^>]*>(.*?)</tr>", _get(s, url)):
        d = re.search(r"<td>\s*([A-Z][a-z]{2} \d{2}, \d{4})\s*</td>", row)
        a = re.search(r'(?s)<a href="(https://www\.sebi\.gov\.in/[^"]+)"[^>]*>(.*?)</a>', row)
        if d and a:
            out.append({"id": "sebi" + a[1].rsplit("_", 1)[-1], "date": datetime.strptime(d[1], "%b %d, %Y").date().isoformat(),
                        "src": "SEBI", "agency": label, "title": clean(a[2]), "url": a[1]})
    return out


def _save():
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(_state, ensure_ascii=False))
    tmp.replace(FILE)


def _add(items):
    """Keep only items a rule matches. A headline repeated by the same source on the same day is kept once."""
    with _lock:
        seen = {(v["src"], v["date"], v["title"].lower()) for v in _state["items"].values()}
        for it in items:
            k = (it["src"], it["date"], it["title"].lower())
            if it["id"] in _state["items"]:
                _state["items"][it["id"]] = it
            elif k not in seen and policy_rules.classify(it):
                seen.add(k)
                _state["items"][it["id"]] = it


def refresh():
    today = datetime.now(IST).date()
    errors = {}

    def pib():
        for day, items, complete in fetch_pib(set(_state["days"]), today):
            _add(items)
            if complete:
                _state["days"].append(day)

    jobs = [("PIB", pib)] + [("RBI", lambda l=l, u=u: _add(fetch_rbi(l, u))) for l, u in RBI.items()] \
        + [("SEBI", lambda l=l, u=u: _add(fetch_sebi(l, u))) for l, u in SEBI.items()]
    for name, fn in jobs:
        try:
            fn()
        except Exception as exc:  # one source down: the others still update
            errors[name] = type(exc).__name__
    cut = (today - timedelta(days=KEEP)).isoformat()
    with _lock:
        _state["items"] = {k: v for k, v in _state["items"].items() if v["date"] >= cut}
        _state["days"] = [d for d in _state["days"] if d >= cut]
        _save()
    _status.update(checked_at=datetime.now(IST).isoformat(), errors=errors, loading=False)


def _loop():
    while True:
        try:
            refresh()
        except Exception as exc:
            _status.update(errors={"all": type(exc).__name__}, loading=False)
        time.sleep(EVERY)


def start():
    try:
        saved = json.loads(FILE.read_text())
        _state["days"], _state["items"] = saved["days"], saved["items"]
    except (OSError, ValueError, KeyError):
        pass
    threading.Thread(target=_loop, daemon=True, name="policy").start()


def snapshot():
    """Items newest first with sector, tag, amount and related stocks (rules are applied here, so a rule change
    also corrects saved items)."""
    with _lock:
        raw = list(_state["items"].values())
    out = []
    for it in raw:
        c = policy_rules.classify(it)
        if c:
            out.append({**it, **c})
    num = lambda i: int(re.sub(r"\D", "", i["id"]) or 0)
    out.sort(key=lambda i: (i["date"], num(i)), reverse=True)
    return {"items": out, "from": min((i["date"] for i in out), default=None), **_status}
