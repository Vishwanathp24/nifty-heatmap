import React, { useMemo, useState } from 'react'
import { Empty, Pct, Section, Seg, StockLink } from './components.jsx'
import { PageNote } from './guides.jsx'
import { api, isNum, istTime, usePoll, useSessionState } from './lib.js'

// Policy News: official government, RBI and SEBI announcements, each with the market sector it is about and the
// F&O stocks that work in it (backend/policy.py, policy_rules.py). Related, not "will benefit": no view on price.
const PERIODS = [{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }]
const TYPE_TONE = { Cabinet: 'cab', 'Order / contract': 'ord', 'Duty / trade': 'dut', 'Price / MSP': 'dut', 'Scheme / incentive': 'sch', 'Project / auction': 'ord', Regulation: 'reg', 'Deal cleared': 'reg', Data: 'dat' }
const SHOW = 6, PAGE = 40
const isoDaysAgo = n => new Date(Date.now() + 19800000 - n * 86400000).toISOString().slice(0, 10)
const day = iso => new Date(iso + 'T00:00:00+05:30')
const dLabel = iso => iso === isoDaysAgo(0) ? 'Today' : iso === isoDaysAgo(1) ? 'Yesterday' : day(iso).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'Asia/Kolkata' })
const dShort = iso => day(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })

function Stocks({ it, bySym }) {
  const [all, setAll] = useState(false)
  const list = it.stocks.filter(s => bySym[s])
  if (!list.length) return null
  const shown = all ? list : list.slice(0, SHOW)
  return <div className="pn-stocks"><span className="pn-k">Related stocks</span>
    {shown.map(s => <span key={s} className="pn-stock" title={it.named.includes(s) ? 'Named in the headline' : 'Works in this sector'}>
      {it.named.includes(s) && <b className="pn-star">★</b>}<StockLink symbol={s} company={bySym[s].company} /> <Pct v={bySym[s].pct_prev} /></span>)}
    {list.length > SHOW && <button className="btn sm" onClick={() => setAll(a => !a)}>{all ? 'Less' : `+${list.length - SHOW} more`}</button>}</div>
}

export default function Policy({ live }) {
  const [loaded, setLoaded] = useState(false)
  const res = usePoll(() => api('/api/policy-news').then(d => { if (!d.loading) setLoaded(true); return d }), loaded ? 300000 : 4000, [loaded])
  const [view, setView] = useSessionState('policy.view', 'news')
  const [period, setPeriod] = useSessionState('policy.period', 30)
  const [type, setType] = useSessionState('policy.type', '')
  const [sector, setSector] = useSessionState('policy.sector', '')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const d = res.data
  const bySym = useMemo(() => Object.fromEntries((live?.stocks || []).filter(s => s.fo).map(s => [s.symbol, s])), [live])
  const idx = useMemo(() => Object.fromEntries((live?.sectors || []).map(s => [s.symbol, s])), [live])
  const inPeriod = useMemo(() => (d?.items || []).filter(i => i.date > isoDaysAgo(period)), [d, period])
  const types = useMemo(() => [...new Set(inPeriod.map(i => i.type))].sort(), [inPeriod])
  const sectors = useMemo(() => {
    const m = {}
    inPeriod.forEach(i => { const s = m[i.sector] ||= { name: i.sector, index: i.index, n: 0, types: {}, last: i }; s.n++; s.types[i.type] = (s.types[i.type] || 0) + 1 })
    return Object.values(m).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
  }, [inPeriod])
  const needle = q.trim().toLowerCase()
  const rows = inPeriod.filter(i => (!type || i.type === type) && (!sector || i.sector === sector)
    && (!needle || (i.title + ' ' + i.agency + ' ' + i.sector + ' ' + i.stocks.join(' ')).toLowerCase().includes(needle)))
  const days = []
  rows.slice(0, limit).forEach(i => { const g = days[days.length - 1]; g?.date === i.date ? g.items.push(i) : days.push({ date: i.date, items: [i] }) })
  const move = index => { const v = index && idx[index]?.quote?.pct_prev; return isNum(v) ? <Pct v={v} /> : null }
  const filtered = type || sector || q
  const clear = () => { setType(''); setSector(''); setQ('') }

  return <div className="policy">
    <div className="page-title"><h1>Policy News</h1>
      <span className="muted small">Cabinet, ministries, RBI and SEBI · official releases{d?.checked_at && <> · checked {istTime(d.checked_at)} IST</>}</span></div>
    <Section title={view === 'news' ? 'Announcements' : 'By Sector'} subtitle={d ? `${rows.length} of ${inPeriod.length} announcements in the last ${period} days` : 'Loading…'}
      right={<Seg options={[{ value: 'news', label: 'Latest' }, { value: 'sectors', label: 'By sector' }]} value={view} onChange={setView} />}>
      <div className="pn-bar">
        <Seg options={PERIODS} value={period} onChange={v => { setPeriod(v); setLimit(PAGE) }} />
        {view === 'news' && <>
          <select value={sector} onChange={e => setSector(e.target.value)} aria-label="Sector"><option value="">All sectors</option>
            {sector && !sectors.some(s => s.name === sector) && <option>{sector}</option>}{sectors.map(s => <option key={s.name} value={s.name}>{s.name} ({s.n})</option>)}</select>
          <select value={type} onChange={e => setType(e.target.value)} aria-label="Type of decision"><option value="">All types</option>
            {type && !types.includes(type) && <option>{type}</option>}{types.map(t => <option key={t}>{t}</option>)}</select>
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search stock, ministry or word" aria-label="Search" />
          {filtered && <button className="btn sm" onClick={clear}>Clear filters</button>}</>}
      </div>
      {Object.keys(d?.errors || {}).length > 0 && <div className="muted small pn-warn">Could not reach {Object.keys(d.errors).join(', ')} at the last check: older news from there is still shown.</div>}
      {!d ? <Empty>{res.error || 'Loading announcements…'}</Empty>
        : !inPeriod.length ? <Empty>{d.loading ? 'Collecting announcements from the official sites (about 20 seconds)…' : 'No announcements in this period.'}</Empty>
        : view === 'sectors' ? <div className="tbl-wrap"><table className="tbl compact pn-sec"><thead><tr><th>Sector</th><th className="num">News</th><th className="num">Sector today</th><th className="c-hide">Mostly</th><th>Latest</th></tr></thead>
          <tbody>{sectors.map(s => <tr key={s.name} className="click" onClick={() => { clear(); setSector(s.name); setView('news') }}>
            <td className="strong"><button className="link-btn">{s.name}</button></td><td className="num strong">{s.n}</td><td className="num">{move(s.index) || <span className="muted">—</span>}</td>
            <td className="c-hide">{Object.entries(s.types).sort((a, b) => b[1] - a[1])[0][0]}</td><td className="pn-last"><span className="muted">{dShort(s.last.date)}</span> {s.last.title}</td></tr>)}</tbody></table></div>
        : !rows.length ? <Empty>No announcement matches these filters.</Empty>
        : <>{days.map(g => <div key={g.date} className="pn-day">
          <div className="pn-date"><b>{dShort(g.date)}</b><span>{dLabel(g.date)}</span></div>
          <div className="pn-list">{g.items.map(i => <article key={i.id} className="pn-item">
            <div className="pn-tags"><span className={'pn-type ' + TYPE_TONE[i.type]}>{i.type}</span>
              <button className="pn-sector" onClick={() => setSector(i.sector)} title={`Show only ${i.sector}`}>{i.sector} {move(i.index)}</button>
              {i.amount && <b className="pn-amt">{i.amount}</b>}</div>
            <a className="pn-title" href={i.url} target="_blank" rel="noopener noreferrer">{i.title}<span className="ext">↗</span></a>
            <div className="muted small">{i.agency}{i.src === 'PIB' ? ' · PIB' : ''}</div>
            <Stocks it={i} bySym={bySym} /></article>)}</div></div>)}
          {rows.length > limit && <button className="btn pn-more" onClick={() => setLimit(l => l + PAGE)}>Show more ({rows.length - limit})</button>}</>}
    </Section>
    <PageNote>Headlines and links come from the official sites: Press Information Bureau (all ministries and the Cabinet), RBI and SEBI. The sector, type and related stocks are added
      automatically by matching words, so some will be wrong or missing. Related stocks work in that sector or are named in the headline. This is not a buy or sell suggestion.</PageNote>
  </div>
}
