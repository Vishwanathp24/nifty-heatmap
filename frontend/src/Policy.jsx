import React, { useMemo, useState } from 'react'
import { Empty, Pct, Section, Seg, SortTh, StockLink, useSort } from './components.jsx'
import { PageNote } from './guide-parts.jsx'
import { api, isNum, istTime, sortRows, usePoll, useSessionState } from './lib.js'

// Policy News: official government, RBI and SEBI announcements, each with the market sector it is about and the
// listed companies that work in it (backend/policy.py, policy_rules.py, policy_topics.py). One ledger entry per release:
// date, time and tone on the left, the decision in the middle, the stocks below. Unclear news is Neutral / "Watch".
const PERIODS = [{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }]
export const TONES = [{ value: '', label: 'All' }, { value: 'pos', label: 'Bullish' }, { value: 'neg', label: 'Bearish' }, { value: 'watch', label: 'Neutral' }]
export const TONE = Object.fromEntries(TONES.map(e => [e.value, e.label]))
const EFFECT = { pos: 'May benefit', neg: 'May be hurt', watch: 'Watch' }
export const CAPS = [{ value: '', label: 'All caps' }, { value: 'L', label: 'Large' }, { value: 'M', label: 'Mid' }, { value: 'S', label: 'Small' }, { value: 'F', label: 'F&O', title: 'Only stocks with futures and options' }]
// Money, sizes and dates in bold, so the points can be scanned.
const FACT = /((?:₹|Rs\.?|INR|US\$|USD|CAD|\$)\s*\d(?:[\d,.]*\d)?(?:[\s-]*(?:lakh|crore|billion|million|trillion)s?)*|\d[\d,.]*\s*(?:%|per ?cent|(?:lakh |thousand )?(?:crore|million tonnes|MT|LMT|MTPA|LMTPA|GWh?|MW|acres|companies|jobs))(?![a-z])|(?:\d{1,2}(?:st|nd|rd|th)? )?(?:January|February|March|April|May|June|July|August|September|October|November|December)(?: \d{1,2},)? 20\d\d)/gi
export const marked = t => t.split(FACT).map((x, n) => n % 2 ? <b key={n}>{x}</b> : x)
export const fits = (s, cap) => !!s && (!cap || (cap === 'F' ? !!s.fo : s.cap === cap))
export const CAP = { L: 'Large cap (Nifty 100)', M: 'Mid cap (Nifty Midcap 150)', S: 'Small cap (Nifty Smallcap 250)' }
const SOURCE = { PIB: 'Press Information Bureau', RBI: 'Reserve Bank of India', SEBI: 'SEBI' }
const badge = i => i.src !== 'PIB' ? 'Regulator' : i.type === 'Cabinet' ? 'Cabinet' : 'Ministry'
const SHOW = 6, PAGE = 40
const isoDaysAgo = n => new Date(Date.now() + 19800000 - n * 86400000).toISOString().slice(0, 10)
const day = iso => new Date(iso + 'T00:00:00+05:30')
export const dFull = iso => day(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
export const t12 = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const dShort = iso => day(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })

function Stocks({ it, bySym, cap }) {
  const [all, setAll] = useState(false)
  const list = it.stocks.filter(s => fits(bySym[s], cap))
  const shown = all ? list : list.slice(0, SHOW)
  return <div className={'pn-grp ' + it.effect}><div className="pn-lab">{EFFECT[it.effect]}</div>
    <div className="pn-body"><div className="pn-why">{it.why}</div>
      {list.length > 0 && <div className="pn-chips">{shown.map(s => <span key={s} className="pn-chip" title={it.named.includes(s) ? 'Named in the headline' : 'Works in this sector'}>
        <StockLink symbol={s} company={bySym[s].company}>{it.named.includes(s) && '★ '}{bySym[s].company}</StockLink>
        {bySym[s].cap && <i title={CAP[bySym[s].cap]}>{bySym[s].cap}</i>}{bySym[s].fo && <i className="fo" title="Has futures and options">F&O</i>}
        {isNum(bySym[s].pct_prev) && <i title="Change today"><Pct v={bySym[s].pct_prev} /></i>}</span>)}
        {list.length > SHOW && <button className="btn sm" onClick={() => setAll(a => !a)}>{all ? 'Less' : `+${list.length - SHOW} more`}</button>}</div>}</div></div>
}

function When({ i }) {
  if (i.time) return <span className="t">{t12(i.time)}</span>
  if (i.seen) return <span className="t" title="The source gives only a date. This is when we first saw it.">seen {t12(i.seen)}</span>
  return null
}

export default function Policy({ live }) {
  const [loaded, setLoaded] = useState(false)
  const res = usePoll(() => api('/api/policy-news').then(d => { if (!d.loading) setLoaded(true); return d }), loaded ? 300000 : 4000, [loaded])
  const [view, setView] = useSessionState('policy.view', 'news')
  const [period, setPeriod] = useSessionState('policy.period', 7)
  const [type, setType] = useSessionState('policy.type', '')
  const [sector, setSector] = useSessionState('policy.sector', '')
  const [effect, setEffect] = useSessionState('policy.effect', '')
  const [cap, setCap] = useSessionState('policy.cap', '')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const d = res.data
  // name and size from the server; F&O tag and a fresher % from the live feed when the stock is in it
  const bySym = useMemo(() => {
    const m = {}, lv = Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s]))
    Object.entries(d?.stocks || {}).forEach(([s, x]) => { m[s] = { company: x.name, cap: x.cap, fo: lv[s]?.fo, pct_prev: lv[s]?.pct_prev ?? x.pct } })
    return m
  }, [live, d])
  const idx = useMemo(() => Object.fromEntries((live?.sectors || []).map(s => [s.symbol, s])), [live])
  const inPeriod = useMemo(() => (d?.items || []).filter(i => i.date > isoDaysAgo(period)), [d, period])
  const types = useMemo(() => [...new Set(inPeriod.map(i => i.type))].sort(), [inPeriod])
  const sectors = useMemo(() => {
    const m = {}
    inPeriod.forEach(i => { const s = m[i.sector] ||= { name: i.sector, index: i.index, n: 0, types: {}, last: i }; s.n++; s.types[i.type] = (s.types[i.type] || 0) + 1 })
    return Object.values(m).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
  }, [inPeriod])
  const sp = useSort('n'), ixPct = i => i && idx[i]?.quote?.pct_prev, mostly = s => Object.entries(s.types).sort((a, b) => b[1] - a[1])[0][0]
  const secRows = sortRows(sectors, sp.sort.key, sp.sort.dir, { move: s => ixPct(s.index), mostly, last: s => s.last.date })
  const needle = q.trim().toLowerCase()
  const rows = inPeriod.filter(i => (!type || i.type === type) && (!sector || i.sector === sector) && (!effect || i.effect === effect) && (!cap || i.stocks.some(s => fits(bySym[s], cap)))
    && (!needle || (i.title + ' ' + i.agency + ' ' + i.sector + ' ' + i.stocks.map(s => s + ' ' + (bySym[s]?.company || '')).join(' ') + ' ' + (i.points || []).join(' ')).toLowerCase().includes(needle)))
  const move = index => { const v = index && idx[index]?.quote?.pct_prev; return isNum(v) ? <Pct v={v} /> : null }
  const filtered = type || sector || effect || cap || q
  const clear = () => { setType(''); setSector(''); setEffect(''); setCap(''); setQ('') }

  return <div className="policy">
    <div className="page-title"><h1>Policy News</h1>
      <span className="muted small">Cabinet, ministries, RBI and SEBI · official releases{d?.checked_at && <> · checked {istTime(d.checked_at)} IST</>}</span></div>
    <Section title={view === 'news' ? 'Announcements' : 'By Sector'} subtitle={d ? `${rows.length} of ${inPeriod.length} announcements in the last ${period} days` : 'Loading…'}
      right={<Seg options={[{ value: 'news', label: 'Latest' }, { value: 'sectors', label: 'By sector' }]} value={view} onChange={setView} />}>
      <div className="pn-bar">
        <Seg options={PERIODS} value={period} onChange={v => { setPeriod(v); setLimit(PAGE) }} />
        {view === 'news' && <>
          <Seg options={TONES} value={effect} onChange={setEffect} />
          <Seg options={CAPS} value={cap} onChange={setCap} />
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
        : view === 'sectors' ? <div className="tbl-wrap"><table className="tbl compact pn-sec"><thead><tr><SortTh label="Sector" k="name" {...sp} defaultDir="asc" /><SortTh label="News" k="n" {...sp} num /><SortTh label="Sector today" k="move" {...sp} num /><SortTh label="Mostly" k="mostly" {...sp} defaultDir="asc" hide="c-hide" /><SortTh label="Latest" k="last" {...sp} /></tr></thead>
          <tbody>{secRows.map(s => <tr key={s.name} className="click" onClick={() => { clear(); setSector(s.name); setView('news') }}>
            <td className="strong"><button className="link-btn">{s.name}</button></td><td className="num strong">{s.n}</td><td className="num">{move(s.index) || <span className="muted">—</span>}</td>
            <td className="c-hide">{mostly(s)}</td><td className="pn-last"><span className="muted">{dShort(s.last.date)}</span> {s.last.title}</td></tr>)}</tbody></table></div>
        : !rows.length ? <Empty>No announcement matches these filters.</Empty>
        : <>{rows.slice(0, limit).map(i => <article key={i.id} className="pn-item">
          <div className="pn-rail"><span className="d">{dFull(i.date)}</span><When i={i} /><span className="k">{badge(i)}</span><span className={'k tone ' + i.effect}>{TONE[i.effect]}</span></div>
          <div className="pn-main">
            <h3><a href={i.url} target="_blank" rel="noopener noreferrer">{i.title}</a></h3>
            <div className="pn-meta">{i.agency} · <button className="link-btn" onClick={() => setSector(i.sector)} title={`Show only ${i.sector}`}>{i.sector}</button> {move(i.index)} · {i.type}{i.amount && <> · <b>{i.amount}</b></>}</div>
            {i.points?.length ? <ul className="pn-pts">{i.points.map(p => <li key={p}>{marked(p)}</li>)}</ul> : i.summary && <p className="pn-sum">{i.summary}</p>}
            <Stocks it={i} bySym={bySym} cap={cap} />
            <div className="pn-src">Source: <a href={i.url} target="_blank" rel="noopener noreferrer">{SOURCE[i.src]}</a>{i.words > 0 && ` · full text ${Math.max(1, Math.round(i.words / 220))} min read`}</div></div></article>)}
          {rows.length > limit && <button className="btn pn-more" onClick={() => setLimit(l => l + PAGE)}>Show more ({rows.length - limit})</button>}</>}
    </Section>
    <PageNote>Headlines, times and key points come from the official sites: Press Information Bureau (all ministries and the Cabinet), RBI and SEBI. SEBI gives only a headline and a date.
      The points are sentences picked from the release by word rules and sometimes shortened (…), so an important detail can be missing: read the full release before you decide.
      The sector, stocks, reason and Bullish / Bearish / Neutral tag are added automatically by matching words, so some will be wrong or missing. The tag is about the news, not the share price, and is not a buy or sell suggestion.</PageNote>
  </div>
}
