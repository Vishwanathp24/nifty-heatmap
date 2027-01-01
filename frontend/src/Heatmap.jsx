import React, { useContext, useEffect, useMemo, useState } from 'react'
import { AdChips, BreadthBar, ChartIcon, CopyTv, Drawer, Empty, IndexLink, IxTag, MomFilter, Pct, Seg, SortTh, StockLink, TopFilter, TopMoversCtx, topRows, VolCtx, VolTd, VolTh, Y52Td, Y52Th } from './components.jsx'
import { SectorMulti, StockDrawer } from './Scanner.jsx'
import AllStocks, { Etfs } from './AllStocks.jsx'
import { OiCard, PcrCard } from './Pcr.jsx'
import { BreadthPanel } from './Overview.jsx'
import { api, fmtNum, fmtPct, fmtRatio, fmtSigned, fmtVol, heatClass, isNum, istTime, sortRows, tone, usePoll, useSessionState } from './lib.js'

const PCT_KEY = { open: 'pct_open', prev: 'pct_prev', week: 'pct_week', month: 'pct_month', year: 'pct_year' }
const pctOf = (s, basis) => s.quote?.[PCT_KEY[basis]]
// 52W High / Low view: where the level sits in its 52-week range (0 = at the low, 1 = at the high)
const pos52 = q => isNum(q?.ltp) && isNum(q?.high52) && isNum(q?.low52) && q.high52 > q.low52 ? (q.ltp - q.low52) / (q.high52 - q.low52) : null
const NEAR_HIGH = 3, NEAR_LOW = 5  // within 3% below the 52W high / 5% above the 52W low counts as "near"
// Reversal read for a stock or sector: near an extreme and moving away from it today
export function rev52(fromHigh, fromLow, chg) {
  const nh = isNum(fromHigh) && fromHigh >= -NEAR_HIGH, nl = isNum(fromLow) && fromLow <= NEAR_LOW
  if (nl && chg > 0) return { k: 'bounce', tone: 'up', text: '▲ Bouncing from 52W low', rank: 1 }
  if (nh && chg < 0) return { k: 'turn', tone: 'down', text: '▼ Turning from 52W high', rank: 2 }
  if (nh) return { k: 'high', tone: 'up', text: '▲ At / near 52W high', rank: 3 }
  if (nl) return { k: 'low', tone: 'down', text: '▼ At / near 52W low', rank: 4 }
  return null
}
// Daily / Weekly / Monthly heatmap: weekly and monthly moves are larger, so the colour bands widen
// (weekly ×2.5, monthly ×5, yearly ×10) to keep the tiles readable.
const SCALE = { open: 1, prev: 1, week: 2.5, month: 5, year: 10 }
const BASIS_WORD = { open: 'vs open', prev: 'vs prev', week: '1 week', month: '1 month', year: '1 year' }
// % from the 1-year high / low: big moves read better as whole numbers with commas.
const PctFar = ({ v }) => <span className={'num ' + tone(v)}>{(v > 0 ? '+' : '') + (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-IN') : v.toFixed(2)) + '%'}</span>

// Live constituents straight from NSE for this index (refreshed every 10 s while open).
function useSectorStocks(symbol) {
  const [state, setState] = useState({ data: null, error: null, at: null })
  useEffect(() => {
    let alive = true
    setState({ data: null, error: null, at: null })
    const load = () => api('/api/sector?symbol=' + encodeURIComponent(symbol))
      .then(d => alive && setState({ data: d, error: null, at: new Date() }))
      .catch(e => alive && setState(s => ({ ...s, error: e.message })))
    load()
    const t = setInterval(load, 10000)
    return () => { alive = false; clearInterval(t) }
  }, [symbol])
  return state
}

// Sector Rotation drawer: each stock's daily % change for the last 30 sessions (today first).
const dayHead = d => { const t = new Date(d + 'T00:00:00'); return isNaN(t) ? d : t.getDate() + ' ' + t.toLocaleString('en-IN', { month: 'short' }) }
function DailyGrid({ rows, sp }) {
  const dates = [...new Set(rows.flatMap(s => Object.keys(s.daily || {})))].sort().reverse().slice(0, 30)
  if (!dates.length) return <div className="muted small">Loading 30-day history…</div>
  return <>
    <h4 className="h-copy">Daily % change · last {dates.length} sessions <span className="muted small">newest first · scroll sideways for older days · each cell = that day's close vs the day before</span><CopyTv symbols={rows.map(s => s.symbol)} /></h4>
    <div className="tbl-wrap d30-wrap"><table className="tbl compact d30">
      <thead><tr><SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" /><SortTh label="1D %" k="pct_prev" {...sp} num title="Today vs previous close" /><VolTh sp={sp} /><SortTh label="1W %" k="pct_1w" {...sp} num title="Price vs the close 1 week ago" /><SortTh label="1M %" k="pct_30d" {...sp} num title="Price vs the close 30 days ago" /><Y52Th sp={sp} />{dates.map(d => <SortTh key={d} label={dayHead(d)} k={'daily.' + d} {...sp} num />)}</tr></thead>
      <tbody>{rows.map(s => <tr key={s.symbol}>
        <td><StockLink symbol={s.symbol} company={s.company} className="strong" /></td>
        <td className="num"><Pct v={s.pct_prev} /></td><VolTd symbol={s.symbol} />
        {[s.pct_1w, s.pct_30d].map((v, i) => <td key={i} className="num">{isNum(v) ? <Pct v={v} /> : '—'}</td>)}
        <Y52Td s={s} />
        {dates.map(d => { const v = s.daily?.[d]; return <td key={d} className={'num ' + (isNum(v) ? heatClass(v) : '')}>{isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(1) : '—'}</td> })}
      </tr>)}</tbody>
    </table></div>
  </>
}

function SectorPanel({ sector, basis, selected, toggle, from30, hl }) {
  const live = useSectorStocks(sector.symbol)
  const members = live.data?.stocks || []
  const key = basis === 'open' ? 'pct_open' : 'pct_prev'
  const byChg = members.filter(s => isNum(s[key])).sort((a, b) => b[key] - a[key])
  const haveRatio = members.some(s => isNum(s.vol_ratio))
  const byVol = [...members].sort((a, b) => haveRatio ? (b.vol_ratio ?? -1) - (a.vol_ratio ?? -1) : (b.volume ?? 0) - (a.volume ?? 0))
  const b = live.data?.breadth || { up: 0, down: 0, unchanged: 0, total: 0 }
  const breadthPct = b.total ? Math.round(b.up / b.total * 100) : null
  const q = sector.quote
  const isSel = selected.includes(sector.symbol)
  const [sort, setSort] = useSessionState('hm.panelSort', { key: key, dir: 'desc' })
  // Opened from Sector Rotation: sort by the 30-day move first
  useEffect(() => { if (from30) setSort({ key: 'pct_30d', dir: 'desc' }) }, [from30, sector.symbol])
  // Opened from the 52W High / Low view: reversal candidates first
  const [revOnly, setRevOnly] = useSessionState('hm.revOnly', false)
  const withRev = members.map(s => { const r = rev52(s.pct_y_high, s.pct_y_low, s.pct_prev); return { ...s, rev: r, rev_rank: r ? r.rank : 9 } })
  useEffect(() => { if (hl) setSort({ key: 'rev_rank', dir: 'asc' }) }, [hl, sector.symbol])
  const all = sortRows(withRev.filter(s => !(hl && revOnly) || (s.rev && (s.rev.k === 'bounce' || s.rev.k === 'turn'))), sort.key, sort.dir)
  const sp = { sort, setSort }
  const list = (rows, title) => <div className="mini-list">
    <h4>{title}</h4>
    {rows.length ? rows.map(s => <div className="mini-row" key={s.symbol}>
      <StockLink symbol={s.symbol} company={s.company} className="strong" /><span />
      <Pct v={s[key]} />
    </div>) : <div className="muted small">N/A</div>}
  </div>
  return <div className="sector-panel">
    <div className="sp-top">
      <div>
        <div className="k">Sector Index</div>
        <div className="sp-name"><IndexLink name={sector.symbol} /></div>
        <div className="sp-val">{fmtNum(q?.ltp)} <Pct v={q?.pct_open} /> <span className="muted small">vs open</span> · <Pct v={q?.pct_prev} /> <span className="muted small">vs prev close</span></div>
      </div>
      <button className={'btn sm ' + (isSel ? 'primary' : '')} onClick={() => toggle(sector.symbol)}>{isSel ? '✓ Selected for scanner' : 'Select for scanner'}</button>
    </div>
    <div className="breadth-stats">
      <div><div className="k">Advancing</div><div className="big up">{b.up}</div></div>
      <div><div className="k">Declining</div><div className="big down">{b.down}</div></div>
      <div><div className="k">Unchanged</div><div className="big flat">{b.unchanged}</div></div>
      <div><div className="k">Sector Breadth</div><div className="big">{isNum(breadthPct) ? breadthPct + '%' : 'N/A'}</div></div>
    </div>
    <BreadthBar up={b.up} down={b.down} unchanged={b.unchanged} />
    <p className="muted small">Constituent advance/decline vs today's open ({b.total} stocks with live quotes). A strong index move with weak breadth means a few heavyweights are carrying it.</p>
    {live.error && <div className="alert">{live.error}{live.data ? ' — showing last data' : ''}</div>}
    {!live.data && !live.error && <div className="muted small">Loading constituents from NSE…</div>}
    {from30 && <DailyGrid rows={all} sp={sp} />}
    {!from30 && <>
    <h4 className="h-copy">All stocks in {sector.label} <span className="muted small">{members.length} · live from NSE{live.at ? ' · ' + istTime(live.at) : ''} · click a symbol to open TradingView</span><CopyTv symbols={all.map(s => s.symbol)} />{hl && <label className="check-label small"><input type="checkbox" checked={revOnly} onChange={e => setRevOnly(e.target.checked)} />Only reversal candidates</label>}</h4>
    <div className="tbl-wrap sp-table"><table className="tbl compact">
      <thead><tr>
        <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
        {hl && <SortTh label="52W read" k="rev_rank" {...sp} defaultDir="asc" title="▲ Bouncing from 52W low = within 5% of its 52-week low and up today; ▼ Turning from 52W high = within 3% of its 52-week high and down today" />}
        <SortTh label="LTP" k="ltp" {...sp} num />
        <SortTh label="1D %" k="pct_prev" {...sp} num title="Change vs previous close" />
        <VolTh sp={sp} />
        <SortTh label="1W %" k="pct_1w" {...sp} num title="Price vs the close 1 week ago" />
        <SortTh label="1M %" k="pct_30d" {...sp} num title="Price vs the close 30 days ago" />
        <SortTh label="Open" k="open" {...sp} num title="Today's open price" />
        <SortTh label="Volume" k="volume" {...sp} num />
        <SortTh label="52W High" k="y_high" {...sp} num title="Highest price of the last 1 year (52 weeks, split / bonus adjusted, includes today)" />
        <SortTh label="From 52W High" k="pct_y_high" {...sp} num title="% below the highest price of the last 1 year (52 weeks, split / bonus adjusted; hover a value for the level)" />
        <SortTh label="52W Low" k="y_low" {...sp} num title="Lowest price of the last 1 year (52 weeks, split / bonus adjusted, includes today)" />
        <SortTh label="From 52W Low" k="pct_y_low" {...sp} num title="% above the lowest price of the last 1 year (52 weeks, split / bonus adjusted; hover a value for the level)" />
      </tr></thead>
      <tbody>{all.map(s => <tr key={s.symbol}>
        <td><StockLink symbol={s.symbol} company={s.company} className="strong" /></td>
        {hl && <td className={s.rev ? s.rev.tone + ' strong small' : 'muted'}>{s.rev ? s.rev.text : '—'}</td>}
        <td className="num">{fmtNum(s.ltp)}</td><td className="num"><Pct v={s.pct_prev} /></td><VolTd symbol={s.symbol} />
        {[s.pct_1w, s.pct_30d].map((v, i) => <td key={i} className="num">{isNum(v) ? <Pct v={v} /> : <span className="muted">…</span>}</td>)}
        <td className="num">{fmtNum(s.open)}</td><td className="num">{fmtVol(s.volume)}</td>
        <td className="num">{isNum(s.y_high) ? fmtNum(s.y_high) : <span className="muted">…</span>}</td>
        <td className="num" title={isNum(s.y_high) ? '1-year high ' + fmtNum(s.y_high) : 'Loading history…'}>{isNum(s.pct_y_high) ? <PctFar v={s.pct_y_high} /> : <span className="muted">…</span>}</td>
        <td className="num">{isNum(s.y_low) ? fmtNum(s.y_low) : <span className="muted">…</span>}</td>
        <td className="num" title={isNum(s.y_low) ? '1-year low ' + fmtNum(s.y_low) : 'Loading history…'}>{isNum(s.pct_y_low) ? <PctFar v={s.pct_y_low} /> : <span className="muted">…</span>}</td></tr>)}</tbody>
    </table></div>
    </>}
    <div className="sp-lists">
      {list(byChg.filter(s => s[key] > 0).slice(0, 3), 'Top 3 Gainers')}
      {list(byChg.filter(s => s[key] < 0).slice(-3).reverse(), 'Top 3 Losers')}
      <div className="mini-list">
        <h4 title={haveRatio ? members.find(s => isNum(s.vol_ratio))?.vol_basis : 'raw volume (no volume baseline yet)'}>Highest Volume</h4>
        {byVol.slice(0, 3).map(s => <div className="mini-row" key={s.symbol}>
          <StockLink symbol={s.symbol} company={s.company} className="strong" /><span className="muted small">{fmtVol(s.volume)}</span><span className="num">{fmtRatio(s.vol_ratio)}</span>
        </div>)}
      </div>
    </div>
  </div>
}

// Top 20 F&O gainers / losers by % change vs previous close (same basis as NSE's
// "Top Gainers / Losers" page), from the F&O quotes polled every 10 s.
// Top 20: 1W / 1M % from the stocks' recent daily closes (cached on the server) and today's price.
const isoShift = (iso, days) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - days); return t.toISOString().slice(0, 10) }
const pctCh = (a, b) => a && b ? +((a - b) / b * 100).toFixed(2) : null
function weekMonth(closes, ltp, session) {
  const hist = (closes || []).filter(([d]) => !session || d < session)
  if (!hist.length || !session) return {}
  const before = days => { const cut = isoShift(session, days); const r = hist.filter(([d]) => d <= cut); return r.length ? r[r.length - 1][1] : null }
  return { w: pctCh(ltp, before(7)), m: pctCh(ltp, before(30)) }
}

// "Between min and max %" range boxes, shared by Top 20 Gainers / Losers, Banking Stocks and Volume Gainers
export const rng = r => { const [a, b] = r.map(v => Math.abs(parseFloat(v))); return { lo: isNum(a) ? a : null, hi: isNum(b) ? b : null, on: isNum(a) || isNum(b) } }
export const inR = (x, { lo, hi }) => (lo == null || x >= Math.min(lo, hi ?? lo)) && (hi == null || x <= Math.max(hi, lo ?? hi))
export const PctBox = ({ r, set, down, title, label }) => <label className="mov-th" title={title}>
    <span>{label || (down ? 'Down' : 'Up')} between</span>
    <input type="number" inputMode="decimal" min="0" step="0.5" placeholder="min" value={r[0]} onChange={e => set([e.target.value.replace('-', ''), r[1]])} aria-label="From %" />
    <span>and</span>
    <input type="number" inputMode="decimal" min="0" step="0.5" placeholder="max" value={r[1]} onChange={e => set([r[0], e.target.value.replace('-', '')])} aria-label="To %" /><span>%</span>
    {(r[0] !== '' || r[1] !== '') && <button type="button" onClick={() => set(['', ''])} aria-label="Clear">×</button>}</label>

// all = a word like 'bank': list every stock given (Banking Stocks tab), not only the top 20 of each side.
export function FoMovers({ stocks, selected, labels, onOpen, openSym, all = '', prefix = 'fomovers' }) {
  // Follows the heatmap selection: with sectors ticked, only their F&O stocks are ranked.
  const fo = stocks.filter(s => s.fo && isNum(s.pct_prev) && (!selected.length || s.sectors.some(x => selected.includes(x))))
    .sort((a, b) => b.pct_prev - a.pct_prev)
  // Only stocks that are up can be gainers and only falling ones losers (a sector can be all red or all green)
  const ups = fo.filter(s => s.pct_prev > 0).slice(0, all ? fo.length : 20), downs = fo.filter(s => s.pct_prev < 0).slice(all ? 0 : -20).reverse()
  const flat = all ? fo.filter(s => s.pct_prev === 0) : []  // unchanged: in neither list, so named below them
  const scope = selected.length ? selected.map(x => labels[x] || x).join(', ') : all ? `All F&O ${all}s` : 'All sectors'
  // Optional "between a and b %" range: narrows the Top 20 to the stocks whose move is inside it
  // (Losers: size of the fall, so 2 to 4 = down 2% to 4%). Either box empty = no limit on that side.
  const [upR, setUpR] = useSessionState(prefix + '.upRange', ['', ''])
  const [dnR, setDnR] = useSessionState(prefix + '.dnRange', ['', ''])
  const ur = rng(upR), dr = rng(dnR)
  const gain = ups.filter(s => !ur.on || inR(s.pct_prev, ur))
  const lose = downs.filter(s => !dr.on || inR(-s.pct_prev, dr))
  const rLabel = ({ lo, hi }) => lo != null && hi != null ? `${Math.min(lo, hi)}–${Math.max(lo, hi)}%` : lo != null ? `≥ ${lo}%` : `≤ ${hi}%`
  const syms = [...new Set([...gain, ...lose].map(s => s.symbol))].sort().join(',')
  const hres = usePoll(() => syms ? api('/api/stock-history?symbols=' + encodeURIComponent(syms)) : Promise.resolve(null), 30000, [syms])
  const wm = s => weekMonth(hres.data?.closes?.[s.symbol], s.ltp, hres.data?.session)
  // 52-week high / low with today's live high / low folded in, and how far the price is from each
  const y52 = s => { const y = hres.data?.y52?.[s.symbol]; if (!y || !isNum(s.ltp)) return null
    const hi = Math.max(y[0], s.high || 0, s.ltp), lo = Math.min(y[1], ...[s.low, s.ltp].filter(v => v > 0))
    return { hi, lo, ph: (s.ltp - hi) / hi * 100, pl: (s.ltp - lo) / lo * 100 } }
  // Click a heading to sort that list; # keeps the stock's own rank by today's move
  const vols = useContext(VolCtx)
  const [upSort, setUpSort] = useSessionState(prefix + '.upSort', { key: 'rank', dir: 'asc' })
  const [dnSort, setDnSort] = useSessionState(prefix + '.dnSort', { key: 'rank', dir: 'asc' })
  const pctBox = (r, set, down) => <PctBox r={r} set={set} down={down} title={`Show only the ${all ? '' : 'Top 20 '}${down ? 'losers down' : 'gainers up'} between these two numbers (either box empty = no limit on that side)`} />
  const table = (title, list, cls, box) => {
    const sp = cls === 'up' ? { sort: upSort, setSort: setUpSort } : { sort: dnSort, setSort: setDnSort }, first = cls === 'up' ? 'desc' : 'asc'
    const rows = sortRows(list.map((s, i) => { const { w, m } = wm(s), y = y52(s)
      return { ...s, rank: i + 1, w, m, y, ph: y?.ph, pl: y?.pl, vol_ratio: vols[s.symbol] ?? s.vol_ratio } }), sp.sort.key, sp.sort.dir)
    return <div className="panel">
    <div className="panel-head"><h3 className={cls}>{title}</h3>{box}<span className="muted small">{all && !selected.length ? scope : 'F&O · ' + scope} · vs prev close</span><CopyTv symbols={rows.map(s => s.symbol)} label="Copy" /></div>
    <div className="tbl-wrap"><table className="tbl compact">
      <thead><tr><SortTh label="#" k="rank" {...sp} num defaultDir="asc" title={cls === 'up' ? 'Rank: 1 = up the most today' : 'Rank: 1 = down the most today'} /><SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" /><SortTh label="Sector" k="sector" {...sp} defaultDir="asc" /><SortTh label="LTP" k="ltp" {...sp} num />
        <SortTh label="Chg" k="change" {...sp} num hideM defaultDir={first} title="Change today in rupees" /><SortTh label="1D %" k="pct_prev" {...sp} num defaultDir={first} title="Today vs previous close" /><VolTh sp={sp} /><SortTh label="1W %" k="w" {...sp} num defaultDir={first} title="Price vs the close 1 week ago" /><SortTh label="1M %" k="m" {...sp} num defaultDir={first} title="Price vs the close 30 days ago" />
        <SortTh label="Volume" k="volume" {...sp} num hideM /><SortTh label="52W High" k="ph" {...sp} num title="52-week high (today's high included) and how far below it the price is. Sorts by that distance" /><SortTh label="52W Low" k="pl" {...sp} num defaultDir="asc" title="52-week low (today's low included) and how far above it the price is. Sorts by that distance" /></tr></thead>
      <tbody>{rows.map(s => <tr key={s.symbol} className={'clickable' + (openSym === s.symbol ? ' active' : '')} onClick={() => onOpen(s.symbol)} title="Click for chart and details">
        <td className="num muted">{s.rank}</td>
        <td><StockLink symbol={s.symbol} company={s.company} className="strong" /></td>
        <td className="muted" title={s.sectors.map(x => labels[x] || x).join(', ')}>{s.sector}</td>
        <td className="num">{fmtNum(s.ltp)}</td>
        <td className={'num hide-m ' + tone(s.change)}>{fmtSigned(s.change)}</td>
        <td className="num strong"><Pct v={s.pct_prev} /></td>
        <VolTd symbol={s.symbol} />
        {[s.w, s.m].map((v, k) => <td key={k} className="num">{isNum(v) ? <Pct v={v} /> : <span className="muted">…</span>}</td>)}
        <td className="num hide-m">{fmtVol(s.volume)}</td>
        {(y => y ? <><td className="num y52" title={'52-week high ' + fmtNum(y.hi)}>{Math.round(y.hi).toLocaleString('en-IN')} <PctFar v={y.ph} /></td>
          <td className="num y52" title={'52-week low ' + fmtNum(y.lo)}>{Math.round(y.lo).toLocaleString('en-IN')} <PctFar v={y.pl} /></td></>
          : <><td className="num muted">…</td><td className="num muted">…</td></>)(s.y)}
      </tr>)}</tbody>
    </table></div>
    {!rows.length && <Empty>{(cls === 'up' ? ur : dr).on ? `None of the ${all ? all + 's' : 'top stocks'} moved within that range today.` : !fo.length ? `No F&O ${all || 'stock'}s in the ${all ? 'current filters' : 'selected sectors'}.` : `No F&O ${all || 'stock'}${all && !selected.length ? '' : ' in ' + scope} is ${cls === 'up' ? 'up' : 'down'} today.`}</Empty>}
  </div>
  }
  const top = (k, w) => all ? `${w} (${k})` : k ? `Top ${k} ${w}` : `Top ${w}`
  return <><div className="fo-movers">
    {table(ur.on ? `${top(ups.length, 'Gainers')} · up ${rLabel(ur)} (${gain.length})` : top(ups.length, 'Gainers'), gain, 'up', pctBox(upR, setUpR, false))}
    {table(dr.on ? `${top(downs.length, 'Losers')} · down ${rLabel(dr)} (${lose.length})` : top(downs.length, 'Losers'), lose, 'down', pctBox(dnR, setDnR, true))}
  </div>
    {flat.length > 0 && <p className="muted small">Unchanged today: {flat.map(s => s.symbol).join(', ')}</p>}
  </>
}

// Top of the Sector Heatmap: Market Bias, Nifty OI Change and Nifty PCR cards, then the Nifty 50 and F&O universe
// breadth panels exactly as on Market Overview (vs previous close, with Show stocks).
function TopCards({ live }) {
  const bias = live?.bias, b = live?.breadth || {}
  const bTone = bias?.label === 'BULLISH' ? 'up' : bias?.label === 'BEARISH' ? 'down' : 'amber'
  return <div className="cards four hm-cards five-up">
    <div className={'card hm-card ' + bTone}>
      <div className="card-k">Market Bias</div>
      <div className={'card-v ' + bTone}>{bias?.label || '—'} {isNum(bias?.score) && <small>({bias.score > 0 ? '+' : ''}{bias.score})</small>}</div>
      <div className="hm-chips">{(bias?.components || []).map(c => <span key={c.key || c.label} className={c.points > 0 ? 'up' : c.points < 0 ? 'down' : 'muted'} title={c.detail}>{c.label} {c.points > 0 ? '+1' : c.points < 0 ? '−1' : '0'}</span>)}</div>
    </div>
    <OiCard nifty={live?.indices?.nifty50} bias={live?.bias} />
    <PcrCard />
    {b.nifty50 && <BreadthPanel title="Nifty 50 Breadth" subtitle="Advance / decline vs previous close (NSE convention)" b={b.nifty50} alt={b.nifty50_open} rows={(live.stocks || []).filter(s => s.n50)} noStocks />}
    {b.fo && <BreadthPanel title="F&O Universe Breadth" subtitle="NSE stocks with F&O contracts · vs previous close" b={b.fo} alt={b.fo_open} rows={(live.stocks || []).filter(s => s.fo)} showTotal noStocks />}
  </div>
}

// Sector Rotation: each sector's rank now (1 = strongest) against its rank one step back, for the
// period picked on the heatmap. Daily: today vs yesterday. Weekly: this week vs the week before.
// Monthly: this month vs the month before. Earlier ranks come from NSE's daily index closes.
const ROT = {
  day: { now: 'Today', prev: 'Yesterday', col: 'Chg 1D', n: 1 },
  week: { now: 'This week', prev: 'Last week', col: 'Chg 1W', n: 5 },
  month: { now: 'This month', prev: 'Last month', col: 'Chg 1M', n: 21 },
}
const isoOf = d => { const t = d && new Date(d.replace(/-/g, ' ')); return t && !isNaN(t) ? `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}` : null }
const rankMap = rows => Object.fromEntries(rows.filter(r => isNum(r.v)).sort((a, b) => b.v - a.v).map((r, i) => [r.sym, i + 1]))

// Collapsed by default: a one-line header; data is fetched only once it is opened.
function SectorRotation(props) {
  const [open, setOpen] = useSessionState('hm.rotOpen', false)
  if (!open) return <div className="panel rotation collapsed"><div className="rot-row">
    <button className="panel-head rot-toggle" onClick={() => setOpen(true)} aria-expanded="false">
      <h3><span className="rot-chev">▸</span> Sector Rotation</h3></button>
    <button className="btn sm rot-sh" onClick={() => setOpen(true)} aria-expanded="false">Show</button>
    <span className="muted small">Which sectors are climbing or slipping in rank</span>
  </div></div>
  return <RotationBody {...props} close={() => setOpen(false)} />
}

function RotationBody({ sectors, period, basis, session, onOpen, openSym, close }) {
  const [mode, setMode] = useSessionState('hm.rotMode', 'median')  // 'median' = median stock, 'index' = sector index
  const med = mode === 'median'
  const res = usePoll(() => api(med ? '/api/sector-rotation-median' : '/api/sector-rotation'), med ? 15000 : 600000, [med])
  const closes = res.data?.closes || {}
  const ms = res.data?.sectors || {}
  const cfg = ROT[period]
  const rows = useMemo(() => sectors.map(s => {
    if (med) { const m = ms[s.symbol]; return { sym: s.symbol, label: s.label, up: m?.adv, down: m?.dec, now: m?.[period]?.now, prev: m?.[period]?.prev } }
    const hist = (closes[s.symbol] || []).filter(([d]) => !session || d < session)  // completed sessions before today
    let ref = hist.length - cfg.n  // the close the current % is measured from
    if (period !== 'day') {
      const iso = isoOf(s.quote?.[period + '_date'])
      if (iso) { const i = hist.findLastIndex(([d]) => d <= iso); if (i >= 0) ref = i }
    }
    if (period === 'day') ref = hist.length - 1
    const a = hist[ref]?.[1], b = hist[ref - cfg.n]?.[1]
    return { sym: s.symbol, label: s.label, up: s.nse_breadth?.up, down: s.nse_breadth?.down, now: pctOf(s, basis), prev: a && b ? (a - b) / b * 100 : null }
  }), [sectors, closes, ms, med, period, basis, session])
  const rNow = rankMap(rows.map(r => ({ sym: r.sym, v: r.now }))), rPrev = rankMap(rows.map(r => ({ sym: r.sym, v: r.prev })))
  const list = rows.filter(r => rNow[r.sym]).sort((a, b) => rNow[a.sym] - rNow[b.sym])
  const n = list.length
  return <div className="panel rotation">
    <div className="panel-head"><div className="rot-row"><button className="rot-toggle" onClick={close} aria-expanded="true"><h3><span className="rot-chev">▾</span> Sector Rotation{n ? <span className="muted"> {n}</span> : null}</h3></button>
      <button className="btn sm rot-sh" onClick={close} aria-expanded="true">Hide</button></div>
      <Seg value={mode} onChange={setMode} options={[{ value: 'median', label: 'Median stock', title: "Rank by the median % move of the sector's stocks: every stock counts equally, so it shows how broad the move is" }, { value: 'index', label: 'Sector index', title: 'Rank by the % move of the NSE sector index (weighted by company size)' }]} />
      <span className="muted small">Rank vs {cfg.prev.toLowerCase()}: <span className="up">▲</span> climbed, <span className="down">▼</span> slipped{med && res.data?.pending ? ` · loading stock history (${res.data.pending} left)` : ''}</span></div>
    {res.data?.loading || (!res.data && !res.error) ? <Empty>{med ? 'Loading sector stocks…' : 'Loading earlier sector closes…'}</Empty>
      : res.error && !res.data ? <Empty>Earlier sector closes are unavailable right now.</Empty>
      : <div className="rot-cards">{list.map(r => {
        const a = rNow[r.sym], b = rPrev[r.sym], d = b ? b - a : null
        return <div key={r.sym} role="button" tabIndex={0} className={'rot-card ' + heatClass(isNum(r.now) ? r.now / SCALE[basis] : r.now) + (openSym === r.sym ? ' viewing' : '')}
          onClick={() => onOpen(r.sym)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen(r.sym))}
          title={`${r.sym} — click to see its stocks · ${cfg.prev}: rank ${b ?? '—'}${isNum(r.prev) ? ', ' + fmtPct(+r.prev.toFixed(2)) : ''}`}>
          <div className="rot-head"><span className="rot-rank">#{a}</span><span className="rot-name">{r.sym}</span>
            {d ? <span className={'rot-badge ' + (d > 0 ? 'up' : 'down')}>{d > 0 ? '▲ ' + d : '▼ ' + -d}</span> : <span className="rot-badge same">=</span>}</div>
          <div className="rot-now">{fmtPct(r.now)} <small>{med ? 'med ' : ''}{cfg.col}</small></div>
          <div className="rot-foot"><span>{cfg.prev} #{b ?? '—'}</span><span><AdChips up={r.up} down={r.down} /></span></div>
        </div>
      })}</div>}
  </div>
}

function HeatLegend({ basis }) {
  return <div className="legend">
      <span>Colour scale ({({ open: 'vs open', prev: 'vs prev close', week: '1 week', month: '1 month', year: '1 year' })[basis]}):</span>
      {(() => { const k = SCALE[basis], f = v => +(v * k).toFixed(2)
        return [['heat-dn-4', `≤ −${f(2)}%`], ['heat-dn-3', `−${f(1)} to −${f(2)}%`], ['heat-dn-2', `−${f(0.5)} to −${f(1)}%`], ['heat-dn-1', `−${f(0.1)} to −${f(0.5)}%`], ['heat-0', `±${f(0.1)}%`], ['heat-up-1', `+${f(0.1)} to +${f(0.5)}%`], ['heat-up-2', `+${f(0.5)} to +${f(1)}%`], ['heat-up-3', `+${f(1)} to +${f(2)}%`], ['heat-up-4', `≥ +${f(2)}%`]].map(([c, l]) =>
          <span key={c} className="legend-item"><i className={c} />{l}</span>) })()}
    </div>
}

// F&O Stock Heatmap tab: one tile per F&O stock, coloured by its % change. Follows the sector selection.
function FoHeatmap({ live, selected, setSelected, onOpen, openSym }) {
  const { map } = useContext(TopMoversCtx)
  const [search, setSearch] = useState('')
  const [view, setView] = useSessionState('hmfo.view', 'all')
  const [sort, setSort] = useSessionState('hmfo.sort', 'desc')
  const [period, setPeriod] = useSessionState('hmfo.period', 'day')
  const [dayBasis, setBasis] = useSessionState('hmfo.basis', 'prev')
  const [top, setTop] = useSessionState('hmfo.top', 0)
  const basis = period === 'day' ? dayBasis : period
  const fo = live.stocks.filter(s => s.fo)
  // Weekly / Monthly: daily closes of every F&O stock, asked for only when one of them is picked (60 a call)
  const syms = period === 'day' ? '' : fo.map(s => s.symbol).sort().join(',')
  const hist = usePoll(async () => {
    if (!syms) return null
    const all = syms.split(','), parts = []
    for (let i = 0; i < all.length; i += 60) parts.push(all.slice(i, i + 60))
    const res = await Promise.all(parts.map(p => api('/api/stock-history?symbols=' + encodeURIComponent(p.join(',')))))
    return { closes: Object.assign({}, ...res.map(r => r.closes)), session: res[0]?.session }
  }, 60000, [syms])
  const wm = useMemo(() => Object.fromEntries(fo.map(s => [s.symbol, weekMonth(hist.data?.closes?.[s.symbol], s.ltp, hist.data?.session)])), [hist.data, live])
  const pct = s => period === 'day' ? s[PCT_KEY[basis]] : wm[s.symbol]?.[period === 'week' ? 'w' : 'm']
  const q = search.trim().toLowerCase()
  const pool = topRows(map, top)(fo.filter(s => (!selected.length || s.sectors.some(x => selected.includes(x))) && (!q || s.symbol.toLowerCase().includes(q) || (s.company || '').toLowerCase().includes(q))))
  const up = pool.filter(s => pct(s) > 0).length, down = pool.filter(s => pct(s) < 0).length
  const rows = pool.filter(s => view === 'pos' ? pct(s) > 0 : view === 'neg' ? pct(s) < 0 : true).sort((a, b) => {
    if (sort === 'alpha') return a.symbol.localeCompare(b.symbol)
    const x = pct(a), y = pct(b)
    if (!isNum(x) || !isNum(y)) return (isNum(y) ? 1 : 0) - (isNum(x) ? 1 : 0)  // no figure yet: last
    return sort === 'asc' ? x - y : y - x
  })
  return <>
    <div className="page-title"><h1>F&O Stock Heatmap</h1>
      <span className="muted small">Every stock with futures and options · click a tile for its chart and details</span></div>
    <div className="toolbar">
      <SectorMulti sectors={live.sectors || []} selected={selected} setSelected={setSelected} />
      {selected.length > 0 && <button className="btn sm clear-sectors" onClick={() => setSelected([])} title="Clear the sector filter (also clears the Sector Heatmap and ORB selection)">✕ Clear sectors ({selected.length})</button>}
      <input className="search" placeholder="Search stock" value={search} onChange={e => setSearch(e.target.value)} />
      <Seg value={view} onChange={setView} options={[{ value: 'all', label: `All ${pool.length}` }, { value: 'pos', label: `Positive ${up}`, tone: 'up' }, { value: 'neg', label: `Negative ${down}`, tone: 'down' }]} />
      <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort stocks">
        <option value="desc">% Change High → Low</option><option value="asc">% Change Low → High</option><option value="alpha">Alphabetical</option>
      </select>
      <Seg value={period} onChange={setPeriod} options={[{ value: 'day', label: 'Daily', title: "Today's move" }, { value: 'week', label: 'Weekly', title: 'Change vs the close one week ago' }, { value: 'month', label: 'Monthly', title: 'Change vs the close 30 days ago' }]} />
      {period === 'day' && <Seg value={dayBasis} onChange={setBasis} options={[{ value: 'prev', label: 'vs Prev Close', title: "Change vs yesterday's close" }, { value: 'open', label: 'vs Open', title: "Change since today's 9:15 AM open" }]} />}
      <TopFilter value={top} setValue={setTop} />
      <MomFilter />
      <CopyTv symbols={rows.map(s => s.symbol)} />
    </div>
    {rows.length ? <div className="mom-grid">{rows.map(s => { const p = pct(s)
      return <button key={s.symbol} className={'mom-tile ' + heatClass(isNum(p) ? p / SCALE[basis] : null) + (openSym === s.symbol ? ' selected' : '')} onClick={() => onOpen(s.symbol)}
        title={`${s.company || s.symbol} · ${s.sector} · LTP ${fmtNum(s.ltp)}`}>
        <b>{s.symbol}</b><span>{isNum(p) ? fmtPct(p) : '…'}</span><small>{fmtNum(s.ltp)}<IxTag symbol={s.symbol} /></small></button> })}</div>
      : <Empty>No F&O stocks match.</Empty>}
    {period !== 'day' && hist.error && !hist.data && <p className="muted small">Weekly and monthly changes are unavailable right now.</p>}
    <HeatLegend basis={basis} />
  </>
}

export default function Heatmap({ live, selected, setSelected, toggle, goto, basic }) {
  const [tab, setTab] = useSessionState('hm.tab', 'sector')  // 'sector' | 'fo' | 'all' | 'etf'
  const [search, setSearch] = useState('')
  const [view, setView] = useSessionState('hm.view', 'all')
  // Selection cleared elsewhere (ORB / Intraday Scanner "Clear"): show all sectors again.
  useEffect(() => { if (!selected.length && view !== 'all') setView('all') }, [selected.length])
  const [sort, setSort] = useSessionState('hm.sort', 'desc')
  const [dayBasis, setBasis] = useSessionState('hm.basis2', 'prev')  // vs previous close by default, as on NSE's own heatmap
  const [period, setPeriod] = useSessionState('hm.period', 'day')
  const isHl = period === 'hl'  // 52W High / Low view
  const basis = period === 'day' || isHl ? dayBasis : period  // what colours / sorts the tiles
  const [hlView, setHlView] = useSessionState('hm.hlView', 'all')
  const [detail, setDetail] = useState(null)
  const [detailFrom, setDetailFrom] = useState(null)  // 'rotation' when opened from Sector Rotation
  const [stockSym, setStockSym] = useState(null)  // Top 20 row opened in the details drawer

  const sectors = live?.sectors || []
  const shown = useMemo(() => {
    let rows = sectors.filter(s => s.label.toLowerCase().includes(search.toLowerCase()) || s.symbol.toLowerCase().includes(search.toLowerCase()))
    if (view === 'pos') rows = rows.filter(s => pctOf(s, basis) > 0)
    if (view === 'neg') rows = rows.filter(s => pctOf(s, basis) < 0)
    const byPct = (a, b) => (pctOf(b, basis) ?? -1e9) - (pctOf(a, basis) ?? -1e9)
    if (view === 'gain') rows = [...rows].sort(byPct).slice(0, 5)
    if (view === 'lose') rows = [...rows].sort(byPct).reverse().filter(s => isNum(pctOf(s, basis))).slice(0, 5)
    if (isHl) {  // 52W High / Low: nearest the high first; filter near high / near low / reversal
      const r = s => rev52(s.quote?.pct_high52, s.quote?.pct_low52, s.quote?.pct_prev)
      if (hlView === 'high') rows = rows.filter(s => isNum(s.quote?.pct_high52) && s.quote.pct_high52 >= -NEAR_HIGH)
      if (hlView === 'low') rows = rows.filter(s => isNum(s.quote?.pct_low52) && s.quote.pct_low52 <= NEAR_LOW)
      if (hlView === 'rev') rows = rows.filter(s => ['bounce', 'turn'].includes(r(s)?.k))
      return [...rows].sort((a, b) => (pos52(b.quote) ?? -1) - (pos52(a.quote) ?? -1))
    }
    if (sort === 'alpha') return [...rows].sort((a, b) => a.label.localeCompare(b.label))
    rows = [...rows].sort(byPct)
    return sort === 'asc' ? rows.reverse() : rows
  }, [sectors, search, view, sort, basis, isHl, hlView])

  if (!live) return <Empty>Loading sectors…</Empty>
  const pos = sectors.filter(s => pctOf(s, basis) > 0).map(s => s.symbol)
  const neg = sectors.filter(s => pctOf(s, basis) < 0).map(s => s.symbol)
  // Same top-5 lists the Top Gainers / Top Losers views show
  const ranked = sectors.filter(s => isNum(pctOf(s, basis))).sort((a, b) => pctOf(b, basis) - pctOf(a, basis))
  const gainers = ranked.slice(0, 5).map(s => s.symbol), losers = ranked.slice(-5).reverse().map(s => s.symbol)
  const pick = { all: [], pos, neg, gain: gainers, lose: losers }  // 'All' clears the selection
  const detailSector = detail && sectors.find(s => s.symbol === detail)

  const tabs = <div className="orb-switch learn-cats scan-tabs" role="tablist" aria-label="Heatmap">
    {[['sector', 'Sector Heatmap', sectors.length], ['fo', 'F&O Stock Heatmap', live.stocks.filter(s => s.fo).length], ['all', 'All Stocks', null], ['etf', 'ETF', null]].map(([v, label, n]) =>
      <button key={v} role="tab" aria-selected={tab === v} className={tab === v ? 'on' : ''} onClick={() => { setStockSym(null); setDetail(null); setTab(v) }}>{label}{n != null && <span className="count">{n}</span>}</button>)}</div>
  const stockDrawer = stockSym && <StockDrawer stock={live.stocks.find(x => x.symbol === stockSym)} onClose={() => setStockSym(null)} />
  if (tab === 'fo') return <>
    <TopCards live={live} />
    {tabs}
    <FoHeatmap live={live} selected={selected} setSelected={setSelected} onOpen={setStockSym} openSym={stockSym} />
    {stockDrawer}
  </>
  if (tab === 'all') return <>
    <TopCards live={live} />
    {tabs}
    <AllStocks live={live} onOpen={setStockSym} openSym={stockSym} legend={<HeatLegend basis="prev" />} />
    {stockDrawer}
  </>
  if (tab === 'etf') return <>
    <TopCards live={live} />
    {tabs}
    <Etfs legend={basis => <HeatLegend basis={basis} />} scale={SCALE} />
  </>

  return <>
    <TopCards live={live} />
    {tabs}
    <div className="page-title"><h1>Sector Heatmap</h1>
      <span className="muted small">Click a card to see its stocks · ☐ selects it for the ORB Scanner · ↗ opens the TradingView chart</span></div>
    <div className="toolbar">
      <input className="search" placeholder="Search sector" value={search} onChange={e => setSearch(e.target.value)} />
      <Seg value={view} onChange={v => { setView(v); if (pick[v]) setSelected(pick[v]) }} options={[{ value: 'all', label: 'All', title: 'Show all sectors and clear the selection' }, { value: 'pos', label: 'Positive', tone: 'up', title: 'Show and select all positive sectors' }, { value: 'neg', label: 'Negative', tone: 'down', title: 'Show and select all negative sectors' }, { value: 'gain', label: 'Top Gainers', tone: 'up', title: 'Show and select the 5 strongest sectors' }, { value: 'lose', label: 'Top Losers', tone: 'down', title: 'Show and select the 5 weakest sectors' }]} />
      <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort sectors">
        <option value="desc">% Change High → Low</option><option value="asc">% Change Low → High</option><option value="alpha">Alphabetical</option>
      </select>
      <Seg value={period} onChange={setPeriod} options={[{ value: 'day', label: 'Daily', title: "Today's move" }, { value: 'week', label: 'Weekly', title: 'Change over the last week (vs the close one week ago)' }, { value: 'month', label: 'Monthly', title: 'Change over the last month (vs the close ~30 days ago)' }, { value: 'year', label: 'Yearly', title: 'Change over the last year (vs the close one year ago)' }, { value: 'hl', label: '52W High / Low', title: 'Sectors near their 52-week high or low; open one to find reversal stocks' }]} />
      {isHl && <Seg value={hlView} onChange={setHlView} options={[{ value: 'all', label: 'All' }, { value: 'high', label: `Near 52W high`, tone: 'up', title: `Within ${NEAR_HIGH}% below the 52-week high` }, { value: 'low', label: 'Near 52W low', tone: 'down', title: `Within ${NEAR_LOW}% above the 52-week low` }, { value: 'rev', label: 'Reversal', title: 'Bouncing off the 52W low (up today) or turning down from the 52W high (down today)' }]} />}
      {period === 'day' && <Seg value={dayBasis} onChange={setBasis} options={[{ value: 'prev', label: 'vs Prev Close', title: "Colour and sort by change vs yesterday's close (as on NSE's heatmap)" }, { value: 'open', label: 'vs Open', title: "Colour and sort by change since today's 9:15 AM open" }]} />}
      {period !== 'day' && !isHl && (() => { const d = sectors.find(x => x.quote?.[period + '_date'])?.quote?.[period + '_date']; return d && <span className="muted small">since the close on {d} · NSE</span> })()}
    </div>
    <div className="toolbar sel-bar">
      <span className="strong">Selected Sectors: {selected.length}</span>
      <button className="btn sm" onClick={() => setSelected(sectors.map(s => s.symbol))}>Select All</button>
      <button className="btn sm" onClick={() => { setSelected([]); setView('all') }}>Clear All</button>
      <button className="btn sm" onClick={() => setSelected(pos)}>Select Positive Sectors ({pos.length})</button>
      <button className="btn sm" onClick={() => setSelected(neg)}>Select Negative Sectors ({neg.length})</button>
      <span className="grow" />
      <button className="btn primary sm" onClick={() => goto('scanner')}>Open ORB Scanner{selected.length ? ` · ${selected.length} sectors` : ''} →</button>
    </div>
    <div className="heatmap">
      {shown.map(s => {
        const p = pctOf(s, basis)
        const other = basis === 'open' ? s.quote?.pct_prev : basis === 'prev' ? s.quote?.pct_open : s.quote?.pct_prev
        const isSel = selected.includes(s.symbol)
        return <div key={s.symbol} role="button" tabIndex={0}
          className={'tile ' + (isHl ? heatClass(isNum(pos52(s.quote)) ? (pos52(s.quote) - 0.5) * 4 : null) : heatClass(isNum(p) ? p / SCALE[basis] : p)) + (isSel ? ' selected' : '') + (detail === s.symbol ? ' viewing' : '')}
          onClick={() => { setDetailFrom(null); setDetail(s.symbol) }} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setDetailFrom(null), setDetail(s.symbol))}
          title={`${s.symbol} — click to see its stocks`}>
          <div className="tile-head">
            <button className={'sel-box' + (isSel ? ' on' : '')} aria-pressed={isSel}
              aria-label={`${isSel ? 'Remove' : 'Add'} ${s.symbol} ${isSel ? 'from' : 'to'} scanner filter`}
              title={isSel ? 'Selected for ORB Scanner — click to remove' : 'Select for ORB Scanner'}
              onClick={e => { e.stopPropagation(); toggle(s.symbol) }} onKeyDown={e => e.stopPropagation()}>{isSel ? '✓' : ''}</button>
            <span className="tile-name">{s.symbol}</span>
            <ChartIcon name={s.symbol} />
          </div>
          <div className="tile-mid">
            <div className="tile-val"><span className="c-hide">{fmtNum(s.quote?.ltp)}</span>
              <span className="c-only">{isNum(s.quote?.ltp) ? Math.round(s.quote.ltp).toLocaleString('en-IN') : '—'}</span></div>
            {isHl ? (() => { const q = s.quote || {}, ps = pos52(q), r = rev52(q.pct_high52, q.pct_low52, q.pct_prev)
              return <div className="tile-pct">{isNum(ps) ? (ps >= 0.5 ? <>{fmtPct(q.pct_high52)} <small className="keep">from 52W high</small></> : <>{fmtPct(q.pct_low52)} <small className="keep">from 52W low</small></>) : '—'}
                {r && <div className="tile-rev small">{r.text}</div>}</div> })()
              : <div className="tile-pct">{fmtPct(p)} <small>{BASIS_WORD[basis]}</small></div>}
          </div>
          {isNum(s.quote?.high52) && <div className="tile-52" title={`52-week high ${fmtNum(s.quote.high52)} · 52-week low ${fmtNum(s.quote.low52)} (NSE)`}>
            <div>52W H {Math.round(s.quote.high52).toLocaleString('en-IN')} <b>{fmtPct(s.quote.pct_high52)}</b></div>
            <div>52W L {Math.round(s.quote.low52).toLocaleString('en-IN')} <b>{fmtPct(s.quote.pct_low52)}</b></div></div>}
          <div className="tile-foot"><span>{basis === 'open' ? 'prev' : basis === 'prev' ? 'open' : 'today'} {fmtPct(other)}</span><span title="NSE advances / declines vs previous close (today)"><AdChips up={s.nse_breadth.up} down={s.nse_breadth.down} /></span></div>
        </div>
      })}
      {!shown.length && <Empty>No sectors match.</Empty>}
    </div>
    <HeatLegend basis={basis} />
    {!basic && <SectorRotation sectors={sectors} period={period === 'year' || isHl ? 'month' : period} basis={period === 'day' ? 'prev' : period === 'year' || isHl ? 'month' : period} session={live.session_date} onOpen={sym => { setDetailFrom('rotation'); setDetail(sym) }} openSym={detail} />}
    <FoMovers stocks={live.stocks} selected={selected} labels={Object.fromEntries(sectors.map(x => [x.symbol, x.label]))} onOpen={setStockSym} openSym={stockSym} />
    {stockDrawer}
    <Drawer open={!!detailSector} onClose={() => setDetail(null)} wide title={detailSector?.label ? `${detailSector.label} · ${detailSector.symbol}` : ''}>
      {detailSector && <SectorPanel sector={detailSector} basis={dayBasis} selected={selected} toggle={toggle} from30={detailFrom === 'rotation'} hl={isHl && detailFrom !== 'rotation'} />}
    </Drawer>
  </>
}
