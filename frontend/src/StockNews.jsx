import React, { useMemo, useState } from 'react'
import { Empty, Pct, Section, Seg, StockLink } from './components.jsx'
import { PageNote } from './guide-parts.jsx'
import { CAP, CAPS, dFull, fits, marked, t12, TONE, TONES } from './Policy.jsx'
import { api, isNum, istTime, usePoll, useSessionState } from './lib.js'

// Stock News: company filings on NSE that can matter to a share price (backend/stock_news.py, stock_news_rules.py).
// Same ledger look as Policy News: time and tone on the left, the company and NSE's summary on the right.
const PERIODS = [{ value: 1, label: '24 hours' }, { value: 3, label: '3 days' }, { value: 7, label: '7 days' }]
const PAGE = 40
export const ago = at => {
  const m = Math.floor((Date.now() - new Date(at.replace(' ', 'T') + ':00+05:30')) / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : ''
}
export const fresh = at => Date.now() - new Date(at.replace(' ', 'T') + ':00+05:30') < 15 * 60000

export default function StockNews({ live }) {
  const [period, setPeriod] = useSessionState('snews.period', 1)
  const [ready, setReady] = useState(false)
  const res = usePoll(() => api('/api/stock-news?days=' + period).then(d => { if (!d.loading) setReady(true); return d }), ready ? 30000 : 4000, [period, ready])
  const [tone, setTone] = useSessionState('snews.tone', '')
  const [cap, setCap] = useSessionState('snews.cap', '')
  const [kind, setKind] = useSessionState('snews.kind', '')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const d = res.data
  const bySym = useMemo(() => {
    const m = {}, lv = Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s]))
    Object.entries(d?.stocks || {}).forEach(([s, x]) => { m[s] = { cap: x.cap, fo: lv[s]?.fo, pct: lv[s]?.pct_prev ?? x.pct } })
    return m
  }, [live, d])
  const all = d?.items || []
  const kinds = useMemo(() => { const m = {}; all.forEach(i => { m[i.kind] = (m[i.kind] || 0) + 1 }); return Object.entries(m).sort((a, b) => b[1] - a[1]) }, [d])
  const needle = q.trim().toLowerCase()
  const rows = all.filter(i => (!tone || i.tone === tone) && (!kind || i.kind === kind) && fits(bySym[i.symbol], cap)
    && (!needle || (i.symbol + ' ' + i.company + ' ' + i.kind + ' ' + i.points.join(' ')).toLowerCase().includes(needle)))
  const label = PERIODS.find(p => p.value === period).label

  return <div className="policy snews">
    <div className="page-title"><h1>Stock News</h1>
      <span className="muted small">Company filings on NSE{d?.checked_at && <> · checked {istTime(d.checked_at)} IST</>}</span></div>
    <Section title="Latest Filings" subtitle={d ? `${rows.length} of ${all.length} filings in the last ${label}` : 'Loading…'}>
      <div className="pn-bar">
        <Seg options={PERIODS} value={period} onChange={v => { setPeriod(v); setLimit(PAGE) }} />
        <Seg options={TONES} value={tone} onChange={setTone} />
        <Seg options={CAPS} value={cap} onChange={setCap} />
        <select value={kind} onChange={e => setKind(e.target.value)} aria-label="Type of news"><option value="">All types</option>
          {kind && !kinds.some(k => k[0] === kind) && <option>{kind}</option>}{kinds.map(([k, n]) => <option key={k} value={k}>{k} ({n})</option>)}</select>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search stock or word" aria-label="Search" />
        {(tone || cap || kind || q) && <button className="btn sm" onClick={() => { setTone(''); setCap(''); setKind(''); setQ('') }}>Clear filters</button>}
      </div>
      {d?.error && <div className="muted small pn-warn">NSE could not be reached at the last check: the newest filings may be missing.</div>}
      {!d ? <Empty>{res.error || 'Loading filings…'}</Empty>
        : !all.length ? <Empty>{d.loading ? 'Collecting the last 7 days of filings from NSE (about 20 seconds)…' : `No price-relevant filing in the last ${label}. Try a longer period.`}</Empty>
        : !rows.length ? <Empty>No filing matches these filters.</Empty>
        : <>{rows.slice(0, limit).map(i => { const s = bySym[i.symbol] || {}; return <article key={i.id} className="pn-item">
          <div className="pn-rail"><span className="d">{t12(i.at.slice(11))}</span><span className="t">{dFull(i.at.slice(0, 10))}</span>
            {fresh(i.at) ? <span className="k new">New</span> : null}<span className={'k tone ' + i.tone}>{TONE[i.tone]}</span></div>
          <div className="pn-main">
            <h3 className="sn-h"><StockLink symbol={i.symbol} company={i.company}>{i.company}</StockLink>
              {s.cap && <i title={CAP[s.cap]}>{s.cap}</i>}{s.fo && <i className="fo" title="Has futures and options">F&O</i>}{isNum(s.pct) && <i title="Change today, from the previous close"><Pct v={s.pct} /></i>}</h3>
            <div className="pn-meta"><button className="link-btn" onClick={() => setKind(i.kind)} title={`Show only ${i.kind}`}><b>{i.kind}</b></button> · {i.symbol}{ago(i.at) && ' · ' + ago(i.at)}</div>
            {i.points.length ? <ul className="pn-pts">{i.points.map(p => <li key={p}>{marked(p)}</li>)}</ul>
              : <p className="pn-sum muted">NSE has published no summary for this filing{i.url ? ': open the document for the details.' : '.'}</p>}
            <div className="pn-src">Source: {i.url ? <a href={i.url} target="_blank" rel="noopener noreferrer">NSE filing</a> : 'NSE'} · {i.subject}</div></div></article> })}
          {rows.length > limit && <button className="btn pn-more" onClick={() => setLimit(l => l + PAGE)}>Show more ({rows.length - limit})</button>}</>}
    </Section>
    <PageNote>Times, subjects and summaries are the ones shown on NSE's corporate announcements page. A summary can miss something important: open the filing before you decide.
      Routine filings are left out and the type and Bullish / Bearish / Neutral tag are added by word rules, so some will be wrong or missing. The tag is about the news, not the share price: the price may already have moved. Not a buy or sell suggestion.</PageNote>
  </div>
}
