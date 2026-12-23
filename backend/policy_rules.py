"""Rules for Policy News: headline -> type of decision, sector, related F&O stocks. Plain word matching, no AI:
a related stock works in the sector (or is named in the headline); it is not a view on whether the price moves."""
import re

from policy_topics import topic


def rx(p):
    return re.compile(p, re.I)


# Never shown, whatever else the headline says.
NOISE = rx(r"poverty|poor\b|condol|greet|birth anniversary|jayanti|tribute|pays homage|subhashitam|pavilion|smuggl|\bseiz|\bDRI\b|\bbusts?\b|unearth|arrest|"
           r"quiz|hackathon|webinar|yoga|marathon|cyclothon|swachh|cleanliness|celebrat|commemorat|vigilance|pension|life certificate|takes? charge|assumes? (charge|office)|"
           r"assumes? .{0,30}charge|felicitat|award|exhibition|festival|\bmela\b|conviction|prosecution|recovery certificate|niveshak shivir|hindi\b|raj ?bhasha|"
           r"scholarship|athlete|medal|cultural|music|film|book\b|lecture|convocation|passing out|exercise\b|port call|visits?\b|calls? on|condemn|"
           r"fact check|media reports?|local office|impersonation|scam|caution|investor education|csr heads|\bMUST\b|techsprint|chintan|"
           r"treasury bill|t-bill|repo \(vr|variable rate|underwriting auction|money market operations|government securities|yield/price|premature redemption|weekly statistical|"
           r"directions? under section 35|monetary penalty|co-operative bank|cooperative bank|regional rural|local area bank|"
           r"flats? in|residential flats|disburses rs|ABS mechanism|aadhaar|trauma cent|AIIMS|disability|digital accessibility|FATCA|"
           r"year end review|roundtable|workshop|\bforum\b|awareness|special session|conference\b|an article|address(es|ed)? a|\baddress at\b|english rendering|to lay the foundation|"
           r"drive test|performance indicator|users conference|\bsports?\b|department of posts|india post\b|postal|hosts\b|\bMoU\b with digital|labour code|final location survey|"
           r"cancer|homoeopath|herbal|public comments on .draft recognition|explores?\b|vaccine doses|ayushman cards|heritage")

# Type of decision, first match wins. A headline without one of these is not shown.
TYPES = [
    ("Cabinet", rx(r"\bcabinet\b.{0,40}\b(approv|clear|nod)|\bCCEA\b")),
    ("Order / contract", rx(r"\b(inks?|signs?|awards?|concludes?|places?)\b.{0,60}\b(contract|order)s?\b|\bcontract (worth|with|for)\b|letter of (award|intent)")),
    ("Duty / trade", rx(r"\b(anti-?dumping|countervailing|safeguard|customs|import|export|excise) (dut|curb|ban|restrict|polic|quota|norm)|\bDGFT\b|\btariff|free trade agreement|\bFTA\b|\bCEPA\b|\bCETA\b|\bGST (rate|council|cut)|windfall|minimum import price|quality control order|\bQCO\b")),
    ("Price / MSP", rx(r"minimum support price|\bMSP\b|\b(ceiling|retail|issue) prices?\b|price (cap|hike|cut|revision)|\bNPPA\b|fair and remunerative|\bFRP\b")),
    ("Scheme / incentive", rx(r"\bPLI\b|production.linked|incentive|subsid|\bVGF\b|viability gap|\bscheme\b.{0,60}\b(approv|launch|outlay|crore|notif|guideline|extend)|\b(approv|launch|notif|extend)\w*\b.{0,60}\bscheme\b|\boutlay\b|\bmission\b.{0,40}\b(approv|launch|outlay|crore)")),
    ("Regulation", rx(r"\bregulations?\b|\bdirections?, 20|\bframework\b|\bnotif(y|ies|ied)\b|\bamend(s|ed|ment)\b|\brules?, 20|\bpolicy\b.{0,30}\b(approv|notif|releas|unveil|launch)|\b(approv|notif|releas|unveil|launch)\w*\b.{0,40}\bpolicy\b|\bnorms\b|\bguidelines\b|SEBI board|\bmargin\b|\breview of\b|rationalisation|consultation paper|\bTRAI (releas|issue|recommend)|monetary policy|repo rate|\bCRR\b|\border, 20|stock limits?|import issues")),
    ("Project / auction", rx(r"\b(approv|award|sanction|clear)\w*\b.{0,80}\b(project|corridor|terminal|terminus|airport|highway|plant|line|block)s?\b|\bprojects? worth\b|\b(coal|mineral|spectrum|oil|gas|block)\b.{0,40}\bauction|\bauction\b.{0,40}\b(coal|mineral|spectrum|block)|\bbids?\b|\btenders?\b|foundation stone|lays foundation|\binaugurat\w+.{0,60}\b(plant|terminal|highway|corridor|project|line|unit)|monetisation|disinvestment|offer for sale|\bcrore\b|new plants|sign\w* (three )?loan|first .{0,30}(plant|zone|fab)\b|\bPPP\b")),
    ("Deal cleared", rx(r"\bCCI (approv|clear)|competition commission.{0,30}approv")),
    ("Data", rx(r"index of industrial production|\bIIP\b|\b(CPI|WPI)\b|wholesale price|consumer price|eight core|core industries|\bGDP\b|GST (revenue|collection)|(coal|steel|power|crude|electricity).{0,20}(production|output|generation|dispatch|capacity).{0,60}(\d|record|grow|rise|cross)|(record|grow|rise|cross).{0,50}(coal|steel|power|renewable|export).{0,20}(production|output|capacity)|exports? .{0,40}(\d|record|grow|rise|cross)|installed capacity|freight loading|toll revenue|sector records|manufacturing capacity|(cumulative|trillion).{0,20}exports|investment in renewable|subscription data|steel demand|production reaches")),
]

# Sector: words in the headline first, then the ministry's own field.
# (name, headline words, agency words, heatmap sector or None, F&O stocks)
SECTORS = [
    ("Defence", r"\bdefence\b|\bMoD\b|\bnavy|naval|warship|frigate|missile|\bHAL\b|\bBEL\b|\bDRDO\b|ammunition|indian army|air force|indian coast guard", r"defence", "NIFTY IND DEFENCE",
     "HAL BEL BDL MAZDOCK COCHINSHIP DATAPATTNS SOLARINDS BHARATFORG GRSE BEML ZENTEC MTARTECH"),
    ("Capital Goods", r"construction and infrastructure equipment|\bCIE\b|capital goods|machine tool", None, None, "LT BHEL ABB SIEMENS CUMMINSIND CGPOWER THERMAX ACE ELGIEQUIP KIRLOSENG"),
    ("Railways", r"railway|multi-?track|rail line|rolling stock|vande bharat|\bmetro\b|rapid transport|wagon", r"railway", None, "RVNL IRFC CONCOR BHEL SIEMENS TIINDIA LT IRCON TITAGARH RITES RAILTEL JWL"),
    ("Ports & Shipping", r"\bports?\b|shipping|sagarmala|maritime|shipbuild|container terminal|waterway|vessel|cruise", r"of ports", None, "ADANIPORTS COCHINSHIP MAZDOCK CONCOR JSWINFRA GRSE SCI"),
    ("Aviation", r"airport|aviation|airline|aircraft leas|\bMRO\b|\bUDAN\b|\bDGCA\b", r"civil aviation", None, "INDIGO GMRAIRPORT ADANIENT"),
    ("Roads & Construction", r"highway|expressway|\bNHAI\b|\broad (project|corridor)|tunnel|\bbridge", r"road transport", "NIFTY INFRA", "LT NBCC ULTRACEMCO AMBUJACEM SHREECEM GRASIM IRB NCC KPIL JKCEMENT RAMCOCEM"),
    ("Coal & Metals", r"\bcoal\b|\bsteel\b|alumin|copper|\bzinc\b|iron ore|critical mineral|rare earth|mineral block|\bmining\b|\bmines\b", r"ministry of (coal|steel|mines)", "NIFTY METAL",
     "COALINDIA TATASTEEL JSWSTEEL SAIL JINDALSTEL NMDC HINDALCO VEDL HINDZINC NATIONALUM JSL LLOYDSME HINDCOPPER GMDCLTD SARDAEN"),
    ("Oil & Gas", r"petroleum|crude|natural gas|\bLNG\b|\bLPG\b|\bCNG\b|city gas|biogas|gobardhan|\bCBG\b|refiner|windfall|petrol\b|diesel|ethanol", r"petroleum", "NIFTY OIL AND GAS",
     "RELIANCE ONGC OIL IOC BPCL HINDPETRO GAIL PETRONET IGL MGL ATGL MRPL CHENNPETRO"),
    ("Renewable Energy", r"solar|\bwind (power|energy|turbine)|renewable|green hydrogen|\bbattery|\bBESS\b|energy storage|pumped storage", r"renewable energy", None,
     "ADANIGREEN SUZLON INOXWIND WAAREEENER PREMIERENE NTPC TATAPOWER JSWENERGY NHPC NTPCGREEN SJVN ACMESOLAR EMMVEE"),
    ("Power", r"\bpower (sector|plant|project|generation|distribution|transmission|supply)|electricity|transmission (line|project|system)|thermal|hydro|nuclear|discom", r"ministry of power|atomic", "NIFTY ENERGY",
     "NTPC POWERGRID TATAPOWER ADANIPOWER NHPC JSWENERGY ADANIENSOL PFC RECLTD BHEL TORNTPOWER CESC NLCINDIA SJVN IEX"),
    ("Auto & EV", r"automobile|\bauto\b|auto component|electric vehicle|\bEVs?\b|e-?bus|PM E-?DRIVE|two-?wheeler|vehicle scrapp|charging station", None, "NIFTY AUTO",
     "MARUTI TMPV M&M BAJAJ-AUTO HEROMOTOCO TVSMOTOR EICHERMOT ASHOKLEY BOSCHLTD MOTHERSON UNOMINDA SONACOMS OLAELEC ATHERENERG"),
    ("Pharma & Healthcare", r"pharma|\bdrugs?\b|medicine|medical device|PLI-MD|vaccine|\bNPPA\b|hospital|health insurance|bulk drug|ayushman", r"pharmaceuticals", "NIFTY PHARMA",
     "SUNPHARMA CIPLA DRREDDY LUPIN AUROPHARMA DIVISLAB ZYDUSLIFE BIOCON APOLLOHOSP GLENMARK LAURUSLABS NATCOPHARM GRANULES POLYMED"),
    ("Fertilisers & Farming", r"fertili[sz]er|\burea\b|\bDAP\b|phosph|nutrient.based|\bkharif\b|\brabi\b|\bMSP\b|minimum support price|crop|pesticide|agrochem|\bseeds?\b", r"fertilizers$|agriculture", None,
     "COROMANDEL UPL PIIND PARADEEP CHAMBLFERT FACT SUMICHEM"),
    ("Sugar & FMCG", r"\bsugar|edible oil|palm oil|\bwheat\b|\brice\b|\btea\b|\bcoffee\b|tobacco|cigarette|food processing|packaged|\bFSSAI\b", r"food processing|food & public", "NIFTY FMCG",
     "HINDUNILVR ITC NESTLEIND BRITANNIA DABUR MARICO PATANJALI TATACONSUM GODFRYPHLP BALRAMCHIN LTFOODS AWL EIDPARRY"),
    ("Telecom", r"telecom|spectrum|\b5G\b|\b6G\b|broadband|\bTRAI\b|satcom|satellite communication|leased circuit", r"communications", None, "BHARTIARTL IDEA INDUSTOWER BHARTIHEXA TATACOMM HFCL TEJASNET RAILTEL"),
    ("Electronics & Semiconductors", r"semiconductor|electronics?\b|\bchips?\b|display fab|mobile phone manufactur|\bPCB\b", r"electronics", None, "DIXON KAYNES SYRMA AMBER PGEL CGPOWER TATAELXSI"),
    ("IT & Digital", r"\bIT (sector|services|rules)|artificial intelligence|\bAI (mission|governance)|data cent(re|er)|data protection|\bDPDP\b|online gaming|e-?commerce", None, "NIFTY IT", "TCS INFY HCLTECH WIPRO TECHM LTM PERSISTENT COFORGE NETWEB INTELLECT"),
    ("Realty & Housing", r"housing|real estate|\bREITs?\b|\bRERA\b|\bPMAY\b|smart cit", r"housing", "NIFTY REALTY", "DLF LODHA GODREJPROP OBEROIRLTY PRESTIGE PHOENIXLTD LICHSGFIN PNBHOUSING BRIGADE SOBHA AADHARHFC HUDCO"),
    ("Textiles & Exports", r"textile|cotton|\bjute\b|garment|apparel|handloom|\bman-?made fib", r"textiles", None, "PAGEIND TRENT KPRMILL WELSPUNLIV TRIDENT VTL"),
    ("Insurance", r"insurance|\bIRDAI\b|insurer", None, None, "LICI SBILIFE HDFCLIFE ICICILIFE ICICIGI MFSL POLICYBZR STARHEALTH GICRE NIACL"),
    ("Capital Markets", r"mutual fund|\bAMCs?\b|\bIPOs?\b|initial public|stock exchange|derivatives|clearing corporation|depositor(y|ies)|\bFPIs?\b|foreign portfolio|broker|market infrastructure|\bInvITs?\b|gold receipt|index provider|KYC|credit rating|accredited investor|SEBI board|debenture|advertisement code|business unit", None, "NIFTY CAPITAL MKT",
     "BSE CDSL CAMS KFINTECH MCX HDFCAMC NAM-INDIA ANGELONE MOTILALOFS 360ONE NUVAMA IIFL ANANDRATHI UTIAMC"),
    ("Banks & Finance", r"\bbanks?\b|\bbanking\b|\bNBFCs?\b|non-banking|repo rate|monetary policy|\bCRR\b|priority sector|credit guarantee|\bloans?\b|lending|asset reconstruction|credit information|financial institution|\bmudra\b|payments? (system|aggregator)|\bUPI\b", r"reserve bank|financial services", "NIFTY BANK",
     "HDFCBANK ICICIBANK SBIN AXISBANK KOTAKBANK PNB BANKBARODA BAJFINANCE SHRIRAMFIN CHOLAFIN CANBK UNIONBANK BANKINDIA INDIANB KARURVYSYA"),
    ("Exports & Trade", r"\bexports?\b|\bimports?\b|free trade|\bFTA\b|\bCEPA\b|\bCETA\b|\bDGFT\b|anti-?dumping|customs", r"commerce", None, ""),
    ("Economy", r"\bGDP\b|\bIIP\b|industrial production|core industries|\bCPI\b|\bWPI\b|wholesale price|consumer price|\bGST\b|fiscal|disinvest|monetisation|infrastructure projects|\bPSUs?\b|\bCPSEs?\b", r"finance|statistics|cabinet", None, ""),
]
SECTORS = [(n, rx(w), rx(a) if a else None, h, s.split()) for n, w, a, h, s in SECTORS]

# Companies named in a headline (checked as whole words, exact case) come first and are marked "named".
NAMED = {"BEL": r"\bBEL\b|Bharat Electronics", "HAL": r"\bHAL\b|Hindustan Aeronautics", "BDL": r"\bBDL\b|Bharat Dynamics", "MAZDOCK": r"Mazagon", "COCHINSHIP": r"Cochin Shipyard",
         "LT": r"Larsen|\bL&T\b", "BHEL": r"\bBHEL\b", "NTPC": r"\bNTPC\b(?! Green)", "ONGC": r"\bONGC\b", "OIL": r"Oil India", "IOC": r"\bIOCL?\b|Indian Oil", "BPCL": r"\bBPCL\b", "HINDPETRO": r"\bHPCL\b",
         "GAIL": r"\bGAIL\b", "COALINDIA": r"Coal India", "SAIL": r"\bSAIL\b", "NMDC": r"\bNMDC\b", "POWERGRID": r"POWERGRID|Power Grid", "NHPC": r"\bNHPC\b", "RVNL": r"\bRVNL\b", "IRFC": r"\bIRFC\b",
         "CONCOR": r"\bCONCOR\b", "RECLTD": r"\bREC Ltd|\bREC Limited", "PFC": r"\bPFC\b|Power Finance Corp", "NBCC": r"\bNBCC\b", "SBIN": r"State Bank of India", "LICI": r"\bLIC\b", "BHARATFORG": r"Bharat Forge",
         "M&M": r"Mahindra (& Mahindra|Last Mile)", "RELIANCE": r"Reliance Industries", "JIOFIN": r"\bJio (Credit|Financial|Payments)", "TATASTEEL": r"Tata Steel", "TATAPOWER": r"Tata Power",
         "ADANIPORTS": r"Adani Ports", "HINDZINC": r"Hindustan Zinc", "NATIONALUM": r"\bNALCO\b", "INDUSTOWER": r"Indus Towers", "BHARTIARTL": r"Bharti Airtel", "BIOCON": r"Biocon"}
NAMED = {k: re.compile(v) for k, v in NAMED.items()}
AMOUNT = rx(r"(?:₹|\bRs\.?|\bINR|\bcost of)\s*([\d,]+(?:\.\d+)?)\s*(lakh crore|crore|cr\b)")


# Possible effect, kept narrow: anything unclear is "watch". Sectors whose stock list is only loosely linked to
# the news (fertiliser, textiles, trade) are never marked as helped or hurt.
LOOSE = {"Fertilisers & Farming", "Textiles & Exports", "Exports & Trade", "Economy"}
SUPPORT = rx(r"\bapprov|\boutlay\b|\bsanction|\bcrore\b|\bcr\b")
NOT_SUPPORT = rx(r"\bMoU\b|agreement|\bbids?\b|auction|strict action|under policy formulation|monetisation|flash report")
CURB = rx(r"windfall (tax|gain)|export (ban|dut|curb|restrict)|(ban|curb)s? on .{0,30}export|ceiling price|price cap|stock limits?")
EASED = rx(r"remov|exempt|withdr|abolish|scrap|relax|\bcuts?\b|lift")


def effect(title, kind, sec, named):
    """(tone, why, stocks): pos / neg / watch. A named order first, then the topic list, then the general rules."""
    sector, own = sec[0], sec[4]
    if kind == "Order / contract":
        if named:
            return "pos", "A direct order for the company named in the headline.", []
        return "watch", "An order in this sector. The headline does not name a company we can match.", own
    if kind == "Deal cleared":
        return "watch", "The competition regulator has cleared this deal, so it can go ahead.", []
    hit = topic(title)
    if hit:
        return hit[0], hit[1], own if hit[2] is None else hit[2]
    if sector not in LOOSE:
        if CURB.search(title) and not EASED.search(title):
            return "neg", "A price, stock or export limit cuts what companies in this sector can earn.", own
        if kind in ("Cabinet", "Scheme / incentive", "Project / auction") and SUPPORT.search(title) and not NOT_SUPPORT.search(title):
            return "pos", "Approval or government money for this sector. Who gets the work is not decided here.", own
    return "watch", {"Regulation": "Rules changed for this sector.", "Data": "New figures for this sector."}.get(kind, "News about this sector.") + " The effect on any one company is not clear.", own


def classify(it):
    """{type, sector, index, stocks, named, amount} for an item to show, or None."""
    t, agency = it["title"], it["agency"]
    named = [s for s, p in NAMED.items() if p.search(t)]
    if NOISE.search(t):
        return None
    kind = next((k for k, p in TYPES if p.search(t)), None)
    if not kind and it["src"] == "SEBI":
        kind = "Regulation"
    if not kind:
        return None
    sec = next((s for s in SECTORS if s[1].search(t)), None)
    if it["src"] == "SEBI" and (not sec or sec[0] != "Realty & Housing"):  # SEBI writes market rules, whatever words they use
        sec = next(s for s in SECTORS if s[0] == "Capital Markets")
    if not sec:
        sec = next((s for s in SECTORS if s[2] and s[2].search(agency)), None)
    if not sec:
        return None
    m = AMOUNT.search(t)
    unit = m and ("lakh crore" if "lakh" in m[2].lower() else "crore")
    eff, why, related = effect(t, kind, sec, named)
    stocks = named + [s for s in related if s not in named]
    return {"type": kind, "effect": eff, "why": why, "sector": sec[0], "index": sec[3], "named": named, "stocks": stocks,
            "amount": f"₹{m[1]} {unit}" if m else None}
