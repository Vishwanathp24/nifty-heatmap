"""Policy News: one plain sentence on what a kind of release can mean, the tone (pos / neg / watch) and the companies
it is about. First match wins. Fixed sentences, no AI: they explain the kind of news, not that one release's fine print.
(headline words, tone, why, stocks). stocks None = the sector's own list, "" = no listed company fits.
Tone "up" = pos only when the headline says the number rose, neg when it fell, else watch."""
import re

RISE = re.compile(r"\b(ris(e|es|ing)|rose|up|grow(s|th)?|grew|record(s|ed)? (strong|high|growth)|strong|robust|boosts?|increase[sd]?|historic highs?|higher|jumps?|surges?|crosses|all-time high)\b", re.I)
FALL = re.compile(r"\b(falls?|fell|down|declin\w+|contracts?|contraction|drops?|dips?|lower|slows?|slowdown|weak(er)?)\b", re.I)

FERT = "COROMANDEL PARADEEP CHAMBLFERT FACT DEEPAKFERT"
AMC = "HDFCAMC ICICIAMC NAM-INDIA ABSLAMC UTIAMC CAMS KFINTECH"
BROKER = "ANGELONE GROWW MOTILALOFS NUVAMA IIFL ANANDRATHI"
RAIL = "RVNL LT SIEMENS IRCON TITAGARH BEML RITES KEC NCC"
ROAD = "LT ULTRACEMCO AMBUJACEM IRB NCC KPIL"
PSB = "SBIN BANKBARODA PNB CANBK UNIONBANK BANKINDIA INDIANB"
NBFC = "BAJFINANCE CHOLAFIN SHRIRAMFIN MUTHOOTFIN LTF M&MFIN MANAPPURAM"
EXPORT = "KPRMILL WELSPUNLIV TRIDENT VTL BHARATFORG AARTIIND"
RENEW = "WAAREEENER PREMIERENE SUZLON INOXWIND ADANIGREEN NTPCGREEN TATAPOWER JSWENERGY ACMESOLAR"
STEEL = "TATASTEEL JSWSTEEL SAIL JINDALSTEL JSL"
GENERIC = "SUNPHARMA DRREDDY CIPLA LUPIN AUROPHARMA ZYDUSLIFE GLENMARK GLAND NATCOPHARM"

TOPICS = [
    # money and rates
    (r"repo rate.{0,40}(cut|reduc|lower)|(cut|reduc|lower)\w*.{0,30}repo rate|\bCRR\b.{0,30}(cut|reduc)|(cut|reduc)\w*.{0,30}\bCRR\b", "pos", "Cheaper money supports loan demand and lowers funding costs. Bank margins can shrink at first.", "SBIN HDFCBANK ICICIBANK BAJFINANCE DLF MARUTI LICHSGFIN"),
    (r"repo rate.{0,40}(hike|rais|increas)|(hike|rais|increas)\w*.{0,30}(repo rate|\bCRR\b)", "neg", "Costlier money slows loan demand and raises funding costs for lenders, homes and vehicles.", "BAJFINANCE CHOLAFIN DLF GODREJPROP LICHSGFIN MARUTI"),
    (r"monetary policy", "watch", "Interest rate decisions affect lenders, housing and vehicles first.", "SBIN HDFCBANK ICICIBANK BAJFINANCE DLF MARUTI"),
    (r"asset reconstruction", "watch", "New rules for firms that buy bad loans. Banks and lenders that sell such loans should check the change.", "SBIN PNB BANKBARODA IFCI"),
    (r"credit information compan", "watch", "New rules for credit bureaus. Every lender that reports or checks credit scores has to follow them.", "BAJFINANCE HDFCBANK ICICIBANK SBICARD"),
    (r"non-banking financial|\bNBFCs?\b", "watch", "New rules for non-bank lenders. They mainly add compliance work; the effect on lending depends on the text.", NBFC),
    (r"payments banks?|small finance banks?|all india financial institutions", "watch", "New rules for a special group of banks. Large listed banks are not the ones affected.", ""),
    (r"export credit", "watch", "More export lending adds to loan growth for state-owned banks, while the effect on margins and bad loans is unclear.", PSB),
    (r"\bADB\b.{0,30}\bloan|sign\w* .{0,20}loan agreements?|world bank.{0,30}loan", "watch", "A foreign loan that pays for state projects. The contracts come later and no listed company is named.", ""),
    (r"\bcoir\b", "watch", "Support for coir makers, who are mostly small unlisted firms.", ""),
    # defence
    (r"\bdrone", "pos", "Government money for drone technology supports defence electronics and drone makers. It is an early-stage step, not an order.", "BEL HAL DATAPATTNS ZENTEC"),
    # transport and building
    (r"sagarmala|container terminal|\bport terminal|\bports?\b.{0,20}(project|develop)", "pos", "Port and shipping spending can bring more cargo and building work to port operators, shipbuilders and contractors.", "ADANIPORTS JSWINFRA COCHINSHIP MAZDOCK GRSE SCI LT"),
    (r"shipping agreement|coastal shipping", "watch", "Easier shipping between the two countries can add trade over time. No amount or order is given.", "ADANIPORTS SCI CONCOR"),
    (r"\bMRO\b", "watch", "Cooperation on aircraft repair and maintenance. It is an understanding, not an order.", "GMRAIRPORT INDIGO HAL"),
    (r"\bairport", "pos", "A new or bigger airport means building work now and more flights later.", "LT GMRAIRPORT ADANIENT INDIGO NCC KPIL"),
    (r"freight loading", "up", "Rail freight volume shows demand for moving coal, steel, cement and containers.", "CONCOR TITAGARH JWL"),
    (r"multi-?track|terminus|\bmetro\b|rapid transport|new (rail )?line|vande bharat|rolling stock", "pos", "Approved rail or metro work can bring orders to track builders, signalling and coach makers. The contracts come later.", RAIL),
    (r"\btoll\b", "up", "Toll collection shows road traffic and is direct income for road operators.", "IRB LT"),
    (r"abnormally low bids|bid evaluation", "watch", "Very low bids will be checked more strictly. That can end price wars, but it can also slow new awards.", "IRB NCC KPIL LT"),
    (r"highways?.{0,40}(project|worth|crore)|(project|worth|crore).{0,40}highways?|road (project|corridor)|expressway.{0,30}(approv|worth)|housing and road", "pos", "Road spending brings work to builders and demand for cement and steel. The contracts come later.", ROAD),
    (r"construction and infrastructure equipment|\bCIE\b", "pos", "Support for making construction machines in India helps crane, excavator and earth-mover makers.", "BEML ACE ESCORTS LT BHEL"),
    (r"urban (challenge|local)", "watch", "City bodies must reform to get this money, so spending on city projects depends on how many qualify.", "HUDCO LT NBCC"),
    # auto and electronics
    (r"PLI.{0,30}auto|automobile and auto component", "pos", "Incentives are paid on sales of approved advanced products such as EVs, so only companies selected under the scheme gain.", "TMPV M&M BAJAJ-AUTO TVSMOTOR HEROMOTOCO BOSCHLTD UNOMINDA SONACOMS OLAELEC"),
    (r"rare earth", "watch", "A local magnet supply cuts dependence on imports for EV motors and wind turbines. Output is small to begin with.", "BAJAJ-AUTO TVSMOTOR BOSCHLTD UNOMINDA SONACOMS"),
    (r"telecom manufacturing", "pos", "A manufacturing zone supports local makers of telecom equipment. It takes years to build.", "DIXON HFCL TEJASNET STLTECH ITI SYRMA"),
    (r"semiconductor|electronics? (component|manufactur)", "watch", "Policy support for local chip and electronics making. Check which companies are approved.", "DIXON KAYNES CGPOWER AMBER SYRMA PGEL"),
    (r"\bAI mission|foundation models?", "watch", "Public support for AI in India. The link to listed company income is still small.", "NETWEB TATAELXSI TCS INFY"),
    # metals, energy
    (r"coal (mine|block).{0,20}auction|mines auctioned", "watch", "New mines add coal supply over the years. What matters is which company won each mine.", "COALINDIA HINDALCO JINDALSTEL NLCINDIA"),
    (r"\bcoal\b.{0,60}(production|output|offtake|dispatch|growth)", "up", "Coal output and dispatch drive the volumes of coal miners and the fuel supply of power plants.", "COALINDIA BHARATCOAL NTPC"),
    (r"mining plan|mineral concession", "watch", "Rule changes for opening and closing mines. They affect how fast miners get approvals.", "COALINDIA NMDC NLCINDIA GMDCLTD"),
    (r"steel import|import.{0,20}steel", "watch", "Steel makers want limits on cheap imports, and steel users do not. Nothing has been decided here.", STEEL),
    (r"\bsteel\b.{0,60}(demand|output|production|consumption)", "up", "Steel demand and output show how busy mills are. Profit still depends on steel prices.", STEEL),
    (r"module.{0,60}(capacity|manufactur)|cell manufactur", "watch", "More local solar capacity supports Indian supply, but it can also mean stronger price competition.", "WAAREEENER PREMIERENE EMMVEE TATAPOWER"),
    (r"nuclear", "watch", "A long-term plan. Equipment makers and power companies could see orders spread over many years.", "NTPC BHEL LT MTARTECH"),
    (r"renewable|non-fossil|solar|wind (power|energy)|green hydrogen", "pos", "More clean-power capacity means demand for panels, turbines and project developers.", RENEW),
    (r"biogas|gobardhan|\bCBG\b", "pos", "Investment in biogas plants supports fuel and city gas companies that buy or make the gas.", "RELIANCE IOC GAIL BPCL HINDPETRO IGL MGL"),
    (r"ethanol", "watch", "Ethanol prices and blending rules decide how much sugar mills and grain makers earn from fuel.", "BALRAMCHIN EIDPARRY IOC BPCL HINDPETRO"),
    (r"electricity data|power exchange|market coupling", "watch", "Changes how power data or trading works. Check the text for power exchanges and grid companies.", "IEX POWERGRID"),
    # farm and food
    (r"diversion of subsidi[sz]ed", "watch", "A step against misuse of subsidised fertiliser. It has little direct effect on the makers.", FERT),
    (r"nutrient.based subsid", "watch", "These rates decide what makers of DAP and complex fertiliser are paid. Compare them with raw material costs.", FERT),
    (r"\burea\b.{0,60}(plant|project|polic|self-reliance)|(plant|project).{0,40}\burea\b", "watch", "New urea plants cut imports, but they also add competition for today's makers in a few years.", FERT),
    (r"fertili[sz]er.{0,40}(production|output)", "up", "Higher output shows plants are running well. Profit depends on subsidy and gas costs.", FERT),
    (r"copra", "watch", "A support price helps coconut farmers and can raise the raw material cost of coconut oil brands.", "MARICO"),
    (r"minimum support price|\bMSP\b|procurement of", "watch", "Support prices and buying lift farm income, which helps rural demand. Food companies may pay more for raw material.", "M&M ESCORTS HEROMOTOCO DABUR"),
    (r"sugar", "watch", "A change for the sugar industry. Prices, exports and ethanol decide the effect on listed mills.", "BALRAMCHIN EIDPARRY"),
    (r"\brice\b", "watch", "News for rice exporters. Check the quantity: first shipments are often very small.", "LTFOODS"),
    # health
    (r"PLI-MD|medical devices?.{0,40}(PLI|manufactur)", "pos", "Incentives support companies that make medical devices in India.", "POLYMED"),
    (r"(tariff|duty)[- ]free.{0,60}(drug|pharma|generic)", "pos", "Generic drugs keep tariff-free entry to the US, a key export market for Indian makers.", GENERIC),
    (r"PRIP|biopharma|drug research", "watch", "Money for drug research supports biotech and research companies. The details are still being worked out.", "BIOCON SUNPHARMA DRREDDY SYNGENE SAILIFE"),
    (r"ceiling prices?.{0,60}(drug|medicine|formulation)|\bNPPA\b", "neg", "Price limits on medicines cut what drug makers can charge at home.", "SUNPHARMA CIPLA MANKIND TORNTPHARM ALKEM ABBOTINDIA GLAXO"),
    (r"(pharma|drug|medicine).{0,60}\bPLI\b|\bPLI\b.{0,60}(pharma|drug|medicine)", "pos", "Incentives support local making of medicines and their raw materials.", "AUROPHARMA DIVISLAB SUNPHARMA CIPLA LAURUSLABS GRANULES BIOCON"),
    # telecom
    (r"leased circuit", "watch", "Price limits on leased lines affect what operators earn from business customers.", "BHARTIARTL TATACOMM RAILTEL"),
    (r"quality of service|interconnect", "watch", "New TRAI rules on service quality or on how operators connect. They can add cost for operators.", "BHARTIARTL IDEA BHARTIHEXA TTML"),
    (r"telecom subscription", "watch", "Monthly user numbers. Look at which operator gained or lost customers.", "BHARTIARTL IDEA BHARTIHEXA INDUSTOWER"),
    # trade
    (r"(anti-?dumping|countervailing|safeguard) dut.{0,60}(revok|withdr|end|remov|laps)|(revok|withdr|remov)\w*.{0,40}(anti-?dumping|countervailing|safeguard)", "neg", "Ending an import duty brings back cheaper imports for Indian makers of the product. Buyers of the product gain.", None),
    (r"anti-?dumping|countervailing|safeguard dut|minimum import price", "watch", "A duty makes imports costlier, which helps Indian makers of that product and hurts its users. Check the product name.", None),
    (r"(FTA|CEPA|CETA|trade agreement).{0,40}\b(signed|concluded?|successfully|comes into force)|(sign|conclud)\w*.{0,60}(negotiations for|trade agreement|CEPA|CETA)", "pos", "Lower duties can help exporters of textiles, auto parts, chemicals and medicines. Some local makers will face more imports.", EXPORT),
    (r"free trade|\bFTA\b|\bCEPA\b|\bCETA\b|trade agreement", "watch", "Trade deals can help exporters, but nothing changes until the deal starts and the duty lists are known.", EXPORT),
    (r"\bexports?\b", "up", "Export figures show demand for Indian goods. They cover many industries, so no single company stands out.", ""),
    # SEBI
    (r"SEBI board", "watch", "Several decisions at once, including rules for IPOs and foreign investors. They matter to exchanges and brokers.", "BSE ANGELONE GROWW CDSL"),
    (r"grey market|initial public|\bIPOs?\b|\bICDR\b|innovators growth", "watch", "IPO rules affect how many issues come to market, which matters to exchanges and brokers.", "BSE " + BROKER),
    (r"credit rating", "watch", "Reporting rules for rating companies. They mainly add compliance work.", "CRISIL"),
    (r"\bREITs?\b", "watch", "A rule change for listed property trusts and their unitholders.", "EMBASSY BIRET BAGMANE"),
    (r"\bInvITs?\b", "watch", "A rule change for infrastructure trusts, which road and power companies use to raise money.", "POWERGRID IRB"),
    (r"accredited investor", "watch", "Easier or tighter entry for wealthy investors affects firms that sell them private funds.", "360ONE NUVAMA ANANDRATHI MOTILALOFS"),
    (r"commodity derivative|ETCD|gold receipt|bullion", "watch", "Commodity market rules affect trading volume on the commodity exchange.", "MCX BSE"),
    (r"currency derivative", "watch", "Limits on currency contracts affect trading volume on the exchanges.", "BSE"),
    (r"mutual fund|\bAMCs?\b", "watch", "A rule change for mutual fund houses. Check whether it changes fees or only the process.", AMC),
    (r"know your client|\bKYC\b|on-?boarding", "watch", "Simpler customer checks cut paperwork for brokers, registrars and depositories.", "CDSL CAMS KFINTECH ANGELONE GROWW"),
    (r"clearing corporation|market infrastructure|\bMIIs?\b|index provider|stock exchange", "watch", "Rules for exchanges, clearing houses and depositories. They can add cost or change how funds are used.", "BSE MCX CDSL"),
    (r"advertisement code|business unit|unregulated products", "watch", "Conduct rules for brokers, advisers and fund houses. They mainly change how services are sold.", BROKER),
    (r"debenture trustee|settlement of administrative|\bMoU\b|memorandum", "watch", "A procedural step. No listed company is directly affected.", ""),
    # economy
    (r"stock limits?.{0,40}jute|raw jute", "watch", "Limits on holding raw jute aim to ease supply for jute mills. No large listed company fits.", ""),
    (r"\bGDP\b|GST (revenue|collection)", "up", "Shows how fast the whole economy is growing. It matters to the market, not to one company.", ""),
    (r"industrial production|core industries|consumer price|wholesale price|\bCPI\b|\bWPI\b", "watch", "A monthly economy number. Compare it with last month and with what the market expected.", ""),
    (r"monetisation|e-auction|\bNLMC\b", "watch", "Sale or lease of government property. It helps government finances, not a listed company directly.", ""),
]
TOPICS = [(re.compile(p, re.I), tone, why, None if s is None else s.split()) for p, tone, why, s in TOPICS]


def topic(title):
    """(tone, why, stocks or None) of the first topic whose words are in the headline, or None."""
    for p, tone, why, stocks in TOPICS:
        if p.search(title):
            if tone == "up":
                up, down = RISE.search(title), FALL.search(title)
                tone = "pos" if up and not down else "neg" if down and not up else "watch"
            return tone, why, stocks
    return None
