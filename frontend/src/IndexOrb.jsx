import React, { useMemo } from 'react'
import { Empty, IndexLink, Seg } from './components.jsx'
import { oiSentiment, shares } from './Pcr.jsx'
import { api, fmtNum, isNum, istTime, usePersistentState, usePoll } from './lib.js'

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
    {isNum(g.or_high) && <div className="iorb-hl muted">H {Math.round(g.or_high).toLocaleString('en-IN')} · L {Math.round(g.or_low).toLocaleString('en-IN')}</div>}
  </td>
}

// OI Change for the three indices (nearest expiry, change in open interest since the previous close), over
// ATM ± 5 / 10 / 20 strikes or every strike. Positive call OI = call writing (resistance), put OI = put writing (support).
const OI_WIN = [{ value: 5, label: '±5' }, { value: 10, label: '±10' }, { value: 20, label: '±20' }, { value: 0, label: 'All' }]
const OI_IDX = [['NIFTY', 'NIFTY 50'], ['BANKNIFTY', 'NIFTY BANK'], ['SENSEX', 'SENSEX']]
function oiSum(row, w) {  // row = one index from /api/index-oi (sums worked out on the server)
  const x = row?.w?.[String(w)]
  if (!x) return null
  return { ...x, expiry: row.expiry, pcr: x.co ? x.po / x.co : null, chgRatio: x.cc > 0 && x.pc > 0 ? x.pc / x.cc : null, sent: oiSentiment(x.cc, x.pc) }
}
function IndexOi() {
  const [w, setW] = usePersistentState('iorb.oiWin2', 10)
  const res = usePoll(() => api('/api/index-oi'), 60000, [])  // one ~1 KB request for all three indices
  const sums = useMemo(() => OI_IDX.map(([sym]) => oiSum(res.data?.rows?.[sym], w)), [res.data, w])
  const sg = v => <b className={v > 0 ? 'up' : v < 0 ? 'down' : ''}>{v > 0 ? '+' : ''}{shares(v)}</b>
  return <section className="panel iorb iorb-oi">
    <div className="panel-head"><h3>OI Change · Nifty 50, Bank Nifty, Sensex</h3>
      <Seg value={w} onChange={setW} options={OI_WIN.map(o => ({ ...o, title: o.value ? `ATM ± ${o.value} strikes` : 'Every strike in the chain' }))} />
      <span className="muted small">Change in open interest since the previous close · nearest expiry · OI in units (contracts × lot)</span></div>
    <div className="tbl-wrap"><table className="tbl iorb-tbl">
      <thead><tr><th>Index</th><th title="Nearest expiry and the strikes counted">Expiry</th><th className="num" title="Change in call OI (call writing = resistance above)">Call OI chg</th><th className="num" title="Change in put OI (put writing = support below)">Put OI chg</th>
        <th className="num" title="Put OI change ÷ call OI change (when both rose)">PCR OI chg</th><th className="num" title="Put OI ÷ call OI in the same strikes">PCR</th><th className="num">Call OI</th><th className="num">Put OI</th><th>OI read</th></tr></thead>
      <tbody>{OI_IDX.map(([sym, name], j) => { const s = sums[j], err = res.error || res.data?.rows?.[sym]?.error
        return <tr key={sym}><td><IndexLink name={name} className="strong" /></td>
          {!s ? <td colSpan={8} className="muted small">{err ? (sym === 'SENSEX' ? 'Sensex option chain not available (BSE blocks this data)' : 'Option chain unavailable right now') : 'Loading…'}</td> : <>
            <td className="small"><b>{(s.expiry || '').split(',')[0].replace(/ \d{4}$/, '')}</b><div className="muted">{fmtNum(s.lo, 0)}–{fmtNum(s.hi, 0)}</div></td>
            <td className="num">{sg(s.cc)}</td><td className="num">{sg(s.pc)}</td>
            <td className="num">{isNum(s.chgRatio) ? s.chgRatio.toFixed(2) : '—'}</td><td className="num">{isNum(s.pcr) ? s.pcr.toFixed(2) : '—'}</td>
            <td className="num muted">{shares(s.co)}</td><td className="num muted">{shares(s.po)}</td>
            <td className={{ bull: 'up', bear: 'down', neutral: 'amber' }[s.sent.key] + ' strong'} title={s.sent.why}>{s.sent.label}{isNum(s.sent.pct) ? <div className="muted small">{s.sent.key === 'bear' ? 'calls' : 'puts'} {s.sent.pct}%</div> : null}</td></>}
        </tr> })}</tbody></table></div>
    <p className="muted small">Bullish = put writers lead the fresh OI (support building below); Bearish = call writers lead (resistance above); Neutral = close to even or both sides unwinding. Read it with the ORB above: a breakout with put writing behind it is better supported. A positioning read, not a buy/sell signal.</p>
  </section>
}

export default function IndexOrb() {
  const res = usePoll(() => api('/api/index-orb'), 30000, [])
  const d = res.data
  return <><section className="panel iorb">
    <div className="panel-head"><h3>Index ORB · Nifty 50, Bank Nifty, Sensex</h3>
      <span className="muted small">Opening-range breakouts with the pullback · 5-minute closes · Yahoo 1-minute data{d ? ` · ${istTime(d.at)} IST` : ''}</span></div>
    {!d ? <Empty>{res.error || 'Loading index ORB…'}</Empty> : <div className="tbl-wrap"><table className="tbl iorb-tbl iorb-main">
      <thead><tr><th>Index</th><th>LTP</th>{[5, 15, 30, 60].map(m => <th key={m}>{RNG[m]} ORB</th>)}</tr></thead>
      <tbody>{d.rows.map(r => <tr key={r.name}>
        <td><IndexLink name={r.name} className="strong" /></td>
        <td className="iorb-ltp">{r.error ? '—' : <><b>{fmtNum(r.ltp)}</b><div className={'small ' + (r.pct > 0 ? 'up' : r.pct < 0 ? 'down' : 'muted')}>{isNum(r.pct) ? (r.pct > 0 ? '+' : '') + r.pct.toFixed(2) + '%' : ''}</div></>}</td>
        {r.error ? <td colSpan={4} className="muted">Data unavailable right now</td> : r.ranges.map(g => <Cell key={g.orm} g={g} />)}
      </tr>)}</tbody></table></div>}
    <p className="muted small">Breakout = first 5-minute candle after the range that closes above its high (breakdown: below its low). Pullback = price comes back to the broken level (within 0.15%). Pullback held = a later 5-minute candle closes beyond the break candle again: the retest worked. Failed = back inside the range. A read of price action, not a buy/sell signal.</p>
  </section><IndexOi /></>
}
