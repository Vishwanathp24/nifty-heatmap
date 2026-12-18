import React from 'react'
import { Empty, IndexLink } from './components.jsx'
import { api, fmtNum, isNum, istTime, usePoll } from './lib.js'

// ORB Scanner > Index ORB: Nifty 50, Bank Nifty and Sensex on the 5, 15, 30 and 60-minute opening ranges,
// with the pullback (retest of the broken level) that often follows a breakout.
const STATE = {
  held: { word: 'Pullback held', tone: 'strong' },
  pullback: { word: 'Pulling back', tone: 'amber' },
  extended: { word: 'No pullback yet', tone: 'soft' },
  failed: { word: 'Failed', tone: 'muted' },
  inside: { word: 'Inside range', tone: 'muted' },
  forming: { word: 'Range forming', tone: 'muted' },
  waiting: { word: 'Waiting', tone: 'muted' },
}
const RNG = { 5: '5 Min', 15: '15 Min', 30: '30 Min', 60: '1 Hour' }

function Cell({ g }) {
  const st = STATE[g.state] || STATE.waiting
  const up = g.signal === 'BREAKOUT', dn = g.signal === 'BREAKDOWN'
  const tone = st.tone === 'muted' ? 'muted' : st.tone === 'amber' ? 'amber' : up ? 'up' : dn ? 'down' : ''
  return <td className={'iorb-cell ' + (g.state === 'held' ? (up ? 'held-up' : 'held-dn') : '')} title={g.label}>
    {g.signal && g.state !== 'failed' && <div className={'iorb-sig ' + (up ? 'up' : 'down')}>{up ? '▲ Breakout' : '▼ Breakdown'} <small>{g.break_time}</small></div>}
    {g.state === 'failed' && <div className="iorb-sig muted">{up ? '▲' : '▼'} {up ? 'Breakout' : 'Breakdown'} {g.break_time}</div>}
    <div className={'iorb-state ' + tone}><b>{st.word}</b>{g.state === 'held' ? ` ${g.held_time}` : g.state === 'pullback' ? ` (touched ${g.touch_time})` : g.state === 'failed' && g.failed_time ? ` ${g.failed_time}` : ''}</div>
    {isNum(g.or_high) && <div className="muted small">H {fmtNum(g.or_high)} · L {fmtNum(g.or_low)}</div>}
  </td>
}

export default function IndexOrb() {
  const res = usePoll(() => api('/api/index-orb'), 30000, [])
  const d = res.data
  return <section className="panel iorb">
    <div className="panel-head"><h3>Index ORB · Nifty 50, Bank Nifty, Sensex</h3>
      <span className="muted small">Opening-range breakouts with the pullback · 5-minute closes · Yahoo 1-minute data{d ? ` · ${istTime(d.at)} IST` : ''}</span></div>
    {!d ? <Empty>{res.error || 'Loading index ORB…'}</Empty> : <div className="tbl-wrap"><table className="tbl iorb-tbl">
      <thead><tr><th>Index</th><th className="num">LTP</th>{[5, 15, 30, 60].map(m => <th key={m}>{RNG[m]} ORB</th>)}</tr></thead>
      <tbody>{d.rows.map(r => <tr key={r.name}>
        <td><IndexLink name={r.name} className="strong" /></td>
        <td className="num">{r.error ? '—' : <>{fmtNum(r.ltp)} <span className={r.pct > 0 ? 'up' : r.pct < 0 ? 'down' : ''}>{isNum(r.pct) ? (r.pct > 0 ? '+' : '') + r.pct.toFixed(2) + '%' : ''}</span></>}</td>
        {r.error ? <td colSpan={4} className="muted">Data unavailable right now</td> : r.ranges.map(g => <Cell key={g.orm} g={g} />)}
      </tr>)}</tbody></table></div>}
    <p className="muted small">Breakout = first 5-minute candle after the range that closes above its high (breakdown: below its low). Pullback = price comes back to the broken level (within 0.15%). Pullback held = a later 5-minute candle closes beyond the break candle again: the retest worked. Failed = back inside the range. A read of price action, not a buy/sell signal.</p>
  </section>
}
