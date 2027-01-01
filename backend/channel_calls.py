"""Stock Calls: broker calls printed by the news channels (rating, buy price, target, stop-loss), read by fixed word rules.
THIS COMPUTER ONLY. The public site says it gives no targets or stop-losses and is not SEBI-registered, so nothing is
collected on the server (ON) and the API answers local requests only. Only numbers in the story are kept: a missing one
stays empty, never worked out. Kept KEEP days in channel_calls.json."""
import html
import json
import re
import sys
import threading
import time
from datetime import datetime, timedelta

import channel_news as news
import policy
import sources

ON = sys.platform == "darwin"
FILE = news.DB_PATH.parent / "channel_calls.json"  # {key: call}
KEEP = 7
rx = news.rx
NUM = r"(?:₹|\bRs\.?|\bINR)\s*(\d[\d,]*(?:\.\d+)?)(?![\d,]*\.?\d*\s*(?:lakh|crore|billion|million|trillion|per 10))"
RANGE = NUM + r"(?:\s*(?:-|–|to|and)\s*(?:₹|Rs\.?)?\s*(\d[\d,]*(?:\.\d+)?)(?!\s*(?:per ?cent|%|lakh|crore)))?"
TARGET = rx(r"(?:target price|price target|target of|price range|targets? (?:a price )?range|upside potential ranging|(?<!loss )\btargets?\b|\bTP\b)[^.₹]{0,60}?" + RANGE + r"|" + RANGE + r"\s*(?:target price|price target)")
STOP = rx(r"(?:stop[- ]?loss|\bSL\b)[^.₹]{0,50}?" + RANGE)
ENTRY = rx(r"\b(?:buy|sell|accumulate|enter|entry)\b(?: (?:the stock|it|shares|(?-i:[A-Z])[\w&.' -]{1,40}?))?\s*(?:price|range|zone|level)?\s*(?:(?:at|around|near|between|above|below|in the range of|:)\s*)+" + RANGE)
CMP = rx(r"(?:closing price|current market price|\bCMP\b|opening (?:level|price)|current price|closed at|last close)[^.₹]{0,20}?" + NUM)
RATE = [("Buy", rx(r"['\"‘“]?\b(buy|outperform|overweight|accumulate|add)\b['\"’”]?[ -]*(rating|recommendation|call|on\b)|to ['\"‘“]?(buy|add|outperform|overweight)\b")),
        ("Sell", rx(r"['\"‘“]?\b(sell|reduce|underperform|underweight)\b['\"’”]?[ -]*(rating|recommendation|call)|to ['\"‘“]?(sell|reduce|underperform|underweight)\b")),
        ("Hold", rx(r"['\"‘“]?\b(neutral|hold|equal-?weight|market-?perform)\b['\"’”]?[ -]*(rating|recommendation|call)|to ['\"‘“]?(neutral|hold|equal-?weight)\b"))]
DOWN = rx(r"from ['\"‘“]?[\w-]+['\"’”]? to ['\"‘“]?")
BROKERS = ["PL Capital", "Prabhudas Lilladher", "Motilal Oswal", "Kotak Institutional Equities", "Kotak Securities", "Emkay Global", "Emkay", "Nomura", "JPMorgan", "JP Morgan", "Morgan Stanley", "Goldman Sachs", "CLSA", "Jefferies",
           "Macquarie", "Citi", "UBS", "HSBC", "BofA", "Bernstein", "Investec", "Nuvama", "ICICI Securities", "ICICI Direct", "HDFC Securities", "Axis Securities", "SBI Securities", "Elara Capital", "Systematix", "Equirus", "JM Financial",
           "Antique", "Anand Rathi", "Ventura", "Choice Broking", "Choice Equity", "Religare Broking", "Swastika Investmart", "Angel One", "Geojit", "Sharekhan", "Mirae Asset", "Centrum", "DAM Capital", "Ambit", "IIFL", "LKP Securities",
           "Bonanza", "Yes Securities", "Nirmal Bang", "Incred", "B&K Securities", "Dolat Capital", "Phillip Capital", "PhillipCapital", "Monarch Networth", "Arihant Capital", "Asit C Mehta", "StoxBox", "Master Capital", "Lemonn", "INVasset"]
BROKER = re.compile("|".join(rf"\b{re.escape(b)}\b" for b in sorted(BROKERS, key=len, reverse=True)))
# the company after "rating on ...": for companies outside the Nifty 500
DO = re.compile(r"(?:^|[:.,–-]\s*)(Buy|Sell|BUY|SELL)\b(?! (?:rating|call|recommendation|or\b))")  # "Buy Tata Steel at Rs 182"
NAMED = re.compile(r"(?:(?:rating|recommendation|coverage|'?Buy'?|'?Sell'?) (?:on|for) (?:the )?|(?:down|up)graded )((?:[A-Z][\w&.'-]*\s?){1,5}?)\s*(?:,|\.|with\b|and\b|stating|at\b|from\b|to\b|however|$)")
# "6. Zensar Technologies gives TP ...", "Genus Power Infra Share Price Target: ..."
HEAD = re.compile(r"^(?:\d+[.)]\s*((?:[A-Z][\w&.'-]*\s?){1,5})|((?:[A-Z][\w&.'-]*\s?){1,5}?) (?:Share|Stock) Price)")
ALL = rx(r"['\"‘“]?\b(buy|sell)\b['\"’”]? (rating|call)s? (to|on) (these|all|the following)")
POLL = rx(r"\d+ (out )?of (the )?\d+|\banalysts\b[^.]{0,40}\b(coverage|covering)|consensus")

_lock = threading.Lock()
_calls = {}
_loaded = False


def _n(s):
    return float(s.replace(",", ""))


def _range(m):
    g = [x for x in m.groups() if x] if m else []
    out = [_n(x) for x in g[:2]]
    return out if len(out) < 2 or out[1] >= out[0] * 0.5 and out[1] <= out[0] * 3 else out[:1]


def _paras(block):
    body = re.search(r"<content:encoded>(.*?)</content:encoded>", block, re.S) or re.search(r"<description>(.*?)</description>", block, re.S)
    if not body:
        return []
    t = html.unescape(re.sub(r"<!\[CDATA\[|\]\]>", "", body.group(1)))
    return [p for p in (policy.clean(x) for x in re.sub(r"</(p|li|h\d|tr|div)>|<br ?/?>", "\n", t, flags=re.I).split("\n")) if p]


def _rating(t):
    hit = [(m.start(), n) for n, p in RATE for m in [p.search(DOWN.sub("to ", t))] if m]
    return min(hit)[1] if hit else None


def read(title, paras, caps):
    """Calls in one story. A call needs a company, and a target or stop-loss in the same paragraph."""
    out, head, head_name, story_broker, every = [], [], None, None, None
    in_title = [] if re.search(r"\band [A-Z]|, [A-Z]", title) else news.stocks_in(title, caps)  # only when the headline is about one company
    for p in paras:
        names = [b.group(0) for b in BROKER.finditer(p)]
        story_broker = story_broker or (names[0] if names else None)
        every = every or (ALL.search(p) and ALL.search(p).group(1).capitalize())  # "a 'Buy' rating to these stocks"
        if len(p) < 110 and not STOP.search(p) and not (TARGET.search(p) and _rating(p)):  # a heading names the company for the paragraph below
            h = HEAD.search(p)
            if h or news.stocks_in(p, caps):  # a new company: never carry the last one on
                head, head_name = news.stocks_in(p, caps), (h.group(1) or h.group(2)).strip().removesuffix(" TP") if h else None
            continue
        if POLL.search(p):
            continue
        # one paragraph can hold calls of two brokers: start a new part at each sentence that names another broker
        parts, cur = [], ""
        for s in re.split(r"(?<=[a-z0-9\"'’”)])\.\s+(?=[A-Z\"'“‘])", p):
            if cur and BROKER.search(s) and TARGET.search(s) and TARGET.search(cur):
                parts.append(cur)
                cur = ""
            cur += s + ". "
        parts.append(cur)
        whole = news.stocks_in(p, caps)
        for part in parts:
            tg, sl = TARGET.search(part), STOP.search(part)
            if not tg and not sl:
                continue
            m = tg or sl
            before = news.stocks_in(part[:m.end()], caps)
            named = NAMED.search(part)
            own = news.stocks_in(named.group(1), caps) if named else []
            if own:
                sym, name = own[0], None
            elif named and len(named.group(1).strip()) > 3 and not BROKER.search(named.group(1)):
                sym, name = None, named.group(1).strip()
            else:  # one company only, else it is not clear whose number it is
                pick = before if len(before) == 1 else whole if len(whole) == 1 else head if not whole and len(head) == 1 else in_title if not whole and not head_name else []
                if len(pick) == 1:
                    sym, name = pick[0], None
                elif head_name and not head and not whole:
                    sym, name = None, head_name
                else:
                    continue
            by = BROKER.search(part)
            target, stop = _range(tg), _range(sl)
            call = _rating(part) or (DO.search(part).group(1).capitalize() if DO.search(part) else every or None)
            if not call and not (stop and target) and not by:
                continue
            if target and stop and call != "Sell" and min(stop) >= max(target):
                continue
            entry, cmp_ = _range(ENTRY.search(part)), CMP.search(part)
            out.append({"symbol": sym, "name": name or (caps[sym][0] if sym in caps else sym), "call": call, "entry": entry, "target": target, "stop": stop,
                        "price": _n(cmp_.group(1)) if cmp_ else None, "by": by.group(0) if by else story_broker})
    return out


def _load():
    global _loaded
    if not _loaded:
        _loaded = True
        try:
            _calls.update(json.loads(FILE.read_text()))
        except (OSError, ValueError):
            pass


def collect(text, src, host):
    """Called with every feed the Channel News collector reads."""
    caps = policy._state["caps"].get("s") or {}
    if not ON or not caps:
        return
    new = {}
    for b in news.ITEM.findall(text):
        title, url, at = news._tag(b, "title"), news._tag(b, "link"), news._when(news._tag(b, "pubDate"))
        u = news.urlsplit(url)
        if not (title and at) or u.scheme != "https" or (u.hostname or "").removeprefix("www.") != host:
            continue
        for c in read(title, _paras(b), caps):
            key = f"{c['symbol'] or c['name']}|{c['by']}|{c['target']}|{c['stop']}"
            row = {**c, "at": at.strftime("%Y-%m-%d %H:%M"), "src": src, "title": title[:220], "url": f"https://{u.hostname}{u.path}"}
            if key not in new or row["at"] < new[key]["at"]:
                new[key] = row
    cut = (datetime.now(news.IST) - timedelta(days=KEEP)).strftime("%Y-%m-%d %H:%M")
    with _lock:
        _load()
        before = dict(_calls)
        for k, v in new.items():
            if k not in _calls or v["at"] < _calls[k]["at"]:
                _calls[k] = v
        for k in [k for k, v in _calls.items() if v["at"] < cut]:
            del _calls[k]
        if _calls != before:
            FILE.write_text(json.dumps(_calls, ensure_ascii=False))


_listed = {"day": None, "names": []}  # every company on NSE: [(words of the name, symbol, name)]
_quotes = {"at": 0, "ltp": {}}


def _words(name):
    w = re.findall(r"[a-z0-9&]+", re.sub(r"\b(limited|ltd|the)\b\.?", " ", name.lower().replace("'s", "")))
    return [x.removesuffix("s") if len(x) > 4 else x for x in w]


def _symbol(name):
    """NSE symbol of a company outside the Nifty 500, from NSE's list of all listed companies. None unless exactly one fits."""
    today = datetime.now(news.IST).date()
    if _listed["day"] != today:
        _listed["day"] = today  # one try a day
        try:
            r = policy.requests.get("https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv", headers=policy.UA, timeout=15)
            r.raise_for_status()
            _listed["names"] = [(_words(x["NAME OF COMPANY"]), x["SYMBOL"].strip(), re.sub(r"\s+(Ltd\.?|Limited)$", "", x["NAME OF COMPANY"].strip()))
                                for x in policy.csv.DictReader(policy.io.StringIO(r.content.decode("utf-8-sig")))]
        except Exception:  # keep yesterday's list
            pass
    w = _words(name)
    if not w or len("".join(w)) < 5:
        return None
    fit = [(s, n) for ws, s, n in _listed["names"] if len(ws) >= len(w) and ws[:len(w) - 1] == w[:-1] and ws[len(w) - 1].startswith(w[-1])]
    return fit[0] if len(fit) == 1 else None


def _prices(syms):
    """Last price of any NSE stock: one NSE call covers 750, Yahoo Finance the others. At most once a minute."""
    if time.time() - _quotes["at"] > 60:
        _quotes["at"] = time.time()
        try:
            _, rows = sources.constituents("NIFTY TOTAL MKT")
            got = {s: q["ltp"] for s, q in rows.items() if q.get("ltp")}
        except Exception:
            got = {}
        for s in [s for s in syms if s not in got][:15] if got else []:
            try:
                got[s] = sources.yahoo.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{policy.requests.utils.quote(s, safe='')}.NS?interval=1d&range=1d", timeout=8)["chart"]["result"][0]["meta"]["regularMarketPrice"]
            except Exception:
                pass
        _quotes["ltp"].update(got)
    return _quotes["ltp"]


def snapshot():
    with _lock:
        _load()
        rows = sorted(_calls.values(), key=lambda c: (c["at"], c["name"]), reverse=True)
        out = []
        for c in rows:
            hit = None if c["symbol"] else _symbol(c["name"])
            out.append({**c, "symbol": hit[0], "name": hit[1]} if hit else dict(c))
        ltp = _prices({c["symbol"] for c in out if c["symbol"]})
    return {"on": ON, "items": [{**c, "ltp": ltp.get(c["symbol"])} for c in out]}
