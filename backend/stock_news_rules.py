"""Stock News: which NSE filings can matter to a share price, what kind they are and how they read.
Fixed word rules on NSE's own subject line and summary; routine filings return None. No AI, no price view."""
import re

import policy_points


def rx(p):
    return re.compile(p, re.I)


# subject lines that are always routine
ROUTINE = rx(r"trading window|newspaper|shareholders meeting|analysts/|esop|allotment of securities|investor presentation|loss of share|duplicate share|company secretary|"
             r"registrar|address change|amendment|corrigendum|addendum|trading plan|certificate under|options to purchase|change in auditors|appointment|retirement|demise|"
             r"issue of securities|takeover regulations|conversion|clarification ?-? ?financial|reply to clarification|post buyback|guarantees")
# text that makes any filing routine
DULL = rx(r"\bESG\b|commercial papers?\b|trading window|newspaper|postal ballot|e-voting|voting results|scrutini[sz]er|stock option|ESOP|ESOS|registrar and (share )?transfer|"
          r"company secretar|secretarial auditor|internal auditor|statutory (central )?auditors? (for|has|have)|compliance officer|determine materiality|code of (practices|conduct)|"
          r"schedule of (analyst|meet)|analyst and institutional investor meet|investor meetings? (scheduled|on)|transcript|audio recording|annual general meeting|record date for (interest|redemption)|"
          r"payment of interest|interest payment|debenture trustee|non-convertible (debentures|securities)[^.]*allot|allot[^.]*non-convertible|regulation 7\(2\)|form c\b|designated person|"
          r"re-lodge|physical shares|listing (and trading )?approval|trading approval|wholly[- ]owned subsidiar(y|ies)[^.]*(rights issue|subscri)|duplicate|inter-se transfer|regulation (29|31|10)\b|\bpledge|incorporat(ed|ion) (of )?(a |an |the )?[^.]{0,60}subsidiar|extinguishment|committee of creditors[^.]*(meeting|scheduled)|meeting of the committee of creditors")
# (kind, NSE subject, words in the summary). First match wins; the subject is trusted before the words.
KINDS = [
    ("Exchange query", rx(r"spurt in volume|price movement|news verification|rumour"), None),
    ("Order / contract", rx(r"bagging|awarding of order"), rx(r"(received|secured|bagged|won|awarded)[^.]{0,80}\b(orders?|contracts?|letter of (award|intent|acceptance)|work order)\b(?![^.]{0,60}(tax|court|tribunal|commissioner|gst))|\bL1 bidder|lowest bidder|signed a contract")),
    ("Fraud / insolvency", rx(r"fraud|insolvency"), rx(r"\b(fraud|default(ed)? (on|in)|insolvency (petition|application)|arrest(ed)?|forensic audit)\b")),
    ("Dividend / bonus / buyback", rx(r"bonus|dividend|buy ?back|record date|split"), rx(r"\b(interim|final|special) dividend|bonus (share|issue|equity)|buy-?back|stock split|sub-?division of (equity )?shares")),
    ("Results", rx(r"integrated filing- ?financial|^financial result"), rx(r"(approved|announced|reported|declared)[^.]{0,120}financial results|net profit|revenue (from operations )?(rose|grew|increased|declined|fell)|\bEBITDA\b")),
    ("Credit rating", rx(r"credit rating"), rx(r"\b(upgraded|downgraded|reaffirmed|assigned)\b[^.]{0,120}\b(rating|stable|positive|negative)\b")),
    ("Tax / legal", rx(r"orders passed|litigation|penalt|delay/default"), rx(r"show cause notice|penalty|tax demand|gst (order|demand)|\b(high court|supreme court|tribunal|nclt|nclat|sebi)\b[^.]{0,100}(orders?\b|stay|quash|dismiss|direct(s|ed|ion)?\b)|demand (order|of rs)|search and seizure|income tax department")),
    ("Fund raising", rx(r"qualified institutional|rights issue|preferential|fund rais"), rx(r"rights issue|qualified institutions? placement|\bQIP\b|preferential (issue|allotment)|rais(e|ing) (of )?(up ?to |funds)|fund-?rais")),
    ("Deal / merger", rx(r"acquisition|amalgamation|merger|scheme of|sale or disposal|open offer|delisting|restructuring|disinvestment"), rx(r"\bacqui(re|red|res|sition)\b|\bmerger\b|amalgamation|\bdemerger\b|scheme of arrangement|divest|slump sale|open offer|delisting|joint venture|stake (sale|in)")),
    ("Plant / operations", rx(r"commencement|capacity addition|disruption|closure of|postponement|licen[sc]es|product launch|monthly business"), rx(r"commercial (production|operations?)|commission(ed|ing) (of )?(its|the|a|\d)|capacity (addition|expansion)|\bfire\b|shut ?down|(workers|labour|employees)[^.]{0,30}strike|lock-?out|suspend(ed|s)? operations|\bUSFDA\b|\bUS FDA\b|environmental clearance|regulatory approval|(monthly|november|october|december) (sales|business update|operational update)|launch(ed|es|ing)? (of )?(its |a |the )?new")),
    ("Agreement", rx(r"agreements?$|memorandum|tie up"), rx(r"memorandum of understanding|\bMoU\b|strategic (partnership|alliance|collaboration|manufacturing)|(definitive|supply|licen[sc]e|collaboration|concession) agreement|collaboration with|partner(ed|ship) with")),
    ("Management", rx(r"change in management|resignation|cessation|change in director"), rx(r"\b(CEO|CFO|chief executive|chief financial|managing director|chairman)\b[^.]{0,80}(resign|step|appoint|retire)|(resign|step|appoint)[^.]{0,80}\b(CEO|CFO|chief executive|chief financial|managing director|chairman)\b")),
]
TOP = rx(r"\b(CEO|CFO|COO|MD|chief (executive|financial|operating)|managing director|chairman|chairperson|whole[- ]?time director|(?<!non-)(?<!non- )(?<!non )executive director)\b")
GOOD = rx(r"quash|drops? (the )?proceedings|(no|zero|nil) (form 483 )?observations|no action indicated|(final|tentative) (us ?fda )?approval|us ?fda approval|\bstay(s|ed)?\b|set aside|in favou?r of the company|dropped (the|a|all)\b|\brelief\b|reduc(ed|ing) the (tax )?demand|nil observations|allowed the appeal|upgrad|revised upwards?|commenced|commercial (production|operation)|commission(ed|ing)|approval (from|by) (the )?(us ?fda|dcgi|cdsco)|received (the )?(environmental clearance|approval)")
BAD = rx(r"terminat|cancel|downgrad|revised downwards?|\bfire\b|disrupt|shut ?down|(workers|labour|employees)[^.]{0,30}strike|lock-?out|suspend|discontinu|postpone|warning letter|import alert|official action indicated|\bdefault|fraud|arrest")
AMOUNT = rx(r"(?:₹|\bRs\.?|\bINR|\brupees)\s*([\d,]+(?:\.\d+)?)\s*(lakhs?|crores?|cr\b|million|billion)?|([\d,]+(?:\.\d+)?)\s*(lakhs?|crores?|million|billion)\s*rupees")
SMALL_TAX = 5  # crore: smaller tax and penalty orders are filed every day
UNIT = {"l": 0.01, "c": 1.0, "m": 0.1, "b": 100.0}


def crore(text):
    """The largest rupee amount in the text, in crore, or None."""
    out = []
    for a, u, a2, u2 in AMOUNT.findall(text):
        a, u = a or a2, (u or u2).lower()
        try:
            v = float(a.replace(",", ""))
        except ValueError:
            continue
        out.append(v * UNIT[u[0]] if u else v / 1e7)
    return max(out) if out else None


def _tone(kind, t):
    if kind == "Order / contract":
        return "neg" if rx(r"terminat|cancel").search(t) else "pos"
    if kind == "Dividend / bonus / buyback":
        return "pos" if rx(r"(approv|declar|recommend|announc)").search(t) and not rx(r"scheduled|to consider|will consider|agenda|reject|paused|withdr[ae]w|deferred|in-principle").search(t) else "watch"
    if kind == "Fraud / insolvency":
        return "watch" if rx(r"resolution (plan|applicant)|withdraw|dismiss|settle").search(t) else "neg"
    if kind == "Tax / legal":
        return "pos" if GOOD.search(t) and not rx(r"dismiss").search(t) else "neg" if rx(r"penalt|demand|show cause|warning|impos|disallow|search").search(t) else "watch"
    if kind == "Credit rating":
        g, b = bool(rx(r"upgrad").search(t)), bool(rx(r"downgrad").search(t))
        return "watch" if g == b else "pos" if g else "neg"
    if kind == "Plant / operations":
        if rx(r"will commence").search(t):
            return "watch"
        g, b = bool(GOOD.search(t)), bool(BAD.search(t))
        return "watch" if g == b else "pos" if g else "neg"
    return "watch"


NO_TEXT = rx(r"has informed the exchange (about|regarding)|^announcement under|^update$")


def classify(subject, text):
    """(kind, tone) of a filing, or None when it is routine. Only the first two sentences decide: later ones often
    mention other matters."""
    if ROUTINE.search(subject):
        return None
    kind = next((k for k, s, _ in KINDS if s.search(subject)), None)
    head = " ".join(policy_points.SPLIT.split(text)[:2])
    if kind == "Exchange query":
        return kind, "watch"
    payout = rx(r"dividend|bonus|buy-?back|stock split|sub-?division").search(head)
    if DULL.search(head) and not (payout and not rx("extinguish").search(head)):
        return None
    if kind == "Dividend / bonus / buyback" and not payout:  # record date for something else
        return None
    legal = rx(r"commissioner|\bgst\b|\btax\b|tribunal|court|show cause|suspension order|licen[sc]e|regional director|registrar of|corporate affairs|creditors|\bnclt\b").search(head)
    kind = kind or next((k for k, _, w in KINDS if w and w.search(head) and not (k == "Order / contract" and legal)), None)
    if kind in ("Tax / legal", "Credit rating", "Agreement", "Deal / merger", "Plant / operations", "Fund raising", "Results") and len(text) < 170 and NO_TEXT.search(text):
        return None  # nothing to read: NSE has published no summary
    if kind == "Management" and not TOP.search(head):
        return None
    if kind == "Tax / legal":
        v = crore(text)
        if v is not None and v < SMALL_TAX:
            return None
    return (kind, _tone(kind, head)) if kind else None


def same(a, b):
    return policy_points._same(a, b) > 0.55


def points(text):
    """NSE's summary as up to 4 short points; none when the filing only says that it was filed."""
    if len(text) < 170 and NO_TEXT.search(text) and not re.search(r"\d", text):
        return []
    out = []
    for s in policy_points.SPLIT.split(text):
        s = policy_points.shorten(s.strip())
        if len(s) > 25 and not re.search(r"regulation \d+.{0,60}(listing|LODR)|details are (enclosed|attached)|website", s, re.I):
            out.append(s)
    return out[:4]
