import React, { useContext, useMemo, useState } from 'react'
import { CopyTv, Empty, LIVE, LotTd, LotTh, Section, Seg, SortTh, StockLink, TopFilter, TopMoversCtx, TopTag, useSort } from './components.jsx'
import { api, fmtNum, isNum, sortRows, tone, usePoll, useSessionState } from './lib.js'

// FII / DII page, stock by stock (backend fiistocks.py): large trades with the buyer / seller name, and quarterly holdings.
const day = iso => new Date(iso + 'T00:00:00+05:30').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
const sign = v => v > 0 ? '+' : v < 0 ? '−' : ''
const Cr = ({ v, net }) => !v ? <span className="muted">—</span> : <span className={net ? 'strong ' + tone(v) : ''}>{net && sign(v)}{fmtNum(Math.abs(v))}</span>
const Pts = ({ v }) => !isNum(v) ? <span className="muted">—</span> : <span className={'strong ' + tone(v)}>{sign(v)}{Math.abs(v).toFixed(2)}</span>
// Named large trades since the report: net ₹ Cr, and that as a % of the company
const Since = ({ cr, pct, n, q }) => !n ? <span className="muted">—</span> : <span title={`${n} large ${n === 1 ? 'trade' : 'trades'} since the ${quarter(q)} report`}>{cr ? <Cr v={cr} net /> : '0'}{isNum(pct) && !!cr && <small className="fs-pct">{sign(pct)}{Math.abs(pct).toFixed(2)}%</small>}</span>
const Tag = ({ w }) => <span className={'fs-tag ' + (w === 'D' ? 'd' : '')}>{w === 'D' ? 'DII' : 'FII'}</span>

function useBar(id) {
  const [top, setTop] = useSessionState(id + '.top', 0), [fo, setFo] = useSessionState(id + '.fo', false), [q, setQ] = useState('')
  const { map } = useContext(TopMoversCtx), s = q.trim().toUpperCase()
  const bar = <><TopFilter value={top} setValue={setTop} />
    <label className="check-label"><input type="checkbox" checked={fo} onChange={e => setFo(e.target.checked)} /> F&O stocks only</label>
    <input type="search" placeholder="Search stock" value={q} onChange={e => setQ(e.target.value)} aria-label="Search stock" /></>
  const pass = rows => (top ? rows.filter(r => map[r.symbol]?.[1] <= top) : rows).filter(r =>
    (!fo || r.fo || LIVE.map[r.symbol]?.fo) && (!s || r.symbol.includes(s) || (r.company || '').toUpperCase().includes(s)))
  return [bar, pass]
}

const PERIODS = [{ value: 1, label: 'Latest day' }, { value: 7, label: '7 days' }, { value: 31, label: '30 days' }]
const DEAL_SIDES = [['all', 'All', () => true], ['fb', 'FII buying', r => r.f > 0], ['fs', 'FII selling', r => r.f < 0], ['db', 'DII buying', r => r.d > 0], ['ds', 'DII selling', r => r.d < 0]]

export function StockDeals() {
  const [got, setGot] = useState(false)
  const res = usePoll(() => api('/api/fii-deals').then(d => { if (d.rows.length) setGot(true); return d }), got ? 300000 : 4000, [got])
  const [period, setPeriod] = useSessionState('fd.deals.period', 7), [side, setSide] = useSessionState('fd.deals.side', 'all')
  const [open, setOpen] = useState(null), sp = useSort('abs'), [bar, pass] = useBar('fd.deals')
  const all = res.data?.rows || [], last = all[0]?.date
  const stocks = useMemo(() => {
    const from = last && (period === 1 ? last : new Date(Date.parse(last) - (period - 1) * 864e5).toISOString().slice(0, 10)), by = {}
    for (const t of all) {
      if (t.date < from) continue
      const r = by[t.symbol] ||= { symbol: t.symbol, company: t.company, fb: 0, fs: 0, db: 0, ds: 0, last: t.date, trades: [] }
      r[(t.who === 'F' ? 'f' : 'd') + (t.side === 'BUY' ? 'b' : 's')] += t.cr
      r.trades.push(t)
    }
    return Object.values(by).map(r => ({ ...r, f: +(r.fb - r.fs).toFixed(2), d: +(r.db - r.ds).toFixed(2), n: r.trades.length }))
  }, [all, period, last])
  const shown = sortRows(pass(stocks).filter(DEAL_SIDES.find(x => x[0] === side)[2]), sp.sort.key, sp.sort.dir, { abs: r => Math.max(Math.abs(r.f), Math.abs(r.d)) })
  return <Section title="Large FII and DII trades, by stock (₹ Cr)" subtitle="Bulk and block deals NSE publishes after the close, with names. Not all FII / DII buying: smaller trades are never published">
    {res.error && !res.data && <div className="alert">{res.error}</div>}
    <div className="fs-bar"><Seg value={period} onChange={setPeriod} options={PERIODS} /><Seg value={side} onChange={setSide} options={DEAL_SIDES.map(([value, label]) => ({ value, label }))} />
      {bar}<CopyTv symbols={shown.map(r => r.symbol)} /></div>
    {!all.length ? <Empty>Loading NSE deals…</Empty> : <>
      <p className="muted small">{shown.length} {shown.length === 1 ? 'stock' : 'stocks'} · latest deals {day(last)} · click a row to see who bought and sold</p>
      <div className="panel tbl-wrap"><table className="tbl">
        <thead><tr><SortTh label="Stock" k="symbol" {...sp} defaultDir="asc" /><LotTh sp={sp} /><SortTh label="FII Net" k="f" {...sp} num title="FII bought minus sold, ₹ crore" /><SortTh label="DII Net" k="d" {...sp} num title="DII bought minus sold, ₹ crore" />
          <SortTh label="FII Bought" k="fb" {...sp} num /><SortTh label="FII Sold" k="fs" {...sp} num /><SortTh label="DII Bought" k="db" {...sp} num /><SortTh label="DII Sold" k="ds" {...sp} num />
          <SortTh label="Trades" k="n" {...sp} num /><SortTh label="Last Deal" k="last" {...sp} num /></tr></thead>
        <tbody>{shown.map(r => <React.Fragment key={r.symbol}>
          <tr className="fs-row" onClick={() => setOpen(o => o === r.symbol ? null : r.symbol)} aria-expanded={open === r.symbol}>
            <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /><div className="muted small ellipsis">{r.company}</div></td>
            <LotTd symbol={r.symbol} /><td className="num"><Cr v={r.f} net /></td><td className="num"><Cr v={r.d} net /></td>
            <td className="num"><Cr v={r.fb} /></td><td className="num"><Cr v={r.fs} /></td><td className="num"><Cr v={r.db} /></td><td className="num"><Cr v={r.ds} /></td>
            <td className="num">{r.n}<span className="fs-open">{open === r.symbol ? '▲' : '▼'}</span></td><td className="num nowrap">{day(r.last)}</td></tr>
          {open === r.symbol && <tr className="fs-who"><td colSpan={10}><ul>{r.trades.map(t => <li key={t.date + t.client + t.side}><Tag w={t.who} />{day(t.date)} · {t.client} <b className={t.side === 'BUY' ? 'up' : 'down'}>{t.side === 'BUY' ? 'bought' : 'sold'}</b> {t.qty.toLocaleString('en-IN')} shares at ₹{fmtNum(t.price)} = <b>₹{fmtNum(t.cr)} Cr</b>{t.block ? ' · block deal' : ''}</li>)}</ul></td></tr>}
        </React.Fragment>)}</tbody></table>
        {!shown.length && <Empty>No stock matches these filters.</Empty>}</div></>}
  </Section>
}

const HOLD = [['all', 'All', () => true], ['fb', 'FII up', r => r.fii_chg > 0], ['fs', 'FII down', r => r.fii_chg < 0], ['db', 'DII up', r => r.dii_chg > 0], ['ds', 'DII down', r => r.dii_chg < 0],
  ['bb', 'Both up', r => r.fii_chg > 0 && r.dii_chg > 0], ['bs', 'Both down', r => r.fii_chg < 0 && r.dii_chg < 0]]
const quarter = iso => new Date(iso + 'T00:00:00+05:30').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })

export function StockHoldings() {
  const [done, setDone] = useState(false)
  const res = usePoll(() => api('/api/fii-holdings').then(d => { setDone(!d.loading); return d }), done ? 600000 : 15000, [done])
  const [side, setSide] = useSessionState('fd.hold.side', 'all'), sp = useSort('fii_chg'), [bar, pass] = useBar('fd.hold')
  const all = res.data?.rows || []
  const shown = sortRows(pass(all).filter(HOLD.find(x => x[0] === side)[2]), sp.sort.key, sp.sort.dir)
  return <Section title="How much FIIs and DIIs own of each stock (%)" subtitle="From the report each company files with NSE after every quarter. Change = percentage points vs the quarter before. Large trades and delivery are updated after each market day">
    {res.error && !res.data && <div className="alert">{res.error}</div>}
    <div className="fs-bar"><Seg value={side} onChange={setSide} options={HOLD.map(([value, label]) => ({ value, label }))} />{bar}<CopyTv symbols={shown.map(r => r.symbol)} /></div>
    {!all.length ? <Empty>Reading the quarterly reports for the first time. This takes some minutes…</Empty> : <>
      <p className="muted small">{shown.length} of {all.length} stocks{res.data.loading ? ` · still reading reports (${all.length} of ${res.data.total})` : ''} · FII % and DII % are quarterly · large trades are only the ones NSE publishes with names, not the full daily holding{res.data.dlv_day ? ` · delivery of ${day(res.data.dlv_day)}` : ''}</p>
      <div className="panel tbl-wrap"><table className="tbl">
        <thead><tr><SortTh label="Stock" k="symbol" {...sp} defaultDir="asc" /><SortTh label="Sector" k="sector" {...sp} defaultDir="asc" /><LotTh sp={sp} />
          <SortTh label="FII %" k="fii" {...sp} num title="Share of the company owned by foreign institutions" /><SortTh label="FII Change" k="fii_chg" {...sp} num />
          <SortTh label="FII Large Trades" k="f_cr" {...sp} num title="Since the report: FII bought minus sold in bulk and block deals, ₹ crore, and as % of the company. — = none published" />
          <SortTh label="DII %" k="dii" {...sp} num title="Share owned by Indian institutions: mutual funds, insurers, banks, pension funds" /><SortTh label="DII Change" k="dii_chg" {...sp} num />
          <SortTh label="DII Large Trades" k="d_cr" {...sp} num title="Since the report: DII bought minus sold in bulk and block deals, ₹ crore, and as % of the company. — = none published" />
          <SortTh label="Delivery %" k="dlv" {...sp} num title="Share of the day's volume taken as delivery, not squared off the same day. All buyers, not only FII / DII" /><SortTh label="vs 5D" k="dlv_chg" {...sp} num title="Delivery % minus its average of the 5 trading days before, in percentage points" />
          <SortTh label="Mutual Funds %" k="mf" {...sp} num title="Part of DII %" /><SortTh label="MF Change" k="mf_chg" {...sp} num /><SortTh label="Promoter %" k="pro" {...sp} num /><SortTh label="Quarter" k="quarter" {...sp} num /></tr></thead>
        <tbody>{shown.map(r => <tr key={r.symbol}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td><td className="muted">{r.sector}</td><LotTd symbol={r.symbol} />
          <td className="num">{r.fii.toFixed(2)}</td><td className="num"><Pts v={r.fii_chg} /></td><td className="num nowrap"><Since cr={r.f_cr} pct={r.f_pct} n={r.f_n} q={r.quarter} /></td><td className="num">{r.dii.toFixed(2)}</td><td className="num"><Pts v={r.dii_chg} /></td><td className="num nowrap"><Since cr={r.d_cr} pct={r.d_pct} n={r.d_n} q={r.quarter} /></td>
          <td className="num">{isNum(r.dlv) ? r.dlv.toFixed(1) : '—'}</td><td className="num"><Pts v={r.dlv_chg} /></td>
          <td className="num">{r.mf.toFixed(2)}</td><td className="num"><Pts v={r.mf_chg} /></td><td className="num">{r.pro.toFixed(2)}</td><td className="num nowrap">{quarter(r.quarter)}</td></tr>)}</tbody></table>
        {!shown.length && <Empty>No stock matches these filters.</Empty>}</div></>}
  </Section>
}
