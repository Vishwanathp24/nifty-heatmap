"""Channel News: market headlines from business news channels (CNBC-TV18, ET Now, NDTV Profit, Business Today), read
from the RSS feeds they publish. Only the headline, time, channel and link are kept: no article text and no pictures.
Broker tips (buy / sell calls, targets, stock picks) are left out. Items are kept KEEP days in channel_news.json."""
import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import requests

import policy
from store import DB_PATH

IST = ZoneInfo("Asia/Kolkata")
FILE = DB_PATH.parent / "channel_news.json"  # {id: {at, src, title, url}}
KEEP = 3
EVERY = 300
CNBC, ETN = "https://www.cnbctv18.com/commonfeeds/v1/cne/rss/%s.xml", "https://www.etnownews.com/feeds/gns-etn-%s.xml"
# (channel, its web address, feed, sections of the site to keep; None = the whole feed is about markets and business)
FEEDS = [("CNBC-TV18", "cnbctv18.com", CNBC % s, r"/(market|business|economy|companies|finance|energy|auto)/") for s in ("market", "stocks", "business", "companies", "economy")] \
    + [("ET Now", "etnownews.com", ETN % s, r"/(markets|companies|economy)/") for s in ("markets", "companies", "economy")] \
    + [("NDTV Profit", "ndtvprofit.com", "https://feeds.feedburner.com/ndtvprofit-latest", r"/(markets|business|economy|ipos|earnings|economy-finance)/"),
       ("Business Today", "businesstoday.in", "https://www.businesstoday.in/rssfeeds/?id=home", r"/(markets|share-market|industry|latest/(economy|corporate))/")]


def rx(p, flags=re.I):
    return re.compile(p, flags)


TIP = rx(r"\b(stocks?|shares?|funds?|time|what|which) to (buy|sell|accumulate)\b|\bto (buy|sell) (the )?[\w ]{0,20}(stocks?|shares)\b|\bbuy or sell\b|\b(buy|sell|hold|accumulate|overweight|underweight|outperform)['’\"]? (call|rating|tag)|\bshould you (buy|sell|hold|invest|subscribe)|\bbuy,? sell|"
         r"\b(top|best|better|safer) (picks?|bets?)\b|\bstock picks?\b|\b(stock|share|technical|trading|diwali|new year) (ideas?|recommendations?)\b|\bpicks\b(?! up)|target price|price target|\btargets?\b[^.]{0,20}(₹|\brs\b)|\bupside\b|"
         r"multibagger|\b(initiates?|maintains?|retains?|reiterates?) (coverage|['‘\"]?(buy|sell|add|hold))|^(buy|sell)\b|\bbrokerages? (bullish|bearish)|\b(subscribe|apply) or (not|avoid|skip)|horoscope")
RERATE = rx(r"\b(up|down)grad(e|es|ed|ing)\b")
AGENCY = rx(r"credit|crisil|icra\b|care (ratings|edge)|moody|fitch|s&p|sovereign|india ratings")
# first match wins
TOPICS = [
    ("IPO", rx(r"\bIPOs?\b|\bDRHP\b|grey market|\bGMP\b|\blisting (day|gain|price)")),
    ("Results & updates", rx(r"\bQ[1-4]\b|\bresults?\b|\bearnings\b|net profit|\bEBITDA\b|business update|(monthly|december|january|february|march|april|may|june|july|august|september|october|november) (auto )?(sales|volumes|dispatches)")),
    ("Gold, oil & rupee", rx(r"\bgold\b|\bsilver\b|\bcrude\b|\bbrent\b|oil prices?|\brupee\b|\bcopper\b|commodit|\bMCX\b|bond yields?")),
    ("Global", rx(r"wall street|nasdaq|dow jones|s&p 500|\b(?-i:Fed)\b|federal reserve|asian (markets|shares|stocks)|nikkei|hang seng|global markets|\b(?-i:US) (stocks|markets)|tariff")),
    ("Economy & policy", rx(r"\bGST\b|\bGDP\b|inflation|\bCPI\b|\bWPI\b|\bRBI\b|\bSEBI\b|repo rate|budget|\bPMI\b|fiscal|exports?\b|\btax\b|ministry|parliament|cabinet")),
    ("Market today", rx(r"sensex|nifty|stock market|market (today|live|wrap|cues|closing|opening)|\bFIIs?\b|\bDIIs?\b|top (gainers|losers)|\bF&O\b|mutual fund|\bBSE\b|\bNSE\b")),
]
# Names the channels use that differ from the NSE list
ALIAS = {"RELIANCE": ["Reliance Industries", "RIL"], "TCS": ["TCS"], "HDFCBANK": ["HDFC Bank"], "ICICIBANK": ["ICICI Bank"], "SBIN": ["SBI", "State Bank of India"], "INFY": ["Infosys"],
         "LT": ["L&T", "Larsen & Toubro"], "M&M": ["M&M", "Mahindra & Mahindra"], "MARUTI": ["Maruti", "Maruti Suzuki"], "BHARTIARTL": ["Airtel", "Bharti Airtel"], "HINDUNILVR": ["HUL", "Hindustan Unilever"],
         "KOTAKBANK": ["Kotak Bank", "Kotak Mahindra Bank"], "HCLTECH": ["HCL Tech", "HCLTech"], "SUNPHARMA": ["Sun Pharma"], "DRREDDY": ["Dr Reddy's", "Dr Reddy’s", "Dr. Reddy's"], "ETERNAL": ["Zomato", "Eternal"],
         "DMART": ["DMart", "Avenue Supermarts"], "INDIGO": ["IndiGo", "InterGlobe Aviation"], "PAYTM": ["Paytm"], "NYKAA": ["Nykaa"], "POLICYBZR": ["Policybazaar", "PB Fintech"], "HAL": ["HAL", "Hindustan Aeronautics"],
         "BEL": ["BEL", "Bharat Electronics"], "BHEL": ["BHEL"], "ONGC": ["ONGC"], "IOC": ["IOC", "Indian Oil"], "BPCL": ["BPCL"], "HINDPETRO": ["HPCL"], "GAIL": ["GAIL"], "NTPC": ["NTPC"], "TITAN": ["Titan"],
         "NESTLEIND": ["Nestle India", "Nestle"], "EICHERMOT": ["Eicher Motors", "Eicher", "Royal Enfield"], "ADANIENT": ["Adani Enterprises"], "ADANIPORTS": ["Adani Ports"], "JSWSTEEL": ["JSW Steel"], "HEROMOTOCO": ["Hero MotoCorp"],
         "TVSMOTOR": ["TVS Motor"], "BAJFINANCE": ["Bajaj Finance"], "BAJAJFINSV": ["Bajaj Finserv"], "BAJAJ-AUTO": ["Bajaj Auto"], "VEDL": ["Vedanta"], "HINDALCO": ["Hindalco"], "IDEA": ["Vodafone Idea"], "YESBANK": ["Yes Bank", "YES Bank"],
         "LICI": ["LIC"], "TRENT": ["Trent"], "ITC": ["ITC"], "WIPRO": ["Wipro"], "BSE": ["BSE shares", "BSE stock", "BSE Ltd"], "TATASTEEL": ["Tata Steel"], "TATAPOWER": ["Tata Power"], "DIXON": ["Dixon"], "CUPID": ["Cupid"],
         "NUVAMA": ["Nuvama Wealth"], "MCX": ["MCX shares", "MCX stock"], "CDSL": ["CDSL"], "RVNL": ["RVNL"], "IRFC": ["IRFC"], "IRCTC": ["IRCTC"], "BDL": ["Bharat Dynamics"], "SWIGGY": ["Swiggy"], "OLAELEC": ["Ola Electric"]}
ALIAS.update({"LTTS": ["L&T Tech", "L&T Technology Services"], "LTF": ["L&T Finance"], "HUDCO": ["HUDCO"], "SOUTHBANK": ["South Indian Bank"], "NATIONALUM": ["National Aluminium", "National Aluminium Company", "Nalco"], "SONACOMS": ["Sonacoms", "Sona BLW"]})
ALIAS["M&M"].append("Mahindra")
# longer names that contain one of the names above but are another company or person
NOT = ["SBI Securities", "SBI Funds", "SBI Mutual Fund", "SBI Research", "LIC Mutual Fund", "L&T Metro", "SML Mahindra", "Anand Mahindra", "Mahindra Lifespace", "Mahindra Lifespaces", "Mahindra Finance", "Mahindra Logistics",
       "Mahindra Holidays", "Mahindra University", "Kotak Mahindra AMC", "Kotak Mahindra Life", "Club Mahindra", "Reliance Power", "Reliance Infrastructure", "Reliance Infra", "Reliance Communications", "Reliance Capital", "Reliance Home Finance"]
ALIAS_ONLY = {"BSE", "MCX", "ITC", "LICI"}  # the plain name is also an exchange or a common word: use only the aliases
TAIL = {"ltd", "limited", "company", "corporation", "enterprise", "enterprises", "industries", "india", "(india)", "international", "laboratories", "technologies", "services", "holdings", "products"}
COMMON = {"indian", "bharat", "global", "national", "general", "hindustan", "central", "chambal", "sapphire", "premier",
          "adani", "godrej", "brigade", "choice", "endurance", "graphite", "supreme", "solar", "amber", "minda", "urban", "sterlite", "aether", "trident", "gillette", "gabriel"}  # not a company name on their own
ITEM = rx(r"<item[ >].*?</item>", re.S)

_lock = threading.Lock()
_items = {}
_status = {"checked_at": None, "errors": [], "loading": True}
_seen = {}  # feed -> headers that let the channel answer "nothing new"
_names = {"on": None, "rx": None, "sym": {}}


def _tag(block, name):
    m = re.search(rf"<{name}(?:\s[^>]*)?>(.*?)</{name}>", block, re.S)
    return policy.clean(re.sub(r"<!\[CDATA\[|\]\]>", "", m.group(1))) if m else ""


def _when(s):
    try:
        d = datetime.fromisoformat(s) if re.match(r"\d{4}-", s) else parsedate_to_datetime(s)
    except (TypeError, ValueError):
        return None
    return (d if d.tzinfo else d.replace(tzinfo=IST)).astimezone(IST)


def keep(title):
    return not TIP.search(title) and not (RERATE.search(title) and not AGENCY.search(title))


def parse(text, src, host, sections):
    out, now = {}, datetime.now(IST)
    for b in ITEM.findall(text):
        title, url, at = _tag(b, "title"), _tag(b, "link"), _when(_tag(b, "pubDate"))
        try:
            u = urlsplit(url)
        except ValueError:
            continue
        ok = u.scheme == "https" and (u.hostname or "").removeprefix("www.") == host
        if not (title and at and ok) or at > now + timedelta(minutes=10) or not re.search(sections, u.path) or "/videos/" in u.path or not keep(title):
            continue
        url = f"https://{u.hostname}{u.path}"  # without the tracking part
        out[url] = {"at": min(at, now).strftime("%Y-%m-%d %H:%M"), "src": src, "title": title[:220]}
    return out


def _fetch(feed):
    src, host, url, sections = feed
    r = requests.get(url, headers={**policy.UA, **_seen.get(url, {})}, timeout=15)
    if r.status_code == 304:
        return {}
    r.raise_for_status()
    r.encoding = "utf-8"
    got = parse(r.text, src, host, sections)
    try:
        import channel_calls  # Stock Calls: this computer only, does nothing on the server
        channel_calls.collect(r.text, src, host)
    except Exception as exc:  # must never stop the headlines
        print("channel calls:", type(exc).__name__, exc)
    if not ITEM.search(r.text):
        raise ValueError("no items")
    _seen[url] = {k: v for k, v in (("If-None-Match", r.headers.get("ETag")), ("If-Modified-Since", r.headers.get("Last-Modified"))) if v}
    return got


def refresh():
    bad, new = set(), {}

    def one(feed):
        try:
            return _fetch(feed)
        except Exception:  # one channel down must not hide the others
            bad.add(feed[0])
            return {}
    with ThreadPoolExecutor(4) as ex:
        for got in ex.map(one, FEEDS):
            new.update(got)
    cut = (datetime.now(IST) - timedelta(days=KEEP)).strftime("%Y-%m-%d %H:%M")
    with _lock:
        before = dict(_items)
        for k, v in new.items():
            _items[k] = {**v, "at": _items[k]["at"] if k in _items else v["at"]}  # an edited story keeps its first time
        for k in [k for k, v in _items.items() if v["at"] < cut]:
            del _items[k]
        if _items != before:
            tmp = FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(_items, ensure_ascii=False))
            tmp.replace(FILE)
    if len(bad) < len({f[0] for f in FEEDS}):
        _status["checked_at"] = datetime.now(IST).isoformat()
    _status.update(errors=sorted(bad), loading=False)


def _loop():
    while True:
        try:
            refresh()
        except Exception as exc:
            _status.update(errors=[type(exc).__name__], loading=False)
        time.sleep(EVERY)


_started = False


def start():
    global _started
    with _lock:
        if _started:
            return
        _started = True
        try:
            _items.update(json.loads(FILE.read_text()))
        except (OSError, ValueError):
            pass
    threading.Thread(target=_loop, daemon=True, name="channel-news").start()


def _matcher(caps):
    """One pattern with every Nifty 500 company name (and the short names above), longest first."""
    if _names["on"] != len(caps) or not _names["rx"]:
        sym = {}
        for s, (name, _cap) in caps.items():
            if s not in ALIAS_ONLY:
                words = name.split()
                sym.setdefault(name, s)
                while len(words) > 1 and words[-1].lower() in TAIL and (len(words) > 2 or len(words[0]) > 4 and words[0].lower() not in COMMON):
                    words = words[:-1]
                    if words[-1].lower() not in ("of", "&", "and"):  # "Bank of" India is also "Bank of" England
                        sym.setdefault(" ".join(words), s)
        for s, names in ALIAS.items():
            sym.update({n: s for n in names})
        sym.update({n: None for n in NOT})
        sym = {k.lower(): v for k, v in sym.items()}
        pat = "|".join(re.escape(n) for n in sorted(sym, key=len, reverse=True))
        _names.update(on=len(caps), sym=sym, rx=re.compile(rf"(?<![\w&])({pat})(?![\w&])", re.I))
    return _names


def stocks_in(title, caps):
    m, out = _matcher(caps), []
    for hit in m["rx"].findall(title):
        s = m["sym"][hit.lower()]
        if s and hit[0].isupper() and s not in out and not (s == "ITC" and "GST" in title):  # names start with a capital: "titan" the word is not Titan the company
            out.append(s)
    return out[:5]


def topic(title, url):
    return next((n for n, p in TOPICS if p.search(title)), "Economy & policy" if "/economy/" in url else "Companies & stocks")


STOP = set("a an the in on of to for and as at by is are was with from its it after over what why how here s says say today live updates shares share stock stocks india indian rs crore cr january december 2026 2027".split())


def _words(t):
    return {w.strip(".").removesuffix("s") for w in re.findall(r"[a-z0-9.]+", t.lower().replace(",", "")) if w not in STOP}


def snapshot(days=1):
    """Headlines of the last `days` x 24 hours, newest first. The same story on another channel within 12 hours is folded into the first one."""
    status = dict(_status)  # read before the items, so "loaded" is never sent with a list from before the load
    with _lock:
        raw = sorted(_items.items(), key=lambda kv: (kv[1]["at"], kv[0]))
    caps, pct = policy._state["caps"].get("s") or {}, policy._day_changes()
    cut = (datetime.now(IST) - timedelta(days=days)).strftime("%Y-%m-%d %H:%M")
    out = []
    for url, it in raw:
        if it["at"] < cut or not keep(it["title"]):
            continue
        w, at = _words(it["title"]), datetime.fromisoformat(it["at"])
        twin = None
        for o in reversed(out):
            if at - o["_at"] > timedelta(hours=12):
                break
            if o["src"] != it["src"] and len(w & o["_w"]) >= 4 and len(w & o["_w"]) / min(len(w), len(o["_w"])) >= 0.6:
                twin = o
                break
        if twin:
            if all(a["src"] != it["src"] for a in twin["also"]):
                twin["also"].append({"src": it["src"], "url": url})
            continue
        out.append({"at": it["at"], "src": it["src"], "title": it["title"], "url": url, "topic": topic(it["title"], url), "stocks": stocks_in(it["title"], caps) if caps else [], "also": [], "_w": w, "_at": at})
    used = {s for o in out for s in o["stocks"]}
    stocks = {s: {"name": caps[s][0] if s in caps else s, "cap": caps[s][1] if s in caps else None, "pct": pct.get(s)} for s in used}
    return {"items": [{k: v for k, v in o.items() if k[0] != "_"} for o in reversed(out)], "stocks": stocks, "channels": list(dict.fromkeys(f[0] for f in FEEDS)), **status}
