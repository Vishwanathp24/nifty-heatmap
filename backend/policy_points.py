"""Policy News: the few sentences of an official release that carry its facts (money, size, dates, what was decided).
The sentences are the release's own words, only shortened at a clause; nothing is rewritten, so nothing is invented."""
import html
import re

VERSION = 1  # raise it to have saved releases read again
MAX = 4
WHOLE = 300  # sentences up to this length are never cut
LONG = 210   # longer ones are cut near this length


def rx(p):
    return re.compile(p, re.I)


NUM = r"\d[\d,]*(?:\.\d+)?"
SCORE = [
    (4, rx(r"(₹|\bRs\.?|\bINR|US\$|\bUSD|\$)\s*\d|\b(crore|billion|million)\b")),
    (3, rx(r"come into (effect|force)|effective from|with effect from|\bdeadline\b|\bwithin \d+ (days|months|years)|\bwithin (three|six|two|four) (months|years)|\bby (march|april|december|the end of )?\s?20[2-4]\d|to be completed|will be (completed|implemented|operational)")),
    (3, rx(r"\b(has|have|had) (approved|decided|sanctioned|awarded|notified|mandated|signed|imposed|extended|raised|reduced|increased|allowed|permitted|removed)|\b(approved|sanctioned|imposed|notified|decided to|signed a contract|shall not|will be required|is required to|are required to|have to)\b")),
    (2, rx(NUM + r"\s*(%|per ?cent|GW|MW|GWh|MTPA|MMT|LMT|MT\b|million tonnes|lakh|km|kms|kilomet|acres|hectares|companies|projects|jobs|districts|states|villages|units|plants)")),
    (2, rx(r"\b(jobs|employment|capacity|investment|outlay|subsidy|duty|tariff|incentive|penalt|exempt|eligible|beneficiar)")),
    (1, rx(r"\b(aims?|objective|expected to|will (help|enable|provide|cover|reduce|create|boost))\b")),
    (-6, rx(r"\b(said|says|stated|remarked|expressed|congratulat|thank|lauded|praised|hailed|recalled|noted that|appreciat|underlined|emphasi[sz]ed|reiterated|informed|highlighted|added that)\b")),
    (-6, rx(r"graced|attended|chairpersonship|chairmanship|\bIAS\b|welcomed|^note:|\w = \w|pointed out|took part|\bpresence of\b|dignitar|delegat|inaugural session|vision of|visionary|able leadership|under the leadership|photo|follow .{0,20}handles|shall be called|shall modify|had issued the|key highlights|careful consideration|https?:|www\.|hereinafter|in exercise of|written reply|reply to a question|lok sabha|rajya sabha|as follows|as under|as below|annexure|following table|table below")),
]
SPLIT = re.compile(r"(?:(?<=[a-z0-9)%”\"’][.!?])|(?<=[A-Z]{3}\.))(?<!\bDr\.)(?<!\bMr\.)(?<!\bMrs\.)(?<!\bSmt\.)(?<!\bRs\.)(?<!\bNo\.)(?<!\bSh\.)(?<!\bvs\.)(?<!\bLtd\.)(?<!\bCo\.)(?<!\bApprox\.)(?<!\bapprox\.)\s+(?=[A-Z“\"₹])")
CLAUSE = re.compile(r";\s|,\s(?=(?:while|which|thereby|enabling|including|with|and|aimed|making|ensuring|strengthening|reflecting|as|where|wherein|besides|under|along)\b)|\s(?=(?:thereby|so as to)\b)")
FACT = re.compile(r"(?:₹|\bRs\.?|\bINR|US\$|\bUSD|\$)\s*" + NUM + r"(?:\s*(?:lakh|crore|billion|million|trillion)s?)*|" + NUM + r"\s*(?:%|per ?cent|crore|billion|million|GW|MW|LMT|MTPA|LMTPA|lakh|acres|km)\b", re.I)
WORD = re.compile(r"[a-z0-9]+")
STOP = set("the of and in to for a an is are was were with by on at as from that this its it has have been be will under".split())


def clean(s):
    s = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html.unescape(s)).replace("\u200b", ""))
    s = re.sub(r"\b(\d{1,2}) (st|nd|rd|th)\b", r"\1\2", s)
    return re.sub(r"\s+([,.;:)])", r"\1", s).strip()


def _words(s):
    return {w for w in WORD.findall(s.lower()) if w not in STOP}


def _same(a, b):
    a, b = _words(a), _words(b)
    return len(a & b) / max(1, min(len(a), len(b)))


def shorten(s):
    """Cut a long sentence at its last clause break that fits, and show that it was cut."""
    s = re.sub(r"^(?:[“\"](?=Provided)|\d{1,3}[A-Z]{1,2}\.\s*|\(?[ivx\d]{1,3}[.)]\s+|[•\-–*▪➢]\s*)+", "", s)
    s = re.sub(r"^(?:Further|Moreover|Similarly|In this direction|On this occasion|Additionally|Accordingly|In addition|Also|However|Therefore|Thus|Presently),?\s+(?=\w)", "", s)
    s = re.sub(r"\bHon[’'`]?ble\s+", "", s)
    s = s[:1].upper() + s[1:]
    s = re.sub(r"[;,]$", ".", s)
    s = s.rstrip("”\"") if s.count("“") < s.count("”") or s.count('"') % 2 else s
    if len(s) <= WHOLE:
        return s
    # never cut off a money amount or a size: keep up to the end of the clause that holds the last one
    keep = max([m.end() for m in FACT.finditer(s) if m.end() <= 330], default=0)
    if keep > 150:
        ends = [m.start() for m in CLAUSE.finditer(s) if keep <= m.start() <= 340] + ([len(s)] if len(s) <= 340 else [])
        if ends:
            return s if ends[0] == len(s) else s[:ends[0]].rstrip(" ,;:") + "…"
    cuts = [m.start() for m in CLAUSE.finditer(s) if 70 <= m.start() <= LONG and s[:m.start()].count("(") == s[:m.start()].count(")")]
    cut = cuts[-1] if cuts else s.rfind(" ", 0, LONG)
    return s[:cut].rstrip(" ,;:") + "…"


def points(paras, title):
    """Up to MAX short points, in the order of the release."""
    sents = []
    for p in paras:
        for s in SPLIT.split(p):
            s = s.strip()
            if 45 <= len(s) <= 650 and re.search(r"[.!?;”\"]$", s) and not re.search(r"\s\d\.$", s) and s.count("(") == s.count(")") and not re.search(r"[\u0900-\u0dff]", s):
                sents.append(s)
    scored = []
    for n, s in enumerate(sents[:60]):
        v = sum(w for w, p in SCORE if p.search(s)) + (3 if n == 0 else 2 if n < 3 else 1 if n < 7 else 0)
        v -= 2 if len(s) > 320 else 0
        v -= 2 if re.match(r"(It|This|These|They|Of the|He|She|That)\b", s) else 0  # leans on the sentence before it
        scored.append((v, -n, s))
    got = []
    for v, n, s in sorted(scored, reverse=True):
        if len(got) == MAX or v < (3 if len(got) >= 2 else 0):  # strong facts; weaker ones only to reach two points
            break
        t = shorten(s)
        if _same(t, title) > 0.8 or any(_same(t, x) > 0.55 for _, x in got):
            continue
        got.append((-n, t))
    if not got and sents:  # nothing stands out: its opening line
        got = [(0, shorten(max(scored)[2]))]
    return [t for _, t in sorted(got)]


def read(body, title, tables=False):
    """{points, words} from the HTML of a release body. `tables`: the text itself sits in a layout table (RBI)."""
    body = re.sub(r"(?is)<(script|style)\b.*?</\1>" if tables else r"(?is)<(table|script|style)\b.*?</\1>", " ", body)
    paras, seen = [], set()
    for x in re.findall(r"(?is)<(?:p|li)\b[^>]*>(.*?)</(?:p|li)>", body):
        for part in re.split(r"(?i)<br\s*/?>", x):
            t = clean(part)
            if re.match(r"\*{3,}|\(?Release ID|Follow |Read this release", t):  # the page's own footer
                return {"points": points(paras, title), "words": sum(len(p.split()) for p in paras)}
            if t and t not in seen:
                seen.add(t)
                paras.append(t)
    return {"points": points(paras, title), "words": sum(len(p.split()) for p in paras)}
