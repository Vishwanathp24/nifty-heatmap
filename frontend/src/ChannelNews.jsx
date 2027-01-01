import React, { useMemo, useState } from 'react'
import { Empty, Pct, Section, Seg, SortTh, StockLink, useSort } from './components.jsx'
import { PageNote } from './guide-parts.jsx'
import { CAP, CAPS, dFull, fits, t12 } from './Policy.jsx'
import { ago, fresh } from './StockNews.jsx'
import { api, isNum, istTime, sortRows, usePoll, useSessionState } from './lib.js'

// Channel News: headlines from business news channels with a link to each story (backend/channel_news.py).
// Same ledger look as Stock News. Headlines only: the stories belong to the channels.
const PERIODS = [{ value: 1, label: '24 hours' }, { value: 3, label: '3 days' }]
const PAGE = 40
const count = (list, key) => { const m = {}; list.forEach(i => { m[i[key]] = (m[i[key]] || 0) + 1 }); return Object.entries(m).sort((a, b) => b[1] - a[1]) }
const Out = ({ url, children }) => <a href={url} target="_blank" rel="noopener noreferrer">{children}</a>

// Stock Calls: buy / sell price, target and stop-loss a broker gave on a channel. Shown on this computer only: the public
// site gives no targets or stop-losses (the server answers local requests only, backend/channel_calls.py).
const LOCAL = ['127.0.0.1', 'localhost'].includes(window.location.hostname)
const VIEWS = [{ value: 'news', label: 'Headlines' }, { value: 'calls', label: 'Stock Calls' }]
const CALLS = [{ value: '', label: 'All' }, { value: 'Buy', label: 'Buy', tone: 'up' }, { value: 'Sell', label: 'Sell', tone: 'down' }, { value: 'Hold', label: 'Hold' }]
const inr = v => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const Rs = ({ v }) => v?.length ? <>₹{v.map(inr).join(' – ')}</> : <span className="muted">–</span>

function StockCalls({ live, right }) {
  const res = usePoll(() => api('/api/channel-calls'), 60000)
  const [call, setCall] = useSessionState('cnews.call', '')
  const [sl, setSl] = useSessionState('cnews.sl', false)
  const [fo, setFo] = useSessionState('cnews.fo', false)
  const [q, setQ] = useState('')
  const lv = useMemo(() => Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s])), [live])
  const all = res.data?.items || [], needle = q.trim().toLowerCase()
  const sp = useSort('at')
  const rows = sortRows(all.filter(c => (!call || c.call === call) && (!sl || c.stop.length) && (!fo || lv[c.symbol]?.fo) && (!needle || `${c.symbol || ''} ${c.name} ${c.by || ''}`.toLowerCase().includes(needle))), sp.sort.key, sp.sort.dir, { now: c => lv[c.symbol]?.ltp || c.ltp })
  return <Section title="Stock Calls" subtitle={res.data ? `${rows.length} of ${all.length} calls in the last 7 days · only on this computer` : 'Loading…'} right={right}>
    <div className="pn-bar">
      <Seg options={CALLS} value={call} onChange={setCall} />
      <label className="cn-check"><input type="checkbox" checked={fo} onChange={e => setFo(e.target.checked)} /> F&O only</label>
      <label className="cn-check"><input type="checkbox" checked={sl} onChange={e => setSl(e.target.checked)} /> With stop-loss only</label>
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search stock or broker" aria-label="Search" />
    </div>
    {!res.data ? <Empty>{res.error || 'Loading calls…'}</Empty> : !rows.length ? <Empty>{all.length ? 'No call matches these filters.' : 'No call found in the last 7 days.'}</Empty>
      : <div className="tbl-wrap"><table className="tbl cn-calls"><thead><tr><SortTh label="Stock" k="name" {...sp} defaultDir="asc" /><SortTh label="Call" k="call" {...sp} defaultDir="asc" /><SortTh label="Buy / sell price" k="entry.0" {...sp} num /><SortTh label="Target" k="target.0" {...sp} num /><SortTh label="Stop-loss" k="stop.0" {...sp} num />
        <SortTh label="Price in story" k="price" {...sp} num title="The share price the story mentions. It is not a buy price." /><SortTh label="Price now" k="now" {...sp} num /><SortTh label="Given by" k="by" {...sp} defaultDir="asc" /><SortTh label="Published" k="at" {...sp} /></tr></thead>
        <tbody>{rows.map(c => { const s = lv[c.symbol], now = s?.ltp || c.ltp; return <tr key={c.url + c.name + c.by + c.target}>
          <td>{c.symbol ? <StockLink symbol={c.symbol} company={c.name}>{c.name}</StockLink> : c.name}{s?.fo && <span className="cn-fo" title="Has futures and options">F&O</span>}</td>
          <td><b className={c.call === 'Buy' ? 'up' : c.call === 'Sell' ? 'down' : ''}>{c.call || <span className="muted">–</span>}</b></td>
          <td className="num"><Rs v={c.entry} /></td><td className="num"><Rs v={c.target} /></td><td className="num"><Rs v={c.stop} /></td>
          <td className="num"><Rs v={c.price ? [c.price] : []} /></td>
          <td className="num">{now ? <>₹{inr(now)}</> : <span className="muted">–</span>}</td>
          <td>{c.by || <span className="muted">Not named</span>}</td>
          <td><Out url={c.url}>{c.src}</Out> <span className="muted small">{dFull(c.at.slice(0, 10)).slice(0, 6)}, {t12(c.at.slice(11))}</span></td></tr> })}</tbody></table></div>}
    <p className="muted small cn-note">A dash means the story gave no number: nothing is worked out or guessed. Most are long-term broker targets, not intraday calls. Numbers are read by word rules and can be wrong, so open the story to check.
      These are the brokers' opinions, not advice from this dashboard.</p>
  </Section>
}

export default function ChannelNews({ live }) {
  const [view, setView] = useSessionState('cnews.view', 'news')
  const [period, setPeriod] = useSessionState('cnews.period', 1)
  const [ready, setReady] = useState(false)
  const res = usePoll(() => api('/api/channel-news?days=' + period).then(d => { if (!d.loading) setReady(true); return d }), ready ? 60000 : 4000, [period, ready])
  const [src, setSrc] = useSessionState('cnews.src', '')
  const [topic, setTopic] = useSessionState('cnews.topic', '')
  const [cap, setCap] = useSessionState('cnews.cap', '')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const d = res.data
  const bySym = useMemo(() => {
    const m = {}, lv = Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s]))
    Object.entries(d?.stocks || {}).forEach(([s, x]) => { m[s] = { ...x, fo: lv[s]?.fo, pct: lv[s]?.pct_prev ?? x.pct } })
    return m
  }, [live, d])
  const all = d?.items || []
  const topics = useMemo(() => count(all, 'topic'), [d])
  const needle = q.trim().toLowerCase()
  const on = (i, s) => i.src === s || i.also.some(a => a.src === s)
  const rows = all.filter(i => (!src || on(i, src)) && (!topic || i.topic === topic) && (!cap || i.stocks.some(s => fits(bySym[s], cap)))
    && (!needle || (i.title + ' ' + i.stocks.map(s => s + ' ' + bySym[s]?.name).join(' ')).toLowerCase().includes(needle)))
  const label = PERIODS.find(p => p.value === period).label

  const views = LOCAL ? <Seg options={VIEWS} value={view} onChange={setView} /> : null
  return <div className="policy snews">
    <div className="page-title"><h1>Channel News</h1>
      <span className="muted small">Headlines from business news channels{d?.checked_at && <> · checked {istTime(d.checked_at)} IST</>}</span></div>
    {LOCAL && view === 'calls' ? <StockCalls live={live} right={views} /> : <Section title="Latest Headlines" subtitle={d ? `${rows.length} of ${all.length} headlines in the last ${label}` : 'Loading…'} right={views}>
      <div className="pn-bar">
        <Seg options={PERIODS} value={period} onChange={v => { setPeriod(v); setLimit(PAGE) }} />
        <Seg options={CAPS} value={cap} onChange={setCap} />
        <select value={src} onChange={e => setSrc(e.target.value)} aria-label="Channel"><option value="">All channels</option>
          {(d?.channels || []).map(c => <option key={c} value={c}>{c} ({all.filter(i => on(i, c)).length})</option>)}</select>
        <select value={topic} onChange={e => setTopic(e.target.value)} aria-label="Topic"><option value="">All topics</option>
          {topic && !topics.some(t => t[0] === topic) && <option>{topic}</option>}{topics.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}</select>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search stock or word" aria-label="Search" />
        {(src || topic || cap || q) && <button className="btn sm" onClick={() => { setSrc(''); setTopic(''); setCap(''); setQ('') }}>Clear filters</button>}
      </div>
      {d?.errors?.length > 0 && <div className="muted small pn-warn">Could not be reached at the last check: {d.errors.join(', ')}. Newer headlines may be missing.</div>}
      {!d ? <Empty>{res.error || 'Loading headlines…'}</Empty>
        : !all.length ? <Empty>{d.loading ? 'Collecting headlines from the channels…' : `No headline in the last ${label}.`}</Empty>
        : !rows.length ? <Empty>No headline matches these filters.</Empty>
        : <>{rows.slice(0, limit).map(i => <article key={i.url} className="pn-item">
          <div className="pn-rail"><span className="d">{t12(i.at.slice(11))}</span><span className="t">{dFull(i.at.slice(0, 10))}</span>
            {fresh(i.at) && <span className="k new">New</span>}</div>
          <div className="pn-main">
            <h3><Out url={i.url}>{i.title}</Out></h3>
            <div className="pn-meta"><b>{i.src}</b> · <button className="link-btn" onClick={() => setTopic(i.topic)} title={`Show only ${i.topic}`}>{i.topic}</button>{ago(i.at) && ' · ' + ago(i.at)}
              {i.also.length > 0 && <> · Also on {i.also.map((a, n) => <React.Fragment key={a.url}>{n > 0 && ', '}<Out url={a.url}>{a.src}</Out></React.Fragment>)}</>}</div>
            {i.stocks.length > 0 && <div className="pn-chips cn-chips">{i.stocks.map(s => { const b = bySym[s] || {}; return <span key={s} className="pn-chip">
              <StockLink symbol={s} company={b.name || s}>{b.name || s}</StockLink>
              {b.cap && <i title={CAP[b.cap]}>{b.cap}</i>}{b.fo && <i className="fo" title="Has futures and options">F&O</i>}
              {isNum(b.pct) && <i title="Change today, from the previous close"><Pct v={b.pct} /></i>}</span> })}</div>}</div></article>)}
          {rows.length > limit && <button className="btn pn-more" onClick={() => setLimit(l => l + PAGE)}>Show more ({rows.length - limit})</button>}</>}
    </Section>}
    <PageNote>Headlines, times and links come from the channels' own news feeds; the stories belong to them. Topics and stock names are added by word rules, so some will be wrong or missing.
      Stock tips are left out where the headline shows them. Not a buy or sell suggestion.</PageNote>
  </div>
}
