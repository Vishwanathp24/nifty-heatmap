"""Sector Heatmap > ETF: every exchange traded fund on NSE, from NSE's ETF page (one request): what it follows, price,
today's / 30-day / 1-year change, traded value and the fund's own value per unit (NAV, published after each session)."""
import re

import sources


def rx(p):
    return re.compile(p, re.I)


# first match wins; tested on NSE's "underlying asset" text and the symbol
TYPES = [
    ("Liquid / cash", rx(r"liquid|1d rate|overnight|money market|\bcash|^LIQ")),
    ("Silver", rx(r"silver|^SILV")),
    ("Gold", rx(r"gold")),
    ("Bonds", rx(r"g-?sec|gilt|\bbond|\bsdl\b|government sec|\byr\b|10 ?year|5 ?year|t-?bill|\bdebt\b")),
    ("Overseas", rx(r"nasdaq|s&p ?500\b(?!.*bse)|nyse|hang ?seng|fang|japan|china|taiwan|\bus\b|^MON100|^MAFANG|^HNGSNG|^MASPTOP|^MAHKTECH|global|world")),
    ("Sector / theme", rx(r"\bbank|\bit\b|pharma|health|auto|metal|energy|fmcg|consum|infra|psu|psb|cpse|bharat ?22|realty|defen[cs]e|manufactur|financ|insurance|capital market|digital|internet|tech|oil|\bpse\b|mnc|rail|tourism|chemical|commodit(?!y)|\bev\b|power|esg|ipo|housing|services|logistic|new age|conglomerate|hospital|cement|rlty|^GROWWNET")),
    ("Factor", rx(r"value|quality|momentum|alpha|low.?vol|equal|dividend|\bbeta\b|growth|multi.?factor|shariah")),
]


def kind(assets, sym):
    t = f"{assets} {sym}"
    if re.search(r"^commodity$", assets.strip(), re.I):  # NSE gives only "Commodity": the symbol tells gold from silver
        return "Silver" if re.search("SILV", sym) else "Gold"
    for name, p in TYPES:
        if p.search(sym) or p.search(t):
            return name
    return "Broad market"


def _pct(now, old):
    return round((now / old - 1) * 100, 2) if now and old and now > 0 and old > 0 else None


def _past(v, sym):
    """NSE's 30-day / 1-year change, or None when it cannot be right: exactly 0 means no old price, and a fall of 45% or
    more means the units were split (NSE does not correct the old price)."""
    return None if v is None or v <= -45 or (v == 0 and not TYPES[0][1].search(sym)) else v


def build():
    d = sources.nse.get(sources.NSE_API + "etf")
    f, out = sources.f, []
    for r in d.get("data") or []:
        ltp, prev, nav = f(r.get("ltP")), f(r.get("prevClose")), f(r.get("nav"))
        if not ltp or not prev:
            continue
        gap = _pct(prev, nav)  # NAV is the last session's, so it is compared with that session's close
        prev = sources.adj_prev(r["symbol"], prev, f(r.get("open")) or ltp)  # split today
        m, y = (_past(f(r.get(k)), r["symbol"]) for k in ("perChange30d", "perChange365d"))
        assets = re.sub(r"\s+", " ", r.get("assets") or "").strip()
        out.append([r["symbol"], assets or r["symbol"], kind(assets, r["symbol"]), ltp, _pct(ltp, prev), m, y, f(r.get("qty")) or 0, round((f(r.get("trdVal")) or 0) / 1e7, 2), nav, gap, f(r.get("wkhi")), f(r.get("wklo"))])
    if len(out) < 50:
        raise sources.SourceError("NSE's ETF list looks incomplete")
    return {"as_of": d.get("timestamp"), "nav_date": d.get("navDate"), "rows": sorted(out, key=lambda x: -x[8])}
