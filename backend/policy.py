"""Policy News: official government and regulator announcements with the market sector they are about.
Sources (public pages): PIB "All Releases" (ministries and Cabinet, one page per day), RBI press releases and
notifications (RSS), SEBI press releases and circulars. The headline, link, posting time and first lines are kept
(SEBI gives a date only, so the time this server first saw the item is kept instead). A headline is shown
when a rule in policy_rules.py matches it; the rest (tributes, visits, auctions, routine orders) is left out.
Items are kept KEEP days in policy.json, so the list survives a restart and grows past what the feeds hold."""
import html
import csv
import io
import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from email.utils import parsedate_to_datetime
from zoneinfo import ZoneInfo

import requests

import policy_rules
import sources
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
_state = {"days": [], "items": {}, "caps": {}}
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


def lead(paras, limit=300):
    """First full sentences of a release, up to about `limit` characters."""
    out = ""
    for p in paras:
        if len(p) < 60 or not re.search(r"[.!?]$", p):  # headings, datelines, signatures
            continue
        for sent in re.split(r"(?<=[a-z0-9)%”\"][.!?])(?<!\bDr\.)(?<!\bMr\.)(?<!\bMrs\.)(?<!\bSmt\.)(?<!\bRs\.)(?<!\bNo\.)(?<!\bSh\.)\s+(?=[A-Z“\"])", p):
            if out and len(out) + len(sent) > limit:
                return out
            out = f"{out} {sent}".strip()
        if len(out) > limit * 0.5:
            break
    return out if len(out) <= limit * 1.6 else out[:limit].rsplit(" ", 1)[0] + "…"


def pib_detail(it):
    """Posting time and first lines of one PIB release."""
    r = requests.get(it["url"] + "&reg=3&lang=1", headers=UA, timeout=20)
    r.raise_for_status()
    r.encoding = "utf-8"
    m = re.search(r"Posted On:\s*(\d{1,2} [A-Z]{3} \d{4} \d{1,2}:\d{2}\s*[AP]M)", r.text)
    if not m:
        raise ValueError("PIB release page has no posting time")
    at = datetime.strptime(re.sub(r"\s+(?=[AP]M)", "", m[1]), "%d %b %Y %I:%M%p")
    body = r.text.partition('id="pibReleaseBody"')[2]
    body = re.sub(r"(?is)<(table|script|style)\b.*?</\1>", " ", body)
    paras = [clean(x) for x in re.findall(r"(?is)<p\b[^>]*>(.*?)</p>", body)]
    return {"time": at.strftime("%H:%M"), "summary": lead(paras)}


def _fill_details():
    """Read each kept PIB release once. A page that fails is tried again at the next check."""
    with _lock:
        todo = [dict(i) for i in _state["items"].values() if i["src"] == "PIB" and "time" not in i and policy_rules.classify(i)]

    def one(it):
        try:
            d = pib_detail(it)
        except (requests.RequestException, ValueError):
            return
        with _lock:
            if it["id"] in _state["items"]:
                _state["items"][it["id"]].update(d)

    with ThreadPoolExecutor(4) as ex:
        list(ex.map(one, todo))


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
            at = parsedate_to_datetime(g("pubDate").strip())  # Indian time, no zone in the feed
        except (TypeError, ValueError):
            continue
        if link.startswith("https://") and "rbi.org.in" in link:
            out.append({"id": "rbi" + link.split("?")[-1], "date": at.date().isoformat(), "time": at.strftime("%H:%M"), "src": "RBI", "agency": label, "title": clean(g("title")), "url": link})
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


CAPS = {"L": "nifty100", "M": "niftymidcap150", "S": "niftysmallcap250"}  # NSE's own lists: large, mid, small cap
_quotes = {"at": 0.0, "pct": {}}


def _refresh_caps(today):
    """{symbol: [company, L / M / S]} from NSE's index lists, once a day (NSE reviews them twice a year)."""
    if _state["caps"].get("on") == today:
        return
    out = {}
    for cap, name in CAPS.items():
        r = requests.get(f"https://nsearchives.nseindia.com/content/indices/ind_{name}list.csv", headers=UA, timeout=20)
        r.raise_for_status()
        for row in csv.DictReader(io.StringIO(r.content.decode("utf-8-sig"))):
            out[row["Symbol"].strip()] = [re.sub(r"\s+(Ltd\.?|Limited)$", "", row["Company Name"].strip()), cap]
    if len(out) < 400:
        raise ValueError("NSE size lists look incomplete")
    with _lock:
        _state["caps"] = {"on": today, "s": out}


def _day_changes():
    """Today's % change of the Nifty 500 stocks (one NSE call, at most every 2 minutes)."""
    if time.time() - _quotes["at"] > 120:
        _quotes["at"] = time.time()
        try:
            _, rows = sources.constituents("NIFTY 500")
            _quotes["pct"] = {s: round((q["ltp"] / q["prev"] - 1) * 100, 2) for s, q in rows.items() if q.get("ltp") and q.get("prev")}
        except Exception:  # keep the last known changes
            pass
    return _quotes["pct"]


def _save():
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(_state, ensure_ascii=False))
    tmp.replace(FILE)


def _add(items):
    """Keep only items a rule matches. A headline repeated by the same source on the same day is kept once."""
    now = datetime.now(IST)
    with _lock:
        seen = {(v["src"], v["date"], v["title"].lower()) for v in _state["items"].values()}
        for it in items:
            k = (it["src"], it["date"], it["title"].lower())
            if it["id"] in _state["items"]:
                _state["items"][it["id"]].update(it)
            elif k not in seen and policy_rules.classify(it):
                seen.add(k)
                if it["date"] == now.date().isoformat():
                    it["seen"] = now.strftime("%H:%M")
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
    _fill_details()
    try:
        _refresh_caps(today.isoformat())
    except Exception as exc:  # yesterday's list stays in use
        errors["NSE size lists"] = type(exc).__name__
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
        _state["caps"] = saved.get("caps") or {}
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
    out.sort(key=lambda i: (i["date"], i.get("time") or i.get("seen") or "", num(i)), reverse=True)
    caps, pct = _state["caps"].get("s") or {}, _day_changes()
    used = {s for i in out for s in i["stocks"]}
    stocks = {s: {"name": caps[s][0], "cap": caps[s][1], "pct": pct.get(s)} for s in used if s in caps}
    return {"items": out, "stocks": stocks, "from": min((i["date"] for i in out), default=None), **_status}
