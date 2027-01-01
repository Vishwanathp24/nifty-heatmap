import React, { useMemo, useState } from 'react'
import { AdChips, AdText, BreadthBar, CopyTv, Empty, IndexLink, Pct, Section, SortTh, StockLink, useSort, VolTd, VolTh, Y52Td, Y52Th } from './components.jsx'
import { MarketBias, OiChange, useOiChange } from './Pcr.jsx'
import { PageGuide } from './guide-parts.jsx'
import { StockDrawer } from './Scanner.jsx'
import { api, fmtCr, fmtNum, fmtPct, fmtRatio, fmtSigned, fmtVol, istDate, istTime, isNum, nseTs, sortRows, tone, tvStock, tvSymbol, useClock, usePoll } from './lib.js'

// India VIX reads inversely: falling volatility is bullish, rising is bearish.
function vixRead(p) {
  if (!isNum(p)) return null
  return p < 0 ? ['Bullish', 'bull'] : p > 0 ? ['Bearish', 'bear'] : ['Neutral', 'neutral']
}

export function IndexCard({ name, label, q, vix }) {
  const read = vix ? vixRead(q?.pct_prev) : null
  const tint = vix ? { bull: 'up', bear: 'down' }[read?.[1]] : tone(q?.change)  // VIX: rising = red
  return <div className={'card tinted ' + (tint || '')}>
    <div className="card-k"><IndexLink name={name} label={label} />
      {read && <span className={'vix-tag ' + read[1]} title={`India VIX ${q.pct_prev < 0 ? 'falling' : q.pct_prev > 0 ? 'rising' : 'flat'} vs previous close`}>{read[0]}</span>}</div>
    <div className="card-v">{fmtNum(q?.ltp)}</div>
    <div className={'card-d ' + tone(q?.change)}>{fmtSigned(q?.change)} <span>{fmtPct(q?.pct_prev)}</span></div>
    <div className="card-n">vs prev close · open {fmtPct(q?.pct_open)}</div>
  </div>
}

// NSE pre-open session (9:00-9:08 IST): each card's estimate = its stocks' pre-open % change weighted by
// free-float market cap (how Nifty is weighted). Stays on the last session's pre-open until the next one.
const GAP = 0.25  // % beyond which the open counts as a gap
function PreOpenCard({ res, which, label, short }) {
  const d = res.data?.data, g = d?.[which]
  const nse = isNum(g?.value)  // Nifty 50: NSE's own pre-open value; F&O: our weighted estimate
  const p = nse ? g.pct : g?.est_pct
  const [day, time] = (d?.at || '').split(' ')
  const gap = !isNum(p) ? null : p > GAP ? ['Gap up', 'bull'] : p < -GAP ? ['Gap down', 'bear'] : ['Flat', 'neutral']
  const list = xs => xs.map(([s, v]) => `${s} ${fmtPct(v)}`).join(', ') || 'none'
  return <div className={'card tinted ' + tone(p)}
    title={g ? `${label} pre-open ${d.at} IST · top gainers: ${list(g.gainers)} · losers: ${list(g.losers)}.${nse ? ' Value as published by NSE (the index opens at this price).' : ' Estimate only: the real open can differ.'}` : undefined}>
    <div className="card-k"><span className="ck-t">Pre-Open {short ? <><span className="c-hide">{label}</span><span className="c-only">{short}</span></> : label}</span>{gap && <span className={'vix-tag ' + gap[1]}>{gap[0]}</span>}</div>
    {nse ? <>
      <div className="card-v">{fmtNum(g.value)}</div>
      <div className={'card-d ' + tone(p)}>{fmtSigned(g.change)} <span>({fmtPct(p)})</span></div>
      <AdChips className="c-hide" up={g.up} down={g.down} unch={g.unchanged} />
    </> : <>
      <div className={'card-v ' + tone(p)}>{isNum(p) ? fmtPct(p) : '—'}</div>
      <div className="card-d muted">{g ? <><AdChips className="c-hide" up={g.up} down={g.down} unch={g.unchanged} /><AdChips className="c-only" up={g.up} down={g.down} /></> : res.error || res.data?.error ? 'Pre-open data unavailable' : 'Loading…'}</div>
    </>}
    <div className="card-n">{d ? `${day.split('-').slice(0, 2).join(' ')} · ${time?.slice(0, 5)} IST (9:00–9:08)${nse ? '' : ' · est.'}` : 'NSE pre-open, 9:00–9:08 IST'}</div>
  </div>
}

function SummaryCards({ live }) {
  const { indices } = live
  const pre = usePoll(() => api('/api/preopen'), 60000, [])
  return <div className="cards four idx-five idx-six">
    <PreOpenCard res={pre} which="nifty50" label="Nifty 50" short="N50" />
    <PreOpenCard res={pre} which="fo" label="F&O" />
    <IndexCard name="INDIA VIX" label="India VIX" q={indices.indiavix} vix />
    <IndexCard name="NIFTY 50" label="NIFTY 50" q={indices.nifty50} />
    <IndexCard name="NIFTY BANK" label="NIFTY BANK" q={indices.niftybank} />
    <IndexCard name="SENSEX" label="SENSEX" q={indices.sensex} />
  </div>
}

// card: compact version shown inside the FII / DII box (title + stats + bar; stocks list under the button).
export function BreadthPanel({ title, subtitle, b, alt, rows, showTotal, noStocks = false, card = false }) {
  const [open, setOpen] = useState(false)
  const pctUp = b.total ? Math.round(b.up / b.total * 100) : 0
  const pctDn = b.total ? Math.round(b.down / b.total * 100) : 0
  const sorted = useMemo(() => [...rows].sort((a, c) => (c.pct_prev ?? -1e9) - (a.pct_prev ?? -1e9)), [rows])
  const toggle = !noStocks && <button className="btn ghost sm" onClick={() => setOpen(o => !o)}>{open ? 'Hide stocks' : 'Show stocks'}</button>
  const wrap = card ? children => <div className="panel breadth-card" title={subtitle}><div className="panel-head"><h3>{title}</h3>{toggle}</div>{children}</div>
    : children => <Section title={title} subtitle={subtitle} className="half" right={toggle}>{children}</Section>
  return wrap(<>
    <div className="breadth-stats">{[  // short labels in the small cards so the numbers fit one row
      ['Advancing', 'Adv', b.up, 'up'], ['Declining', 'Dec', b.down, 'down'], ['Unchanged', 'Unch', b.unchanged, 'flat'],
      ...(showTotal ? [['Total', 'Total', b.total, '']] : []), ['A/D Ratio', 'A/D', isNum(b.ad_ratio) ? b.ad_ratio.toFixed(2) : 'N/A', '']]
      .map(([full, short, v, cls]) => <div key={full} title={full}><div className="k">{card ? short : full}</div><div className={'big ' + cls}>{v}</div></div>)}
    </div>
    <BreadthBar up={b.up} down={b.down} unchanged={b.unchanged} />
    <div className="bbar-legend"><span className="up">{pctUp}% Advancing</span><span className="down">{pctDn}% Declining</span></div>
    {alt && <div className="muted small">vs today's open: <AdChips up={alt.up} down={alt.down} unch={alt.unchanged} /></div>}
    {open && <div className="chip-copy"><CopyTv symbols={sorted.map(s => s.symbol)} /></div>}
    {open && <div className="chip-grid">{sorted.map(s => <a key={s.symbol} className={'chip ' + tone(s.pct_prev)}
      href={tvStock(s.symbol)} target="_blank" rel="noopener noreferrer"
      title={`${s.company} · ${fmtPct(s.pct_prev)} vs prev close · open ${tvSymbol(s.symbol)} on TradingView`}>
      {s.symbol}<b>{fmtPct(s.pct_prev)}</b></a>)}</div>}
  </>)
}

function MoversTable({ title, rows: list, note, onOpen, openSym }) {
  const sp = useSort(), rows = sortRows(list, sp.sort.key, sp.sort.dir)
  return <div className="panel">
    <div className="panel-head"><h3>{title}</h3>{note && <span className="muted small">{note}</span>}<CopyTv symbols={rows.map(s => s.symbol)} label="Copy" /></div>
    <div className="tbl-wrap"><table className="tbl compact">
      <thead><tr><SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" /><SortTh label="Sector" k="sector" {...sp} defaultDir="asc" /><SortTh label="LTP" k="ltp" {...sp} num /><SortTh label="Chg %" k="pct_prev" {...sp} num title="vs previous close" /><VolTh sp={sp} /><SortTh label="Volume" k="volume" {...sp} num hideM /><Y52Th sp={sp} /></tr></thead>
      <tbody>{rows.length ? rows.map(s => <tr key={s.symbol} className={'clickable' + (openSym === s.symbol ? ' active' : '')} onClick={() => onOpen(s.symbol)} title="Click for chart and details">
        <td><StockLink symbol={s.symbol} company={s.company} className="strong" /></td>
        <td className="muted mv-sec" title={s.sector}>{s.sector}</td>
        <td className="num">{fmtNum(s.ltp)}</td>
        <td className="num"><Pct v={s.pct_prev} /></td>
        <VolTd symbol={s.symbol} />
        <td className="num hide-m">{fmtVol(s.volume)}</td>
        <Y52Td s={s} />
      </tr>) : <tr><td colSpan="10" className="muted">N/A</td></tr>}</tbody>
    </table></div>
  </div>
}

function TopMovers({ stocks, baseline }) {
  const fo = stocks.filter(s => s.fo && isNum(s.pct_prev))
  const byChg = [...fo].sort((a, b) => b.pct_prev - a.pct_prev)
  const haveRatio = fo.some(s => isNum(s.vol_ratio))
  const byVol = [...fo].sort((a, b) => haveRatio ? (b.vol_ratio ?? -1) - (a.vol_ratio ?? -1) : (b.volume ?? 0) - (a.volume ?? 0))
  const [sym, setSym] = useState(null)
  const op = { onOpen: setSym, openSym: sym }
  return <Section title="Top Movers" subtitle="F&O universe · change vs previous close · click a stock for its chart and details">
    {sym && <StockDrawer stock={stocks.find(x => x.symbol === sym)} onClose={() => setSym(null)} />}
    <div className="movers">
      <MoversTable title="Top 5 Gainers" rows={byChg.filter(s => s.pct_prev > 0).slice(0, 5)} {...op} />
      <MoversTable title="Top 5 Losers" rows={byChg.filter(s => s.pct_prev < 0).slice(-5).reverse()} {...op} />
      <MoversTable title="High Volume" rows={byVol.slice(0, 5)} {...op}
        note={haveRatio ? 'ranked by ' + (fo.find(s => isNum(s.vol_ratio))?.vol_basis || 'volume ratio') : 'ranked by raw volume · no time-adjusted baseline recorded yet'} />
    </div>
  </Section>
}

const US_CUES = ['Dow Jones', 'S&P 500', 'Nasdaq']  // kept together in one row of three
function GlobalCues({ ctx }) {
  const g = ctx?.global
  const rows = g?.data || ['GIFT Nifty', 'Nikkei 225', 'Hang Seng', ...US_CUES].map(label => ({ label }))
  return <Section title="Global Cues" subtitle="Context only, not a trading signal" className="cues"
    right={g?.fetched_at && <span className="muted small">Fetched {istTime(g.fetched_at)}{g.error ? ' · refresh failed, showing last data' : ''}</span>}>
    <div className="cards six">{[...rows.filter(r => !US_CUES.includes(r.label)), ...rows.filter(r => US_CUES.includes(r.label))].map(r =>
      <div className={'card tinted ' + tone(r.change)} key={r.label}>
        <div className="card-k">{r.label}<span className={'status-tag ' + (r.status || '').toLowerCase().replace(/\s/g, '-')}>{r.status || 'N/A'}</span></div>
        <div className="card-v">{fmtNum(r.last)}{isNum(r.change) && r.change !== 0 && <span className={'cue-arrow ' + tone(r.change)} title={`${r.change > 0 ? 'Up' : 'Down'} vs the previous close`} aria-label={r.change > 0 ? 'up' : 'down'}>{r.change > 0 ? '▲' : '▼'}</span>}</div>
        <div className={'card-d ' + tone(r.change)}>{fmtSigned(r.change)} <span>{fmtPct(r.pct)}</span></div>
        <div className="card-n">{r.as_of ? `as of ${istDate(r.as_of)} ${istTime(r.as_of).slice(0, 5)} IST` : 'N/A'}{r.note ? ' · ' + r.note.replace(/-\d{4}$/, '') : ''}</div>
      </div>)}</div>
  </Section>
}

function FiiDii({ ctx, children }) {
  const f = ctx?.fii_dii
  const d = f?.data
  const date = d?.fii?.date || d?.dii?.date || 'N/A'
  const signed = v => isNum(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + fmtNum(Math.abs(v)) : 'N/A'
  const row = (label, x) => <tr><td className="strong">{label}</td><td className="num">{fmtNum(x?.buy)}</td><td className="num">{fmtNum(x?.sell)}</td>
    <td className={'num strong ' + tone(x?.net)}>{signed(x?.net)}</td></tr>
  return <Section title={`FII / DII Activity (Data date - ${date})`} subtitle="Cash market, provisional (NSE) — not live intraday" className="c-hide">
    <div className="panel tbl-wrap"><table className="tbl compact">
      <thead><tr><th>₹ Cr</th><th className="num">Buy</th><th className="num">Sell</th><th className="num">Net</th></tr></thead>
      <tbody>{row('FII / FPI', d?.fii)}{row('DII', d?.dii)}</tbody>
    </table></div>
    {children}
  </Section>
}

// Plain-language guide at the bottom of Market Overview (written for a first-time reader).
const HOW_TO = [
  ['🌍', 'Global Cues', 'How markets in other countries did. Like checking the weather in nearby towns before you go out. The round ▲ / ▼ next to each number shows whether it is up (green) or down (red) compared with its previous close; for GIFT Nifty that hints at how Nifty may open. The three US markets (Dow Jones, S&P 500, Nasdaq) sit together in one row. On phones the round mark is left out: the colour and the + or − sign show the direction. It is a hint, not a rule.'],
  ['📊', 'Nifty 50, Nifty Bank, Sensex', 'Each one is a "score" for a group of big Indian companies. Green and + means the score went up today. Red and − means it went down.'],
  ['😨', 'India VIX', 'The "fear meter". When it goes up, people are more worried. When it goes down, people are calmer.'],
  ['📏', 'Expected Move (top of the page)', 'How far option traders expect Nifty to move by this expiry. ±234 means Nifty will probably stay between the two numbers shown, about 2 times out of 3. Higher fear (VIX) = a wider range. It shrinks as expiry gets closer.'],
  ['🌅', 'Pre-Open', 'NSE runs a short "warm-up" from 9:00 to 9:08 am where prices are set before the market opens. The Nifty 50 card shows the price Nifty opens at (as published by NSE), how much that is above or below yesterday\'s close, and how many of the 50 stocks start up (green ↑), down (red ↓) or unchanged (grey —). The F&O card turns the warm-up prices of all F&O stocks into one estimated number. Gap up = the day is likely to start higher than yesterday\'s close. Gap down = lower. Flat = about the same. It is only a starting hint: the market can turn after 9:15.'],
  ['🏦', 'FII / DII', 'What the big money did yesterday. FII = big foreign investors, DII = big Indian investors. + means they bought more than they sold. − means they sold more.'],
  ['🔔', 'Alerts (🔕 Alerts button at the top)', 'Tap it, tick what you want and allow notifications. Your phone then beeps when Market Bias or Nifty OI Change turns Bullish, Neutral or Bearish, or when a new stock appears in a screener you ticked (ORB Scanner, Index ORB, NSE, Trade Setup, Trending Stocks; or Select all), during market hours, even when it is locked. On iPhone, first add the site to your Home Screen (the site shows you how).'],
  ['🚀', 'Momentum (Top Movers)', 'A score from 0 to 100 for how strongly a stock has been moving on daily candles: its averages, RSI, place in the 20-day range, 1-week move and MACD. Green = bullish (55 or more), red = bearish (45 or less), and bold means strong (70 or more, or 30 or less). 46 to 54 = no clear push. The words beside the score are its category: Strong bullish (70 or more), Bullish (55 to 69), Neutral (46 to 54), Bearish (31 to 45) or Strong bearish (30 or less). It describes the recent past: it is not a buy or sell signal.'],
  ['📦', 'Lot Size (Top Movers)', 'How many shares are in one futures or options lot of that stock this month, from NSE. Lot size × share price = the value of one lot.'],
  ['↕️', 'Sort any list', 'Click a column heading to sort by it, and click again to turn the order around. The arrow shows the direction.'],
  ['📱', 'Small cards at the top', 'The strip of small cards gives the short version: Overall Market, Market Bias, Nifty OI Change (with today\'s call / put OI change and total OI beside it, calls first), Nifty PCR, Expected Move and the Market Outlook card. Each card has its name on top and its value below. Click (or tap) any card to open its full details: what is behind the number, the levels and how to read it. Green = good sign, red = bad sign, amber = mixed. On a phone, want every number? Turn on the Full data switch at the top to see the big panels instead.'],
  ['🌐', 'Overall Market', 'The first small card at the top. It counts every stock traded on NSE today (about 3,700): ▲ how many went up, ▼ how many went down, Unch = no change, Total = all traded. If 55% or more of the stocks that moved are up, it says Bullish; 45% or less, Bearish; in between, Neutral. Market Bias looks mainly at the big stocks, so the two can differ: Nifty up but Overall Market Bearish means only a few big names are rising.'],
  ['🧮', 'Breadth (Nifty 50 and F&O)', 'Counts how many stocks went up and how many went down. Like a class test: if most students scored better, the class did well. If only the toppers did well, it was not a good day for everyone.'],
  ['🧭', 'Market Bias', 'A vote of 5 simple checks (Nifty, fear meter, and three up/down counts). Each check gives +1 or −1. Bullish = most checks are happy. Bearish = most checks are sad. Neutral = mixed.'],
  ['🔭', 'Market Outlook', 'The Market Outlook card in the strip of small cards at the top of the page shows the lean (good, weak or mixed) and the count of good / bad signs. Click it to open the full outlook: the plain answer, the one level to watch, and everything behind it. After the close it reads the next session (during market hours, the rest of today) from the signals on this page: Market Bias, breadth, India VIX, FII buying or selling, FII futures and options positions (from the FII / DII page), GIFT Nifty, US markets and what option writers did. Each signal counts as positive, negative or neutral, and the box says which way most of them lean. The levels come from the option chain: resistance where the most calls are written, support where the most puts are written, max pain, and the usual one-day range. It is a weather report, not a prediction, and never a buy or sell signal.'],
  ['⚖️', 'Nifty PCR (OI)', 'Shown inside the Market Bias panel. Compares two kinds of option bets on Nifty. Around 1 = balanced. Very high (above 1.5) = everyone is too sure the market will go up, so it may cool down. Very low (below 0.7) = everyone is too scared, so it may bounce back. It counts the 10 strikes on each side of the current Nifty level (the same strikes as the OI Change panel and most option-chain sites); the line under it also shows the figure for all strikes. The small dial icon beside the number shows where PCR sits: needle left (green, below 0.7) = bounce zone, amber (0.7 to 1.0) = bearish to neutral, green (1.0 to 1.5) = healthy bullish, right (red, above 1.5) = overbought risk. The arrow words say it simply: ▲ May go up (below 0.7), ▼ Weak, may dip (0.7 to 1.0), ▲ Going up steady (1.0 to 1.3), ▲ Up, may slow down (1.3 to 1.5), ▼ May fall (above 1.5). These are chances, not promises, and not a buy or sell signal.'],
  ['🧱', 'Nifty OI Change', 'Where big option traders put new money today. More new puts = they are building a "floor" under Nifty (Bullish). More new calls = they are building a "ceiling" over Nifty (Bearish). OI lean tag: CE side ▲ = put writers lead the fresh OI (60%+) and Nifty is not falling since the open, so the OI favours the upside; PE side ▼ = call writers lead and Nifty is not rising; Wait = close to even, or price or Market Bias points the other way. It is a reading of option writers\' positions, not a buy or sell call: confirm with the price chart.'],
  ['🚀', 'Top Movers', 'The stocks that went up the most, went down the most, and were traded the most today. Click a stock for its chart, 1-day / 1-week / 1-month change and last 30 days. The Copy button copies these symbols for a TradingView watchlist (NSE:SYMBOL, comma-separated: in TradingView click + Add symbol, paste, Enter). To copy only a few, tick the box beside their names: the button changes to Copy 3 selected, and ✕ unticks them.'],
  ['🟣', 'Highlighted rows', 'In every stock list, a violet row with an N50 tag is a Nifty 50 stock. A teal row with an N100 tag is in the Nifty 100 but not in the Nifty 50. It only marks the biggest companies: it is not a buy or sell signal.'],
  ['🏔️', '52W High / 52W Low (stock lists)', 'The stock lists end with each stock\'s 52-week high and low and how far the price is from each: (LTP − 52W high) ÷ 52W high × 100 and (LTP − 52W low) ÷ 52W low × 100. Near 0% on 52W High = close to a 1-year high; near 0% on 52W Low = close to a 1-year low.'],
]

// Live check for the 3 steps: Market Bias, Nifty OI Change and F&O breadth (most stocks) each read
// as up / down / mixed. Green = all 3 up, red = all 3 down, amber = they disagree.
export function useAgreement(live) {
  const { s } = useOiChange()
  const bias = live?.bias?.label, fo = live?.breadth?.fo  // live is null until the first snapshot
  const steps = [
    ['Market Bias', bias === 'BULLISH' ? 'up' : bias === 'BEARISH' ? 'down' : 'mixed', bias ? bias[0] + bias.slice(1).toLowerCase() : 'N/A'],
    ['Nifty OI Change', !s ? null : s.sent.key === 'bull' ? 'up' : s.sent.key === 'bear' ? 'down' : 'mixed', s ? s.sent.label : 'Loading…'],
    ['Breadth (F&O stocks)', !fo ? null : fo.up > fo.down ? 'up' : fo.down > fo.up ? 'down' : 'mixed', fo ? <AdChips up={fo.up} down={fo.down} /> : 'N/A'],
  ]
  if (steps.some(x => !x[1])) return { steps, key: 'wait', label: 'Checking…', text: 'Waiting for data.' }
  const dirs = steps.map(x => x[1])
  if (dirs.every(d => d === 'up')) return { steps, key: 'up', label: 'Clear: all 3 Bullish', text: 'Mood, big traders and most stocks all point up.' }
  if (dirs.every(d => d === 'down')) return { steps, key: 'down', label: 'Clear: all 3 Bearish', text: 'Mood, big traders and most stocks all point down.' }
  return { steps, key: 'amber', label: 'Mixed: they disagree', text: 'The 3 checks do not agree. Slow down and wait for the market to show its way.' }
}

function HowToRead({ live }) {
  const a = useAgreement(live)
  return <PageGuide items={HOW_TO}>
    <div className="howto-steps">
      <div className="howto-now">
        <span className={'howto-dot ' + a.key} aria-hidden="true" />
        <b>Putting it together, in 3 steps</b>
        <span className={'howto-verdict ' + a.key}>Right now: {a.label}</span>
        <span className="muted small">{a.text}</span>
        <span className="howto-checks">{a.steps.map(([k, d, v], i) => <span key={k} className={'howto-chk ' + (d || 'wait')}>
          <i className={'howto-dot sm ' + (d === 'mixed' ? 'amber' : d || 'wait')} />{i + 1}. {k}: <b>{v}</b></span>)}</span>
      </div>
      <ol>
        <li><b>What is the mood?</b> Look at <b>Market Bias</b>: Bullish, Bearish or Neutral.</li>
        <li><b>Do the big traders agree?</b> Look at <b>Nifty OI Change</b>. Is it the same as Market Bias?</li>
        <li><b>Are most stocks joining in?</b> Look at the <b>Breadth</b> boxes. Are more stocks going up or going down?</li>
      </ol>
      <div className="howto-read">
        <span className="up">All 3 say the same thing</span> → the picture is clear. ·
        <span className="amber"> They disagree</span> → the picture is mixed: slow down and wait for the market to show its way. (Example: Nifty up, but most stocks down = only a few big stocks are pulling Nifty up.)
      </div>
      <p className="muted small">Remember: these boxes are clues, like a weather report. They do not tell you to buy or sell, and they can be wrong. Always check the price chart, and never risk money you cannot afford to lose.</p>
    </div>
  </PageGuide>
}

// Same layout in Basic and Advanced (the PCR bar above the page is set in main.jsx): Global Cues | FII/DII
// (with the breadth cards), Indian Markets (index cards), Market Bias beside Nifty OI Change, Market Outlook,
// Top Movers (Option Selling Outlook moved to Unused Screeners -> Index Option Selling),
// then "How to read this page" with the live 3-step check and the disclaimer.
export default function Overview({ live, ctx, openOptionSelling }) {
  if (!live) return <Empty>Loading live market data…</Empty>
  const n50 = live.stocks.filter(s => s.n50)
  const fo = live.stocks.filter(s => s.fo)
  return <div className="ov">
    <div className="page-title"><h1>Market Overview</h1>
      <span className="muted small">Quotes as of {live.source_ts ? istTime(nseTs(live.source_ts)) : 'N/A'} IST (latest exchange tick)</span></div>
    <div className="two-col wide-left">
      <GlobalCues ctx={ctx} />
      <FiiDii ctx={ctx}><div className="breadth-cards">
        <BreadthPanel card noStocks title="Nifty 50 Breadth" subtitle="Advance / decline vs previous close (NSE convention)" b={live.breadth.nifty50} rows={n50} />
        <BreadthPanel card noStocks title="F&O Universe Breadth" subtitle="NSE stocks with F&O contracts · vs previous close" b={live.breadth.fo} rows={fo} showTotal />
      </div></FiiDii>
    </div>
    <Section title="Indian Markets" subtitle="Pre-open, India VIX and indices · change vs previous close" className="idx-section"><SummaryCards live={live} /></Section>
    <div className="bias-row oi c-hide">  {/* compact phone view: Market Bias and OI Change are in the small cards at the top */}
      <MarketBias bias={live.bias} />
      <OiChange nifty={live.indices.nifty50} bias={live.bias} />
    </div>
    <TopMovers stocks={live.stocks} baseline={live.volume_baseline} />
    <HowToRead live={live} />
  </div>
}
