import React, { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { AdChips, CopyTv, PickBox, Drawer, Empty, move52, NEAR52_OPTS, near52, orb52, Section, Seg, SortTh, useSort } from './components.jsx'
import { PageNote } from './guide-parts.jsx'
import { api, fmtPct, heatClass, isNum, istTime, setSessionValue, sortRows, tone as toneOf, tvCrypto, useSessionState } from './lib.js'
import Trend, { useTrendSettings } from './Trend.jsx'
import CryptoOptions from './CryptoOptions.jsx'
import { CgTrending, ChartBtn, ChartCtx, LiveChart, Pools } from './CryptoLive.jsx'

// Crypto tab. Prices in USD (OKX USDT pairs, CoinGecko for coins OKX does not list).
// The crypto "day" starts at 12:00 AM IST; all times are IST.

const fmtPx = v => {
  if (!isNum(v)) return '—'
  const d = v >= 1000 ? 2 : v >= 1 ? 3 : v >= 0.01 ? 5 : 8
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d })
}
const fmtBig = v => !isNum(v) ? '—' : '$' + (v >= 1e12 ? (v / 1e12).toFixed(2) + 'T' : v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : (v / 1e6).toFixed(1) + 'M')
const pct = v => isNum(v) ? <span className={v > 0 ? 'up' : v < 0 ? 'down' : ''}>{v > 0 ? '+' : ''}{v.toFixed(2)}%</span> : '—'
const bigPct = v => isNum(v) ? <span className={v > 0 ? 'up' : v < 0 ? 'down' : ''}>{v > 0 ? '+' : ''}{Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1)}%</span> : '—'
const hhmm12 = t => { if (!t) return '—'; const [h, m] = t.split(':').map(Number); return `${(h + 11) % 12 + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const CoinLink = ({ c }) => <><PickBox symbol={c.symbol} /><a className="tv-link strong" href={tvCrypto(c.symbol)} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
  title={`${c.name} · open OKX:${c.symbol}USDT on TradingView`}>{c.symbol}<span className="ext">↗</span></a> <ChartBtn symbol={c.symbol} id={c.id} /></>
// Click a coin row / tile: details panel (like a stock's), from the Crypto page's CoinPickCtx
const CoinPickCtx = createContext(null)
const rowOpen = (pick, c) => pick ? { className: 'clickable', onClick: () => pick(c.symbol), title: 'Click for chart and details' } : {}
const dayPct = c => isNum(c.pct_day) ? c.pct_day : c.pct_24h

function Bias({ bias }) {
  const tone = bias.label === 'BULLISH' ? 'bull' : bias.label === 'BEARISH' ? 'bear' : 'neutral'
  return <div className={'bias-banner ' + tone}>
    <span className={'bias-pill ' + tone}>Crypto Bias: {bias.label} ({bias.score > 0 ? '+' : ''}{bias.score})</span>
    <span className="bias-text">Top-100 coins · day starts 12:00 AM IST</span>
    <span className="bias-comps muted small">{bias.components.map(c => <span key={c.key} className={c.points > 0 ? 'up' : c.points < 0 ? 'down' : ''} title={c.detail}>{c.label} {c.points > 0 ? '+1' : c.points < 0 ? '−1' : '0'}</span>)}</span>
  </div>
}

// Crypto Market Overview: market cap, volume, dominance, Fear & Greed, Altcoin Season.
function MarketOverview({ data }) {
  const g = data.global, fg = data.fear_greed, alt = data.altseason
  const fgTone = !fg ? '' : fg.value < 45 ? 'down' : fg.value > 55 ? 'up' : ''
  return <div className="crypto-market cm6">
    <div className="cm-card"><div className="cm-k">Total Market Cap</div><div className="cm-v">{fmtBig(g?.mcap)}</div><div className="cm-n">{pct(g?.mcap_change_24h)} <span className="muted">24h</span></div></div>
    <div className="cm-card" title="Sum of the 24h trading volume of the top 100 coins (CoinGecko's all-coin total is inflated by low-quality exchanges)"><div className="cm-k">24h Volume</div><div className="cm-v">{fmtBig(data.coins.reduce((t, c) => t + (c.volume || 0), 0))}</div><div className="cm-n muted">top 100 coins</div></div>
    <div className="cm-card"><div className="cm-k">Dominance</div><div className="cm-v">BTC {isNum(g?.btc_dom) ? g.btc_dom.toFixed(1) + '%' : '—'}</div><div className="cm-n muted">ETH {isNum(g?.eth_dom) ? g.eth_dom.toFixed(1) + '%' : '—'}</div></div>
    <div className="cm-card"><div className="cm-k">Fear &amp; Greed Index</div>
      <div className={'cm-v ' + fgTone}>{fg ? fg.value : '—'} <span className="cm-lab">{fg?.label}</span></div>
      <div className="meter fg"><span style={{ left: (fg?.value ?? 0) + '%' }} /></div>
      <div className="cm-n muted">{isNum(fg?.yesterday) ? `yesterday ${fg.yesterday}` : 'alternative.me'}</div></div>
    {(() => { const cs = data.coins.filter(c => isNum(c.from_high_1y)), nh = cs.filter(c => near52('high', c.from_high_1y, c.from_low_1y)).length, nl = cs.filter(c => near52('low', c.from_high_1y, c.from_low_1y)).length
      const btc = data.coins.find(c => c.symbol === 'BTC')
      return <div className="cm-card" title="Top-100 coins within 3% of their 52-week high / within 5% of their 52-week low (OKX daily candles)"><div className="cm-k">52-Week Range</div>
        <div className="cm-v"><span className="up">{nh}</span> <span className="cm-lab">near high</span> · <span className="down">{nl}</span> <span className="cm-lab">near low</span></div>
        <div className="cm-n muted">{btc && isNum(btc.from_high_1y) ? <>BTC {pct(btc.from_high_1y)} from its 52W high</> : `${cs.length} coins with a year of data`}</div></div> })()}
    <div className="cm-card"><div className="cm-k">Altcoin Season Index</div>
      <div className="cm-v">{alt ? alt.value : '—'} <span className="cm-lab">{alt?.label || 'calculating…'}</span></div>
      <div className="meter alt"><span style={{ left: (alt?.value ?? 0) + '%' }} /></div>
      <div className="cm-n muted" title="Share of the top-50 altcoins that beat Bitcoin over the last 90 days. 75+ = Altcoin Season, 25 or less = Bitcoin Season.">{alt ? `${Math.round(alt.value * alt.coins / 100)} of ${alt.coins} alts beat BTC (${alt.btc_90d > 0 ? '+' : ''}${alt.btc_90d}%) over 90 days` : 'top-50 alts vs BTC, 90 days'}</div></div>
  </div>
}

function Coins({ coins }) {
  const pick = useContext(CoinPickCtx)
  const [sort, setSort] = useState({ key: 'rank', dir: 'asc' })
  const [q, setQ] = useState('')
  const [f52, setF52] = useSessionState('crypto.coins52', 'all')  // 52W switch
  const rows = sortRows(coins.filter(c => (!q || c.symbol.includes(q.toUpperCase()) || (c.name || '').toLowerCase().includes(q.toLowerCase()) || c.category.toLowerCase().includes(q.toLowerCase())) && near52(f52, c.from_high_1y, c.from_low_1y))
    .map(c => { const r = move52(dayPct(c), c.from_high_1y, c.from_low_1y); return { ...c, r52: r, r52_rank: r ? r.rank : 9 } }), sort.key, sort.dir)
  const sp = { sort, setSort }
  return <>
    <div className="toolbar"><input className="search" placeholder="Search coin / category" value={q} onChange={e => setQ(e.target.value)} />
      <Seg value={f52} onChange={setF52} options={NEAR52_OPTS} /><CopyTv symbols={rows.map(c => c.symbol)} tv={s => 'OKX:' + s + 'USDT'} /></div>
    <div className="tbl-wrap panel trend-wrap"><table className="tbl">
      <thead><tr>
        <SortTh label="#" k="rank" {...sp} num defaultDir="asc" title="Rank by market cap (stablecoins, gold and fund tokens excluded)" />
        <SortTh label="Coin" k="symbol" {...sp} defaultDir="asc" />
        <SortTh label="Category" k="category" {...sp} defaultDir="asc" />
        <SortTh label="Price" k="price" {...sp} num />
        <SortTh label="Today %" k="pct_day" {...sp} num title="Change since 12:00 AM IST" />
        <SortTh label="24h %" k="pct_24h" {...sp} num />
        <SortTh label="Vol vs 5D" k="vol_5d" {...sp} num title="Last 24 hours' volume ÷ the average of the last 5 full days (OKX): 1× = normal, 1.5× or more = busy" />
        <SortTh label="From ATH %" k="from_ath" {...sp} num title="How far below the all-time high" />
        <SortTh label="52W read" k="r52_rank" {...sp} defaultDir="asc" title="Today's move vs the 52-week range" />
        <SortTh label="52W High" k="from_high_1y" {...sp} num title="Highest price of the last 52 weeks and how far below it the price is: (price − 52W high) ÷ 52W high × 100" />
        <SortTh label="52W Low" k="from_low_1y" {...sp} num defaultDir="asc" title="Lowest price of the last 52 weeks and how far above it the price is: (price − 52W low) ÷ 52W low × 100" />
        <SortTh label="Market Cap" k="market_cap" {...sp} num />
        <SortTh label="24h Volume" k="volume" {...sp} num />
      </tr></thead>
      <tbody>{rows.map(c => <tr key={c.symbol} {...rowOpen(pick, c)}>
        <td className="num muted">{c.rank}</td>
        <td><CoinLink c={c} /> <span className="muted small">{c.name}</span></td>
        <td className="muted">{c.category}</td>
        <td className="num">{fmtPx(c.price)}</td>
        <td className="num strong">{pct(c.pct_day)}</td><td className="num">{pct(c.pct_24h)}</td><CVol c={c} />
        <td className="num" title={isNum(c.ath) ? `ATH ${fmtPx(c.ath)} on ${c.ath_date}` : ''}>{bigPct(c.from_ath)}</td>
        <td className={c.r52 ? c.r52.tone + ' strong small' : 'muted'} title={c.r52?.tip}>{c.r52 ? c.r52.text : '—'}</td>
        <C52 c={c} />
        <td className="num">{fmtBig(c.market_cap)}</td><td className="num">{fmtBig(c.volume)}</td>
      </tr>)}</tbody>
    </table></div>
  </>
}

// Heatmap laid out like the stock Sector Heatmap: filter / sort / period bar, category tiles (click = its coins),
// then every coin as a tile. Periods: Today (since 12 AM IST), 24h, Weekly, Monthly, Yearly, 52W High / Low.
const CPCT = { day: c => dayPct(c), h24: c => c.pct_24h, week: c => c.pct_7d, month: c => c.pct_30d, year: c => c.pct_1y }
const CSCALE = { day: 1, h24: 1, week: 2.5, month: 5, year: 10 }  // same colour steps as the stock Sector Heatmap
const CWORD = { day: 'today', h24: '24h', week: '1 week', month: '1 month', year: '1 year' }
const pos52c = c => isNum(c.price) && isNum(c.high_1y) && isNum(c.low_1y) && c.high_1y > c.low_1y ? (c.price - c.low_1y) / (c.high_1y - c.low_1y) : null
// median, so one coin's freak move (e.g. a +2000% day) does not swing its whole category
const avg = v => { if (!v.length) return null; const a = [...v].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2 }
const sgn = v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—'
function Heatmap({ coins }) {
  const pick = useContext(CoinPickCtx)
  const [period, setPeriod] = useSessionState('chm.period', 'day')
  const [view, setView] = useSessionState('chm.view', 'all')
  const [sort, setSort] = useSessionState('chm.sort', 'desc')
  const [q, setQ] = useState('')
  const [cat, setCat] = useState(null)  // category open in its panel
  const isHl = period === 'hl'
  const val = c => isHl ? pos52c(c) : CPCT[period](c)
  const cats = useMemo(() => {
    const m = {}
    for (const c of coins) (m[c.category] ||= []).push(c)
    return Object.entries(m).map(([category, list]) => {
      const v = list.map(val).filter(isNum), d = list.map(dayPct).filter(isNum)
      const ranked = list.filter(c => isNum(CPCT[isHl ? 'day' : period](c))).sort((a, b) => CPCT[isHl ? 'day' : period](b) - CPCT[isHl ? 'day' : period](a))
      return { category, list, v: avg(v), h24: avg(list.map(c => c.pct_24h).filter(isNum)), up: d.filter(x => x > 0).length, down: d.filter(x => x < 0).length,
        best: ranked[0], worst: ranked.length > 1 ? ranked[ranked.length - 1] : null }
    })
  }, [coins, period])
  const byV = (a, b) => (b.v ?? -1e9) - (a.v ?? -1e9)
  let shown = cats.filter(c => !q || c.category.toLowerCase().includes(q.toLowerCase()) || c.list.some(x => x.symbol.includes(q.toUpperCase())))
  if (!isHl && view === 'pos') shown = shown.filter(c => c.v > 0)
  if (!isHl && view === 'neg') shown = shown.filter(c => c.v < 0)
  if (!isHl && view === 'gain') shown = [...shown].sort(byV).slice(0, 5)
  if (!isHl && view === 'lose') shown = [...shown].sort(byV).reverse().slice(0, 5)
  shown = sort === 'alpha' ? [...shown].sort((a, b) => a.category.localeCompare(b.category)) : [...shown].sort(byV)
  if (sort === 'asc') shown.reverse()
  const coinList = coins.filter(c => !q || c.symbol.includes(q.toUpperCase()) || (c.name || '').toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (val(b) ?? -1e9) - (val(a) ?? -1e9))
  const tone52 = p => isNum(p) ? heatClass((p - 0.5) * 4) : heatClass(null)
  const catPct = c => isHl ? <>{isNum(c.v) ? Math.round(c.v * 100) + '%' : '—'} <small className="keep">of 52W range</small></> : <>{sgn(c.v)} <small>{CWORD[period]}</small></>
  return <>
    <div className="toolbar">
      <input className="search" placeholder="Search category / coin" value={q} onChange={e => setQ(e.target.value)} />
      {!isHl && <Seg value={view} onChange={setView} options={[{ value: 'all', label: 'All' }, { value: 'pos', label: 'Positive', tone: 'up' }, { value: 'neg', label: 'Negative', tone: 'down' }, { value: 'gain', label: 'Top Gainers', tone: 'up' }, { value: 'lose', label: 'Top Losers', tone: 'down' }]} />}
      {!isHl && <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort categories">
        <option value="desc">% Change High → Low</option><option value="asc">% Change Low → High</option><option value="alpha">Alphabetical</option></select>}
      <Seg value={period} onChange={setPeriod} options={[{ value: 'day', label: 'Today', title: 'Since 12:00 AM IST' }, { value: 'h24', label: '24h', title: 'Last 24 hours' },
        { value: 'week', label: 'Weekly', title: 'vs the daily close 7 days ago' }, { value: 'month', label: 'Monthly', title: 'vs the daily close 30 days ago' },
        { value: 'year', label: 'Yearly', title: 'vs the daily close one year ago' }, { value: 'hl', label: '52W High / Low', title: 'Where each coin sits between its 52-week low and high' }]} />
    </div>
    <div className="heatmap">{shown.map(c => <div key={c.category} role="button" tabIndex={0} className={'tile ' + (isHl ? tone52(c.v) : heatClass(isNum(c.v) ? c.v / CSCALE[period] : null))}
      onClick={() => setCat(c.category)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setCat(c.category))} title={`${c.category} — click to see its coins`}>
      <div className="tile-head"><span className="tile-name">{c.category}</span><span className="tile-count">{c.list.length} coins</span></div>
      <div className="tile-mid"><div className="tile-val" title="Total market cap of the category">{fmtBig(c.list.reduce((a, x) => a + (x.market_cap || 0), 0))}</div><div className="tile-pct" title="Median of its coins">{catPct(c)}</div></div>
      {(c.best || c.worst) && <div className="tile-52">{c.best && <div>▲ {c.best.symbol} <b>{sgn(CPCT[isHl ? 'day' : period](c.best))}</b></div>}{c.worst && <div>▼ {c.worst.symbol} <b>{sgn(CPCT[isHl ? 'day' : period](c.worst))}</b></div>}</div>}
      <div className="tile-foot"><span>24h {sgn(c.h24)}</span><span title="Coins up / down today (since 12 AM IST)"><AdChips up={c.up} down={c.down} /></span></div>
    </div>)}</div>
    <h3 className="sub-h">All coins · {isHl ? 'nearest the 52-week high first' : CWORD[period]}</h3>
    <div className="heatmap coins">{coinList.map(c => { const v = val(c); return <div key={c.symbol} role="button" tabIndex={0}
      className={'tile ' + (isHl ? tone52(v) : heatClass(isNum(v) ? v / CSCALE[period] : null))} title={c.name + ' · click for details'}
      onClick={() => pick?.(c.symbol)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), pick?.(c.symbol))}>
      <div className="tile-head"><span className="tile-name">{c.symbol}</span><ChartBtn symbol={c.symbol} id={c.id} /></div>
      <div className="tile-mid"><div className="tile-val">{fmtPx(c.price)}</div>
        <div className="tile-pct">{isHl ? (isNum(c.from_high_1y) ? <>{sgn(v >= 0.5 ? c.from_high_1y : c.from_low_1y)} <small className="keep">{v >= 0.5 ? 'from high' : 'from low'}</small></> : '—') : <>{sgn(v)} <small>{CWORD[period]}</small></>}</div></div>
      {isNum(c.high_1y) && <div className="tile-52"><div>52W H {fmtPx(c.high_1y)} <b>{sgn(c.from_high_1y)}</b></div><div>52W L {fmtPx(c.low_1y)} <b>{sgn(c.from_low_1y)}</b></div></div>}
      <div className="tile-foot"><span>{period === 'h24' ? 'today ' + sgn(dayPct(c)) : '24h ' + sgn(c.pct_24h)}</span></div>
    </div> })}</div>
    <div className="legend">
      <span>Colour scale ({isHl ? 'place in the 52-week range' : CWORD[period]}):</span>
      {(isHl ? [['heat-dn-4', 'at the 52W low'], ['heat-dn-3', 'bottom 25%'], ['heat-dn-1', 'lower half'], ['heat-0', 'middle'], ['heat-up-1', 'upper half'], ['heat-up-3', 'top 25%'], ['heat-up-4', 'at the 52W high']]
        : (() => { const k = CSCALE[period], f = v => +(v * k).toFixed(2)
          return [['heat-dn-4', `≤ −${f(2)}%`], ['heat-dn-3', `−${f(1)} to −${f(2)}%`], ['heat-dn-2', `−${f(0.5)} to −${f(1)}%`], ['heat-dn-1', `−${f(0.1)} to −${f(0.5)}%`], ['heat-0', `±${f(0.1)}%`], ['heat-up-1', `+${f(0.1)} to +${f(0.5)}%`], ['heat-up-2', `+${f(0.5)} to +${f(1)}%`], ['heat-up-3', `+${f(1)} to +${f(2)}%`], ['heat-up-4', `≥ +${f(2)}%`]] })())
        .map(([c, l]) => <span key={c} className="legend-item"><i className={c} />{l}</span>)}
    </div>
    {cat && <CategoryDrawer name={cat} coins={cats.find(c => c.category === cat)?.list || []} onClose={() => setCat(null)} onPick={sym => { setCat(null); pick?.(sym) }} />}
  </>
}

// Category panel (like a sector's): breadth and every coin with Today / 24h / 1W / 1M / 1Y / 52W
function CategoryDrawer({ name, coins, onClose, onPick }) {
  const [sort, setSort] = useSessionState('chm.catSort', { key: 'pct_day', dir: 'desc' })
  const sp = { sort, setSort }
  const rows = sortRows(coins, sort.key, sort.dir)
  const d = coins.map(dayPct).filter(isNum), up = d.filter(x => x > 0).length, down = d.filter(x => x < 0).length
  return <Drawer open onClose={onClose} wide title={<span className="strong">{name} <span className="muted small">{coins.length} coins</span></span>}>
    <div className="breadth-stats">
      <div><div className="k">Up today</div><div className="big up">{up}</div></div>
      <div><div className="k">Down today</div><div className="big down">{down}</div></div>
      <div><div className="k">Median today</div><div className="big">{sgn(avg(d))}</div></div>
      <div><div className="k">Median 24h</div><div className="big">{sgn(avg(coins.map(c => c.pct_24h).filter(isNum)))}</div></div>
    </div>
    <div className="tbl-wrap sp-table"><table className="tbl compact">
      <thead><tr>
        <SortTh label="Coin" k="symbol" {...sp} defaultDir="asc" /><SortTh label="Price" k="price" {...sp} num />
        <SortTh label="Today %" k="pct_day" {...sp} num title="Since 12:00 AM IST" /><SortTh label="24h %" k="pct_24h" {...sp} num /><SortTh label="Vol vs 5D" k="vol_5d" {...sp} num title="Last 24 hours' volume ÷ the average of the last 5 full days (OKX): 1× = normal, 1.5× or more = busy" />
        <SortTh label="1W %" k="pct_7d" {...sp} num /><SortTh label="1M %" k="pct_30d" {...sp} num /><SortTh label="1Y %" k="pct_1y" {...sp} num />
        <SortTh label="52W High" k="from_high_1y" {...sp} num /><SortTh label="52W Low" k="from_low_1y" {...sp} num defaultDir="asc" />
        <SortTh label="Market Cap" k="market_cap" {...sp} num />
      </tr></thead>
      <tbody>{rows.map(c => <tr key={c.symbol} className="clickable" onClick={() => onPick(c.symbol)} title="Click for chart and details">
        <td><CoinLink c={c} /></td><td className="num">{fmtPx(c.price)}</td>
        {[c.pct_day, c.pct_24h].map((v, i) => <td key={i} className="num">{pct(v)}</td>)}<CVol c={c} />
        {[c.pct_7d, c.pct_30d, c.pct_1y].map((v, i) => <td key={i} className="num">{pct(v)}</td>)}
        <C52 c={c} /><td className="num">{fmtBig(c.market_cap)}</td>
      </tr>)}</tbody>
    </table></div>
    <p className="muted small">Click a coin for its details panel. Market data only, not a buy / sell recommendation.</p>
  </Drawer>
}

// Vol vs 5D cell for a coin
const CVol = ({ c }) => <td className={'num ' + (c.vol_5d >= 1.5 ? 'up strong' : 'muted')}>{isNum(c.vol_5d) ? c.vol_5d.toFixed(2) + '×' : '—'}</td>
// 52W High / Low cells for a coin (OKX 1-year daily candles; the live price folded in on the server)
const C52 = ({ c }) => <>
  <td className="num y52" title={isNum(c.high_1y) ? `52-week high ${fmtPx(c.high_1y)}${c.high_1y_date ? ' on ' + c.high_1y_date : ''}` : 'OKX daily history not available'}>{isNum(c.high_1y) ? <>{fmtPx(c.high_1y)} <span className={'num ' + toneOf(c.from_high_1y)}>{fmtPct(c.from_high_1y)}</span></> : <span className="muted">—</span>}</td>
  <td className="num y52" title={isNum(c.low_1y) ? `52-week low ${fmtPx(c.low_1y)}${c.low_1y_date ? ' on ' + c.low_1y_date : ''}` : 'OKX daily history not available'}>{isNum(c.low_1y) ? <>{fmtPx(c.low_1y)} <span className={'num ' + toneOf(c.from_low_1y)}>{fmtPct(c.from_low_1y)}</span></> : <span className="muted">—</span>}</td></>
const orbSignals = (coins, orm, side, holding, f52 = 'all') => coins.map(c => ({ ...c, o: c['orb' + orm] })).filter(c => c.o?.signal)
  .map(c => { const r = orb52(c.o.signal, c.from_high_1y, c.from_low_1y); return { ...c, signal: c.o.signal, time: c.o.time, dist: c.o.dist_pct, hold: c.o.holding, r52: r, r52_rank: r ? r.rank : 9 } })
  .filter(c => (side === 'all' || c.signal === side) && (!holding || c.hold) && near52(f52, c.from_high_1y, c.from_low_1y))

// Same layout as the stock ORB page: 15 Min / 1 Hour switch with signal counts, then the table.
function Orb({ coins, bias }) {
  const pick = useContext(CoinPickCtx)
  const [orm, setOrm] = useSessionState('corb.orm', 15)
  // Breakout / Breakdown follows the Crypto Bias until the user picks one by hand (kept for the visit).
  const [sidePick, setSidePick] = useSessionState('corb.side', null)
  const side = sidePick || (bias === 'BULLISH' ? 'BREAKOUT' : bias === 'BEARISH' ? 'BREAKDOWN' : 'all')
  const setSide = setSidePick
  const [holding, setHolding] = useState(true)
  const [f52, setF52] = useSessionState('corb.f52', 'all')
  const [sort, setSort] = useState({ key: 'time', dir: 'desc' })
  const shown = sortRows(orbSignals(coins, orm, side, holding, f52), sort.key, sort.dir, { rejected: c => c.o.rejected?.length || 0 })
  const sp = { sort, setSort }
  const pending = coins.some(c => c['orb' + orm] && !c['orb' + orm].complete)
  return <>
    <div className="crypto-orb-row"><div className="orb-switch" role="tablist" aria-label="Opening range">
      {[[15, '15 Min ORB', '12:00–12:15 AM'], [30, '30 Min ORB', '12:00–12:30 AM'], [60, '1 Hour ORB', '12:00–1:00 AM']].map(([v, label, range]) =>
        <button key={v} role="tab" aria-selected={orm === v} className={orm === v ? 'on' : ''} onClick={() => setOrm(v)}>
          {label} <small>{range} IST</small><span className="count">{orbSignals(coins, v, side, holding, f52).length}</span></button>)}
    </div></div>
    <p className="muted small qualify-line">Range = high / low from 12:00 AM IST for {orm === 15 ? '15 minutes' : orm === 30 ? '30 minutes' : '1 hour'} · signal = first 1-min candle closing beyond the range, confirmed by the next 1-min candle closing beyond the break candle’s close. Coins with OKX candles only.{pending ? ' Opening range still forming.' : ''}</p>
    <div className="toolbar">
      <Seg value={side} onChange={setSide} options={[{ value: 'all', label: 'All' }, { value: 'BREAKOUT', label: 'Breakout', tone: 'up' }, { value: 'BREAKDOWN', label: 'Breakdown', tone: 'down' }]} />
      <label className="check-label"><input type="checkbox" checked={holding} onChange={e => setHolding(e.target.checked)} />Still beyond range</label>
      <Seg value={f52} onChange={setF52} options={NEAR52_OPTS} />
      <span className="muted small">{shown.length} signals</span>
      <CopyTv symbols={shown.map(c => c.symbol)} tv={s => 'OKX:' + s + 'USDT'} />
    </div>
    <div className="tbl-wrap panel trend-wrap"><table className="tbl">
      <thead><tr>
        <SortTh label="#" k="rank" {...sp} num defaultDir="asc" /><SortTh label="Coin" k="symbol" {...sp} defaultDir="asc" /><SortTh label="Category" k="category" {...sp} defaultDir="asc" />
        <SortTh label="Signal" k="signal" {...sp} defaultDir="asc" /><SortTh label="52W read" k="r52_rank" {...sp} defaultDir="asc" title="The signal vs the 52-week range: a breakout near the 52W high or a breakdown near the 52W low is also a 1-year extreme" /><SortTh label="Price" k="price" {...sp} num /><SortTh label="Vol vs 5D" k="vol_5d" {...sp} num title="Last 24 hours' volume ÷ the average of the last 5 full days (OKX): 1× = normal, 1.5× or more = busy" />
        <SortTh label="OR High" k="o.high" {...sp} num /><SortTh label="OR Low" k="o.low" {...sp} num /><SortTh label="Break Candle" k="o.break_candle" {...sp} num /><SortTh label="Break Close" k="o.break_close" {...sp} num /><SortTh label="1-min Close" k="o.confirm_close" {...sp} num />
        <SortTh label="Signal Time" k="time" {...sp} /><SortTh label="Dist ORB %" k="dist" {...sp} num /><SortTh label="Rejected" k="rejected" {...sp} num title="Breaks whose 1-min confirmation failed" />
        <SortTh label="52W High" k="from_high_1y" {...sp} num title="Highest price of the last 52 weeks and how far below it the price is" /><SortTh label="52W Low" k="from_low_1y" {...sp} num defaultDir="asc" title="Lowest price of the last 52 weeks and how far above it the price is" />
      </tr></thead>
      <tbody>{shown.map(c => <tr key={c.symbol} {...rowOpen(pick, c)}>
        <td className="num muted">{c.rank}</td><td><CoinLink c={c} /></td><td className="muted">{c.category}</td>
        <td><span className={'sig ' + (c.signal === 'BREAKOUT' ? 'up' : 'down')}>{c.signal}</span></td>
        <td className={c.r52 ? c.r52.tone + ' strong small' : 'muted'} title={c.r52?.tip}>{c.r52 ? c.r52.text : '—'}</td>
        <td className="num">{fmtPx(c.price)}</td><CVol c={c} /><td className="num">{fmtPx(c.o.high)}</td><td className="num">{fmtPx(c.o.low)}</td>
        <td className="num">{hhmm12(c.o.break_candle)}</td><td className="num">{fmtPx(c.o.break_close)}</td><td className="num">{fmtPx(c.o.confirm_close)}</td>
        <td className="num strong">{hhmm12(c.time)}</td><td className="num">{pct(c.dist)}</td><td className="num muted">{c.o.rejected?.length || 0}</td><C52 c={c} />
      </tr>)}</tbody>
    </table>{!shown.length && <Empty>No ORB signals match{holding ? ' (untick “Still beyond range” to include signals that have reversed)' : ''}.</Empty>}</div>
  </>
}

// Top Movers across the top 100 coins (whatever the Show filter), laid out like the stock
// Overview's Top Movers: gainers, losers and high volume (24h volume / market cap = turnover).
const R52 = { '▲': 1, '▼': -1 }  // 52W read columns: up reads first, then down, blanks last
const read52 = x => x ? R52[x.text[0]] ?? 0 : null
function MoversPanel({ title, rows: list, val, note }) {
  const pick = useContext(CoinPickCtx)
  const sp = useSort(), rows = sortRows(list, sp.sort.key, sp.sort.dir, { chg: val, read: c => read52(move52(val(c), c.from_high_1y, c.from_low_1y)) })
  return <div className="panel">
    <div className="panel-head"><h3>{title}</h3>{note && <span className="muted small">{note}</span>}<CopyTv symbols={rows.map(c => c.symbol)} label="Copy" tv={s => 'OKX:' + s + 'USDT'} /></div>
    <div className="tbl-wrap"><table className="tbl compact">
      <thead><tr><SortTh label="Coin" k="symbol" {...sp} defaultDir="asc" /><SortTh label="Category" k="category" {...sp} defaultDir="asc" /><SortTh label="Price" k="price" {...sp} num /><SortTh label="Chg %" k="chg" {...sp} num /><SortTh label="Vol vs 5D" k="vol_5d" {...sp} num title="Last 24 hours' volume ÷ the average of the last 5 full days (OKX): 1× = normal, 1.5× or more = busy" /><SortTh label="52W read" k="read" {...sp} title="The move vs the 52-week range" /><SortTh label="Volume" k="volume" {...sp} num hideM />
        <SortTh label="Vol / MCap" k="turnover" {...sp} num hideM title="24h volume ÷ market cap: how much of the coin changed hands in a day" />
        <SortTh label="52W High" k="from_high_1y" {...sp} num title="Highest price of the last 52 weeks and how far below it the price is" /><SortTh label="52W Low" k="from_low_1y" {...sp} num defaultDir="asc" title="Lowest price of the last 52 weeks and how far above it the price is" /></tr></thead>
      <tbody>{rows.length ? rows.map(c => <tr key={c.symbol} {...rowOpen(pick, c)}>
        <td><CoinLink c={c} /></td><td className="muted">{c.category}</td>
        <td className="num">{fmtPx(c.price)}</td><td className="num">{pct(val(c))}</td><CVol c={c} />
        {(r => <td className={r ? r.tone + ' strong small' : 'muted'} title={r?.tip}>{r ? r.text : '—'}</td>)(move52(val(c), c.from_high_1y, c.from_low_1y))}
        <td className="num hide-m">{fmtBig(c.volume)}</td>
        <td className={'num hide-m ' + (c.turnover >= 0.2 ? 'strong' : '')}>{isNum(c.turnover) ? (c.turnover * 100).toFixed(1) + '%' : '—'}</td>
        <C52 c={c} />
      </tr>) : <tr><td colSpan="10" className="muted">N/A</td></tr>}</tbody>
    </table></div>
  </div>
}

function Movers({ coins }) {
  const [basis, setBasis] = useSessionState('crypto.movers', 'day')
  const [f52, setF52] = useSessionState('crypto.movers52', 'all')  // 52W switch: all / near the 52W high / near the 52W low
  const val = c => basis === 'day' ? dayPct(c) : c.pct_24h
  const rows = coins.filter(c => near52(f52, c.from_high_1y, c.from_low_1y)).map(c => ({ ...c, turnover: c.volume && c.market_cap ? c.volume / c.market_cap : null }))
  const byChg = rows.filter(c => isNum(val(c))).sort((a, b) => val(b) - val(a))
  const byVol = rows.filter(c => isNum(c.turnover)).sort((a, b) => b.turnover - a.turnover)
  return <Section className="crypto-movers" title="Top Movers" subtitle={`Top 100 coins · ${basis === 'day' ? 'change since 12:00 AM IST' : 'change over the last 24 hours'}`}
    right={<><Seg value={f52} onChange={setF52} options={NEAR52_OPTS} /><Seg value={basis} onChange={setBasis} options={[{ value: 'day', label: 'Today' }, { value: '24h', label: 'Last 24h' }]} /></>}>
    <div className="movers">
      <MoversPanel title="Top 10 Gainers" rows={byChg.filter(c => val(c) > 0).slice(0, 10)} val={val} />
      <MoversPanel title="Top 10 Losers" rows={byChg.filter(c => val(c) < 0).reverse().slice(0, 10)} val={val} />
      <MoversPanel title="High Volume" rows={byVol.slice(0, 10)} val={val} note="ranked by 24h volume ÷ market cap" />
    </div>
  </Section>
}

const TABS = [['overview', 'Market Overview'], ['heatmap', 'Heatmap'], ['movers', 'Top Movers'], ['trend', 'Trending'], ['orb', 'ORB'], ['options', 'Options'],
  ['chart', 'Live Chart'], ['cgtrend', 'CoinGecko Trending'], ['pools', 'DEX Pools']]

export default function Crypto({ crypto }) {
  const [tab, setTab] = useSessionState('crypto.tab', 'overview')
  // Market Overview opens on the Top 5; switching to another tab widens to the Top 100 so its
  // scan shows every coin. The Show buttons still change it by hand on any tab.
  const [top, setTop] = useSessionState('crypto.top', tab === 'overview' ? 5 : 100)
  const openTab = v => { if (v !== tab) { setTab(v); if (v !== 'chart') setTop(v === 'overview' ? 5 : 100) } }  // Live Chart keeps the Top N (its coin list)
  const openChart = (symbol, id) => { setSessionValue('clive.sym', symbol); setSessionValue('clive.id', id || ''); openTab('chart'); window.scrollTo({ top: 0 }) }
  const base = useTrendSettings('ctrend')
  // Trending: Bullish / Bearish follows the Crypto Bias until the user picks one by hand.
  const [dirManual, setDirManual] = useSessionState('ctrend.dirManual', false)
  const biasLabel = crypto.data?.bias?.label
  const biasDir = biasLabel === 'BEARISH' ? 'bear' : biasLabel === 'BULLISH' ? 'bull' : null
  const settings = { ...base, dir: !dirManual && biasDir ? biasDir : base.dir, setDir: v => { setDirManual(true); base.setDir(v) } }
  const data = crypto.data
  const coins = useMemo(() => (data?.coins || []).filter(c => c.rank <= top), [data, top])
  const cyc = data?.cycle
  const [coinSym, setCoinSym] = useState(null)  // coin open in the details panel
  return <ChartCtx.Provider value={openChart}><CoinPickCtx.Provider value={setCoinSym}><div className="trend-page crypto-page">
    <div className="page-title"><h1>Crypto</h1>
      <span className="muted small">{data ? `Top 100 coins by market cap · prices in USD · day starts 12:00 AM IST · updated ${istTime(data.fetched_at)} IST` : 'Loading…'}
        {cyc?.state === 'running' ? ` · scanning candles ${cyc.done}/${cyc.total}` : ''}</span></div>
    {!data ? <Empty>{crypto.error || 'Loading crypto data…'}</Empty> : <>
      <Bias bias={data.bias} />
      <MarketOverview data={data} />
      <div className="toolbar crypto-top">
        <span className="muted small">Show</span>
        <Seg value={top} onChange={setTop} options={[5, 20, 50, 100].map(n => ({ value: n, label: `Top ${n}` }))} />
        <span className="muted small">coins by market cap</span>
      </div>
      <div className="orb-switch learn-cats scan-tabs" role="tablist" aria-label="Crypto">
        {TABS.map(([v, l]) => <button key={v} role="tab" aria-selected={tab === v} className={tab === v ? 'on' : ''} onClick={() => openTab(v)}>{l}</button>)}
      </div>
      {tab === 'overview' && <><Coins coins={coins} />{top === 5 && <Movers coins={data.coins} />}</>}
      {tab === 'movers' && <Movers coins={data.coins} />}
      {tab === 'heatmap' && <Heatmap coins={coins} />}
      {tab === 'trend' && (coins.some(c => c.tf15) ? <Trend trend={{ data: { rows: coins.filter(c => c.tf15) } }} settings={settings} prefix="ctrend" link={c => <CoinLink c={c} />} fmtLtp={fmtPx} noun="coin" either onPick={c => setCoinSym(c.symbol)} picked={coinSym} />
        : <Empty>Loading candles for the indicator scan… ({cyc?.done || 0}/{cyc?.total || '…'})</Empty>)}
      {tab === 'orb' && <Orb coins={coins} bias={biasLabel} />}
      {tab === 'options' && <CryptoOptions bias={data.bias} coins={data.coins} />}
      {tab === 'chart' && <LiveChart coins={coins} allCoins={data.coins} bias={biasLabel} />}
      {tab === 'cgtrend' && <CgTrending coins={data.coins} />}
      {tab === 'pools' && <Pools />}
      <PageNote>Crypto trades 24×7; “today” runs from 12:00 AM IST. Prices: OKX (USDT ≈ USD), or CoinGecko for coins OKX doesn’t list (those have no Trending / ORB data). Market cap, ATH / ATL, dominance: CoinGecko · Fear &amp; Greed: alternative.me. Market data only, not a buy/sell recommendation.</PageNote>
    </>}
    {coinSym && data && <CoinDrawer c={data.coins.find(x => x.symbol === coinSym)} onClose={() => setCoinSym(null)} onChart={() => { const c = data.coins.find(x => x.symbol === coinSym); setCoinSym(null); openChart(coinSym, c?.id) }} />}
  </div></CoinPickCtx.Provider></ChartCtx.Provider>
}

// ---- Coin details panel (opened from any coin row): facts, today's 15-min chart with the opening ranges ----
const hm12 = t => { if (!t) return '—'; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
function CoinChart({ c }) {
  const [d, setD] = useState(null), [err, setErr] = useState('')
  useEffect(() => {
    let alive = true
    const load = () => api(`/api/crypto/candles?symbol=${encodeURIComponent(c.symbol)}&tf=15m&id=${encodeURIComponent(c.id || '')}`).then(x => alive && (setD(x), setErr(''))).catch(e => alive && setErr(e.message))
    load(); const t = setInterval(load, 30000)
    return () => { alive = false; clearInterval(t) }
  }, [c.symbol])
  if (err) return <div className="alert">{err}</div>
  if (!d) return <Empty>Loading candles…</Empty>
  // today since 12:00 AM IST (IST = UTC + 5:30)
  const now = Date.now(), ist = now + 19800000, start = ist - (ist % 86400000) - 19800000
  let cs = (d.candles || []).filter(k => k.t >= start)
  if (cs.length < 8) cs = (d.candles || []).slice(-48)
  if (!cs.length) return <Empty>No candles.</Empty>
  const W = 720, H = 240, P = 8, o15 = c.orb15, o60 = c.orb60
  const lv = [...cs.flatMap(k => [k.h, k.l]), ...[o15?.high, o15?.low, o60?.high, o60?.low].filter(isNum)]
  const hi = Math.max(...lv), lo = Math.min(...lv), y = v => P + (hi - v) / (hi - lo || 1) * (H - 2 * P)
  const bw = (W - 2 * P) / cs.length, x = i => P + i * bw + bw / 2
  const band = (o, cls) => o && isNum(o.high) && <rect className={cls} x={P} width={W - 2 * P} y={y(o.high)} height={Math.max(1, y(o.low) - y(o.high))} />
  return <div className="coin-chart"><svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${c.symbol} 15-minute candles today`}>
    {band(o60, 'cc-or60')}{band(o15, 'cc-or15')}
    {cs.map((k, i) => <g key={k.t} className={k.c >= k.o ? 'up' : 'down'}>
      <line x1={x(i)} x2={x(i)} y1={y(k.h)} y2={y(k.l)} />
      <rect x={x(i) - bw * 0.35} width={bw * 0.7} y={y(Math.max(k.o, k.c))} height={Math.max(1, Math.abs(y(k.o) - y(k.c)))} /></g>)}
    {isNum(c.price) && <line className="cc-last" x1={P} x2={W - P} y1={y(c.price)} y2={y(c.price)} />}
  </svg><div className="muted small">15-minute candles since 12:00 AM IST · shaded: pink = 15 Min opening range, light blue = 1 Hour opening range · dashed = live price</div></div>
}

function CoinDrawer({ c, onClose, onChart }) {
  if (!c) return null
  const orb = (o, label) => [[`ORB ${label}`, o?.signal ? <span className={'sig ' + (o.signal === 'BREAKOUT' ? 'up' : 'down')}>{o.signal} {hm12(o.time)}</span> : <span className="muted">{o ? (o.complete ? 'No signal' : 'Range forming') : 'N/A'}</span>],
    [`OR ${label} High / Low`, o && isNum(o.high) ? `${fmtPx(o.high)} / ${fmtPx(o.low)}` : 'N/A']]
  const t = c.tf15 || {}
  const p52 = (lvl, v, date) => isNum(lvl) ? <span title={date ? 'on ' + date : ''}>{fmtPx(lvl)} <span className={toneOf(v)}>({fmtPct(v)})</span></span> : 'N/A'
  const facts = [
    ['Category', c.category], ['Rank (market cap)', c.rank ? '#' + c.rank : 'N/A'],
    ['Price', fmtPx(c.price)], ['Today % (since 12 AM IST)', pct(c.pct_day)],
    ['24h %', pct(c.pct_24h)], ['Day Open (12 AM IST)', isNum(c.day_open) ? fmtPx(c.day_open) : 'N/A'],
    ['Market Cap', fmtBig(c.market_cap)], ['24h Volume', fmtBig(c.volume)],
    ['52W High', p52(c.high_1y, c.from_high_1y, c.high_1y_date)], ['52W Low', p52(c.low_1y, c.from_low_1y, c.low_1y_date)],
    ['All-time High', isNum(c.ath) ? <span title={c.ath_date ? 'on ' + c.ath_date : ''}>{fmtPx(c.ath)} <span className={toneOf(c.from_ath)}>({fmtPct(c.from_ath)})</span></span> : 'N/A'], ['ATH Date', c.ath_date || 'N/A'],
    ...orb(c.orb15, '15 Min'), ...orb(c.orb30, '30 Min'), ...orb(c.orb60, '1 Hour'),
    ['RSI (15 min)', isNum(t.rsi) ? t.rsi.toFixed(1) : 'N/A'], ['ADX (15 min)', isNum(t.adx) ? t.adx.toFixed(1) : 'N/A'],
    ['Supertrend (15 min)', t.st_dir ? <span className={t.st_dir > 0 ? 'up' : 'down'}>{t.st_dir > 0 ? 'Up' : 'Down'}</span> : 'N/A'], ['VWAP (today)', isNum(t.vwap) ? fmtPx(t.vwap) : 'N/A'],
  ]
  return <Drawer open onClose={onClose} wide title={<span><CoinLink c={c} /> <span className="muted small">{c.name}</span></span>}>
    <div className="facts-grid">{facts.map(([k, v]) => <div key={k}><div className="k">{k}</div><div className="v">{v}</div></div>)}</div>
    <h4>Today on 15-minute candles</h4>
    {c.okx ? <CoinChart c={c} /> : <div className="muted small">{c.symbol} is not on OKX, so there is no intraday chart here (open the Live Chart for CoinGecko prices).</div>}
    <div className="toolbar"><a className="btn primary" href={tvCrypto(c.symbol)} target="_blank" rel="noopener noreferrer">Open TradingView ↗</a>
      <button className="btn" onClick={onChart}>Open in Live Chart</button></div>
    <p className="muted small">Market data only, not a buy / sell recommendation.</p>
  </Drawer>
}
