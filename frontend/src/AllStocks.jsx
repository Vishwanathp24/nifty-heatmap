import React, { useContext, useMemo, useState } from 'react'
import { CopyTv, Empty, IxTag, MomFilter, momPass, MomTd, MomTh, Pct, Seg, SortTh, StockLink, TopMoversCtx } from './components.jsx'
import { api, fmtNum, fmtPct, fmtVol, heatClass, sortRows, tvStock, usePoll, useSessionState } from './lib.js'

// Sector Heatmap > All Stocks tab: every company traded on NSE today (backend/all_stocks.py), as tiles or as a list.
// Only a part is drawn at first (PAGE): 3,000 tiles at once would be slow on a phone.
const PAGE = 300
const SORTS = { mcap: ['mcap', 'desc'], desc: ['pct', 'desc'], asc: ['pct', 'asc'], value: ['value', 'desc'], alpha: ['symbol', 'asc'] }
const cr = v => '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: v < 100 ? 2 : 0 }) + ' Cr'

export default function AllStocks({ live, onOpen, openSym, legend }) {
  const res = usePoll(() => api('/api/all-stocks'), 60000)
  const [show, setShow] = useSessionState('hmall.show', 'tiles')
  const [fo, setFo] = useSessionState('hmall.fo', false)
  const [view, setView] = useSessionState('hmall.view', 'all')
  const [sort, setSort] = useSessionState('hmall.sort2', { key: 'pct', dir: 'desc' })
  const [top, setTop] = useSessionState('hmall.top', 0)
  const { momCat, setMomCat } = useContext(TopMoversCtx)
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const d = res.data
  const lv = useMemo(() => Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s])), [live])
  // F&O stocks use the dashboard's own live price (every 10 s), so this tab agrees with the F&O tab
  const all = useMemo(() => (d?.rows || []).map(([symbol, company, ltp, pct, volume, value, mcap, sme]) => {
    const s = lv[symbol]
    return { symbol, company, ltp: s?.ltp ?? ltp, pct: s?.pct_prev ?? pct, volume, value, mcap, sme, fo: !!s?.fo, known: !!s }
  }), [d, lv])
  const q = search.trim().toLowerCase()
  let pool = all.filter(s => (!fo || s.fo) && (!q || s.symbol.toLowerCase().includes(q) || s.company.toLowerCase().includes(q)))
  if (top) {
    const r = [...pool].sort((a, b) => b.pct - a.pct)
    pool = [...r.filter(s => s.pct > 0).slice(0, top), ...r.filter(s => s.pct < 0).slice(-top)]
  }
  pool = momPass(momCat)(pool)
  const up = pool.filter(s => s.pct > 0).length, down = pool.filter(s => s.pct < 0).length
  const rows = sortRows(pool.filter(s => view === 'pos' ? s.pct > 0 : view === 'neg' ? s.pct < 0 : true), sort.key, sort.dir)
  const pick = Object.keys(SORTS).find(k => SORTS[k][0] === sort.key && SORTS[k][1] === sort.dir) || ''
  const th = { sort, setSort }
  const reset = f => v => { f(v); setLimit(PAGE) }
  const filtered = fo || top || q || momCat || view !== 'all'

  return <>
    <div className="page-title"><h1>All Stocks</h1>
      <span className="muted small">{d ? <>{all.length.toLocaleString('en-IN')} stocks traded on NSE{d.as_of && ` · NSE time ${d.as_of}`}</> : 'Every stock traded on NSE today'}</span></div>
    <div className="toolbar">
      <Seg value={show} onChange={reset(setShow)} options={[{ value: 'tiles', label: 'Heatmap' }, { value: 'list', label: 'List' }]} />
      <label className="cn-check"><input type="checkbox" checked={fo} onChange={e => reset(setFo)(e.target.checked)} /> F&O only</label>
      <input className="search" placeholder="Search stock" value={search} onChange={e => reset(setSearch)(e.target.value)} />
      <Seg value={view} onChange={reset(setView)} options={[{ value: 'all', label: `All ${pool.length}` }, { value: 'pos', label: `Positive ${up}`, tone: 'up' }, { value: 'neg', label: `Negative ${down}`, tone: 'down' }]} />
      <select value={pick} onChange={e => { const [key, dir] = SORTS[e.target.value]; setSort({ key, dir }); setLimit(PAGE) }} aria-label="Sort stocks">
        {!pick && <option value="">Sorted by column</option>}
        <option value="desc">% Change High → Low</option><option value="asc">% Change Low → High</option><option value="alpha">Alphabetical</option><option value="mcap">Biggest company first</option><option value="value">Most traded (₹) first</option>
      </select>
      {[10, 20].map(n => <button key={n} className={'top-toggle' + (top === n ? ' on' : '')} aria-pressed={top === n} onClick={() => reset(setTop)(top === n ? 0 : n)}
        title={`The ${n} stocks up the most and the ${n} down the most in this list`}><i>{top === n ? '✓' : ''}</i>Top {n} gainers + losers</button>)}
      <MomFilter />
      {filtered && <button className="btn sm" onClick={() => { setFo(false); setMomCat(''); setTop(0); setSearch(''); setView('all'); setLimit(PAGE) }}>Clear filters</button>}
      {rows.length > 0 && <CopyTv symbols={rows.slice(0, limit).map(s => s.symbol)} />}
    </div>
    {!d ? <Empty>{res.error || 'Loading all stocks…'}</Empty> : !rows.length ? <Empty>No stock matches these filters.</Empty>
      : show === 'tiles' ? <div className="mom-grid">{rows.slice(0, limit).map(s =>
          <button key={s.symbol} className={'mom-tile ' + heatClass(s.pct) + (openSym === s.symbol ? ' selected' : '')}
            onClick={() => s.known ? onOpen(s.symbol) : window.open(tvStock(s.symbol), '_blank', 'noopener')}
            title={`${s.company} · LTP ${fmtNum(s.ltp)} · Company size ${cr(s.mcap)}${s.known ? '' : ' · opens TradingView'}`}>
            <b>{s.symbol}</b><span>{fmtPct(s.pct)}</span><small>{fmtNum(s.ltp)}<IxTag symbol={s.symbol} /></small></button>)}</div>
      : <div className="tbl-wrap"><table className="tbl"><thead><tr>
          <SortTh label="Stock" k="symbol" defaultDir="asc" {...th} /><SortTh label="Company" k="company" defaultDir="asc" {...th} /><SortTh label="LTP" k="ltp" num {...th} /><SortTh label="Change %" k="pct" num {...th} /><MomTh sp={th} />
          <SortTh label="Volume" k="volume" num {...th} /><SortTh label="Traded ₹" k="value" num title="Value of shares traded today" {...th} /><SortTh label="Company size" k="mcap" num title="Market value of the whole company" {...th} /></tr></thead>
          <tbody>{rows.slice(0, limit).map(s => <tr key={s.symbol}>
            <td>{s.known ? <StockLink symbol={s.symbol} company={s.company} /> : <a className="tv-link" href={tvStock(s.symbol)} target="_blank" rel="noopener noreferrer">{s.symbol}<span className="ext">↗</span></a>}
              {s.fo && <span className="cn-fo" title="Has futures and options">F&O</span>}{s.sme && <span className="cn-fo sme" title="Small company listed on NSE's SME platform: sold in fixed lots">SME</span>}</td>
            <td className="ellipsis">{s.company}</td><td className="num">{fmtNum(s.ltp)}</td><td className="num"><Pct v={s.pct} /></td><MomTd symbol={s.symbol} />
            <td className="num">{fmtVol(s.volume)}</td><td className="num">{cr(s.value)}</td><td className="num">{cr(s.mcap)}</td></tr>)}</tbody></table></div>}
    {rows.length > limit && <button className="btn pn-more" onClick={() => setLimit(l => l + PAGE)}>Show more ({(rows.length - limit).toLocaleString('en-IN')} left)</button>}
    {legend}
  </>
}

// Sector Heatmap > ETF tab: every exchange traded fund on NSE (backend/etfs.py), grouped by what it follows.
const E_PERIODS = [{ value: 'day', label: 'Daily', title: "Change vs yesterday's close" }, { value: 'month', label: '30 days', title: 'Change in 30 days' }, { value: 'year', label: '1 year', title: 'Change in one year' }]
const Num = ({ v, children }) => v == null ? <span className="muted">–</span> : children
const E_SORTS = { desc: '% Change High → Low', asc: '% Change Low → High', alpha: 'Alphabetical', value: 'Most traded (₹) first' }

export function Etfs({ legend, scale }) {
  const res = usePoll(() => api('/api/etfs'), 60000)
  const [show, setShow] = useSessionState('hmetf.show', 'tiles')
  const [type, setType] = useSessionState('hmetf.type', '')
  const [period, setPeriod] = useSessionState('hmetf.period', 'day')
  const [view, setView] = useSessionState('hmetf.view', 'all')
  const [sort, setSort] = useSessionState('hmetf.sort', { key: 'pct', dir: 'desc' })
  const [top, setTop] = useSessionState('hmetf.top', 0)
  const [search, setSearch] = useState('')
  const d = res.data, basis = period === 'day' ? 'prev' : period
  const all = useMemo(() => (d?.rows || []).map(([symbol, follows, kind, ltp, day, month, year, volume, value, nav, gap, high, low]) => ({ symbol, follows, kind, ltp, day, month, year, volume, value, nav, gap, high, low })), [d])
  const types = useMemo(() => { const m = {}; all.forEach(e => { m[e.kind] = (m[e.kind] || 0) + 1 }); return Object.entries(m).sort((a, b) => b[1] - a[1]) }, [all])
  const q = search.trim().toLowerCase(), p = e => e[period]
  let pool = all.filter(e => (!type || e.kind === type) && (!q || (e.symbol + ' ' + e.follows).toLowerCase().includes(q)))
  if (top) {
    const r = pool.filter(e => p(e) != null).sort((a, b) => p(b) - p(a))
    pool = [...r.filter(e => p(e) > 0).slice(0, top), ...r.filter(e => p(e) < 0).slice(-top)]
  }
  const up = pool.filter(e => p(e) > 0).length, down = pool.filter(e => p(e) < 0).length
  const rows = sortRows(pool.filter(e => view === 'pos' ? p(e) > 0 : view === 'neg' ? p(e) < 0 : true), sort.key === 'pct' ? period : sort.key, sort.dir)
  const pick = sort.key === 'pct' ? sort.dir : sort.key === 'value' && sort.dir === 'desc' ? 'value' : sort.key === 'symbol' && sort.dir === 'asc' ? 'alpha' : ''
  const th = { sort: sort.key === 'pct' ? { key: period, dir: sort.dir } : sort, setSort }

  return <>
    <div className="page-title"><h1>ETF</h1>
      <span className="muted small">{d ? <>{all.length} exchange traded funds on NSE{d.as_of && ` · NSE time ${d.as_of}`}</> : 'Every exchange traded fund on NSE'} · click one to open it on TradingView</span></div>
    <div className="toolbar">
      <Seg value={show} onChange={setShow} options={[{ value: 'tiles', label: 'Heatmap' }, { value: 'list', label: 'List' }]} />
      <select value={type} onChange={e => setType(e.target.value)} aria-label="Type of ETF"><option value="">All types</option>{types.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}</select>
      <input className="search" placeholder="Search ETF or index" value={search} onChange={e => setSearch(e.target.value)} />
      <Seg value={view} onChange={setView} options={[{ value: 'all', label: `All ${pool.length}` }, { value: 'pos', label: `Positive ${up}`, tone: 'up' }, { value: 'neg', label: `Negative ${down}`, tone: 'down' }]} />
      <Seg value={period} onChange={setPeriod} options={E_PERIODS} />
      <select value={pick} onChange={e => { const v = e.target.value; setSort(v === 'alpha' ? { key: 'symbol', dir: 'asc' } : v === 'value' ? { key: 'value', dir: 'desc' } : { key: 'pct', dir: v }) }} aria-label="Sort ETFs">
        {!pick && <option value="">Sorted by column</option>}{Object.entries(E_SORTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      {[10, 20].map(n => <button key={n} className={'top-toggle' + (top === n ? ' on' : '')} aria-pressed={top === n} onClick={() => setTop(top === n ? 0 : n)}
        title={`The ${n} ETFs up the most and the ${n} down the most in this list`}><i>{top === n ? '✓' : ''}</i>Top {n} gainers + losers</button>)}
      {(type || top || q || view !== 'all') && <button className="btn sm" onClick={() => { setType(''); setTop(0); setSearch(''); setView('all') }}>Clear filters</button>}
      {rows.length > 0 && <CopyTv symbols={rows.map(e => e.symbol)} />}
    </div>
    {!d ? <Empty>{res.error || 'Loading ETFs…'}</Empty> : !rows.length ? <Empty>No ETF matches these filters.</Empty>
      : show === 'tiles' ? <div className="mom-grid etf">{rows.map(e =>
          <button key={e.symbol} className={'mom-tile ' + heatClass(p(e) == null ? null : p(e) / scale[basis])} onClick={() => window.open(tvStock(e.symbol), '_blank', 'noopener')}
            title={`${e.symbol} · follows ${e.follows} · LTP ${fmtNum(e.ltp)} · traded ${cr(e.value)}`}>
            <b>{e.symbol}</b><span>{p(e) == null ? '–' : fmtPct(p(e))}</span><small>{fmtNum(e.ltp)}</small></button>)}</div>
      : <div className="tbl-wrap"><table className="tbl"><thead><tr>
          <SortTh label="ETF" k="symbol" defaultDir="asc" {...th} /><SortTh label="Follows" k="follows" defaultDir="asc" {...th} /><SortTh label="Type" k="kind" defaultDir="asc" {...th} /><SortTh label="LTP" k="ltp" num {...th} /><SortTh label="Today %" k="day" num {...th} />
          <SortTh label="30 days %" k="month" num {...th} /><SortTh label="1 year %" k="year" num {...th} /><SortTh label="Traded ₹" k="value" num title="Value of units traded today" {...th} />
          <SortTh label="NAV" k="nav" num title={`Value of one unit, published after the session${d.nav_date ? ' of ' + d.nav_date : ''}`} {...th} /><SortTh label="Price vs NAV" k="gap" num title="Last close compared with the NAV. Plus = buyers paid more than the unit is worth" {...th} /></tr></thead>
          <tbody>{rows.map(e => <tr key={e.symbol}>
            <td><a className="tv-link" href={tvStock(e.symbol)} target="_blank" rel="noopener noreferrer">{e.symbol}<span className="ext">↗</span></a></td>
            <td className="ellipsis" title={e.follows}>{e.follows}</td><td>{e.kind}</td><td className="num">{fmtNum(e.ltp)}</td>
            {['day', 'month', 'year'].map(k => <td key={k} className="num"><Num v={e[k]}><Pct v={e[k]} /></Num></td>)}
            <td className="num">{cr(e.value)}</td><td className="num"><Num v={e.nav}>{fmtNum(e.nav)}</Num></td>
            <td className="num"><Num v={e.gap}><span className={e.gap >= 2 ? 'etf-gap' : ''}>{e.gap > 0 ? '+' : ''}{e.gap?.toFixed(2)}%</span></Num></td></tr>)}</tbody></table></div>}
    {legend(basis)}
  </>
}
