import React, { useMemo, useState } from 'react'
import { AdText, Drawer, Empty, Section, Seg } from './components.jsx'
import { api, fmtVol, isNum, istTime, tone, usePersistentState, usePoll } from './lib.js'

// PCR (OI) = total put open interest ÷ total call open interest, read from the option sellers'
// side: heavy put writing = support below (bullish), heavy call writing = resistance above
// (bearish). A market-mood meter, not a buy/sell signal.
export const PCR_ZONES = [
  { max: 0.7, key: 'oversold', label: 'Oversold / Bounce zone', tone: 'up', kid: '▲ May go up',
    text: 'Market has fallen a lot, fear is high and call sellers are heavy — bounce or short covering becomes more likely.' },
  { max: 1.0, key: 'bearish', label: 'Bearish → Neutral', tone: 'amber', kid: '▼ Weak, may dip',
    text: 'Call writers are still active — pressure on the market; rises may see selling.' },
  { max: 1.3, key: 'bullish', label: 'Healthy Bullish', tone: 'up', kid: '▲ Going up steady',
    text: 'Put writers are strong — big traders expect the market to hold; usually a healthy uptrend.' },
  { max: 1.5, key: 'strong', label: 'Strong Bullish (stretching)', tone: 'up', kid: '▲ Up, may slow down',
    text: 'Put writing is heavy; the market is getting stretched — watch for the 1.5+ risk zone.' },
  { max: Infinity, key: 'overbought', label: 'Overbought / Risk zone', tone: 'down', kid: '▼ May fall',
    text: 'Market has run up fast and the crowd is one-sided bullish — profit booking, reversal or sharp correction risk rises.' },
]
export const pcrZone = v => isNum(v) ? PCR_ZONES.find(z => v < z.max) : null

// Small gauge icon for a PCR reading: a half dial from 0.4 to 1.9 coloured by zone (green bounce zone,
// amber bearish to neutral, green bullish, red overbought) with a needle at the current value.
export function PcrGauge({ v, size = 30 }) {
  if (!isNum(v)) return null
  const lo = 0.4, hi = 1.9, cx = 20, cy = 19, r = 15
  const pt = (x, rr = r) => { const a = Math.PI * (1 - (Math.min(hi, Math.max(lo, x)) - lo) / (hi - lo)); return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)] }
  const arc = (a, b) => { const [x1, y1] = pt(a), [x2, y2] = pt(b); return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}` }
  const segs = [[0.4, 0.7, 'var(--up)'], [0.7, 1.0, 'var(--amber)'], [1.0, 1.5, 'var(--up)'], [1.5, 1.9, 'var(--down)']]
  const [nx, ny] = pt(v, r - 3)
  return <svg className="pcr-gauge" width={size} height={size * 0.6} viewBox="0 0 40 24" aria-hidden="true">
    {segs.map(([a, b, c]) => <path key={a} d={arc(a + 0.015, b - 0.015)} stroke={c} strokeWidth="5" fill="none" opacity={v >= a && v < b || (b === 1.9 && v >= 1.9) || (a === 0.4 && v < 0.4) ? 1 : 0.7} />)}
    <line x1={cx} y1={cy} x2={nx.toFixed(2)} y2={ny.toFixed(2)} stroke="var(--ink)" strokeWidth="2.6" strokeLinecap="round" />
    <circle cx={cx} cy={cy} r="3" fill="var(--ink)" />
  </svg>
}

// Short guide used in "How to read this" (Index Options) and the meter's details.
export function PcrGuide() {
  return <div className="pcr-guide">
    <div><b>PCR (OI)</b> = total put OI ÷ total call OI — a market-mood meter read from the option sellers' side
      (more put writing = support below, more call writing = resistance above).</div>
    <div className="pcr-zones">{PCR_ZONES.map((z, i) => <span key={z.key} className={'pcr-z ' + z.tone}>
      <b>{i === 0 ? '< 0.7' : i === PCR_ZONES.length - 1 ? '> 1.5' : `${PCR_ZONES[i - 1].max} – ${z.max}`}</b> {z.label}</span>)}</div>
    <div>Low PCR = fear high = bounce chance · High PCR = greed high = correction risk. Rising PCR = bullish strength building; falling PCR = bullish momentum weakening.
      Best read with support / resistance (low PCR + strong support = better reversal chance; high PCR + strong resistance = profit-booking risk) and confirmed by price and OI shifts — never a buy/sell signal on its own.</div>
  </div>
}

// Nifty PCR for the nearest expiry (shared by the meter and the Sector Heatmap card). It uses the same
// strikes around the at-the-money strike as the OI Change panel (±10 by default), the way option-chain
// sites show it; the whole-chain figure (every listed strike) is kept as a side note.
export function usePcr() {
  const { d, e, s } = useOiChange()
  const v = s?.pcr
  return d && isNum(v) ? { v, zone: pcrZone(v), expiry: e.expiry_ist.split(',')[0], full: e.pcr_oi, all: d.pcr_oi, span: spanText(s), at: d.fetched_at, ...levels(d, e) } : null
}
const spanText = s => s ? `strikes ${s.lo.toLocaleString('en-IN')}–${s.hi.toLocaleString('en-IN')}` : ''

// Support / resistance from the option chain: strike with the highest put OI (support) and call OI
// (resistance) for the nearest expiry.
function levels(d, e) {
  const st = (e?.strikes || []).filter(r => r.c || r.p)
  if (!st.length) return { spot: d?.spot }
  const sup = st.reduce((a, r) => r.p > a.p ? r : a), res = st.reduce((a, r) => r.c > a.c ? r : a)
  return { spot: d.spot, support: sup.k, resistance: res.k }
}

// "Common interpretation" table and the decision check: PCR alone is never a buy / sell trigger.
const PCR_TABLE = [
  ['Below 0.7', 'Call OI dominates', 'Potentially bearish'],
  ['0.7 – 1.0', 'Relatively balanced to bearish', 'Wait for price confirmation'],
  ['1.0 – 1.3', 'Relatively balanced to bullish', 'Check trend and OI changes'],
  ['Above 1.3', 'High put-to-call OI ratio', 'Check for extremes and reversals'],
]
const rowOf = v => v < 0.7 ? 0 : v < 1.0 ? 1 : v <= 1.3 ? 2 : 3
const fmtK = v => isNum(v) ? v.toLocaleString('en-IN') : '—'

export function pcrCheck(p) {
  if (!p) return null
  const { v, spot, support, resistance } = p
  const reading = v > 1.3 ? `${v.toFixed(2)} is a high reading — heavy put positioning (often support), but an extreme can also mean crowded positioning. Treat it as a reason for caution, not an automatic sell signal.`
    : v < 0.7 ? `${v.toFixed(2)} is a low reading — call OI dominates; wait for price to confirm before acting on it.`
    : v < 1.0 ? `${v.toFixed(2)} is balanced to bearish — wait for price confirmation.`
    : `${v.toFixed(2)} is balanced to bullish — check the trend and OI changes.`
  let state = 'wait', status = 'Wait — price is between support and resistance; no confirmation either way.'
  if (isNum(spot) && isNum(resistance) && spot > resistance) { state = 'ce'; status = `Bullish breakout condition met — Nifty ${fmtK(Math.round(spot))} is above the ${fmtK(resistance)} resistance (highest call OI). The CE side applies only while it sustains above it.` }
  else if (isNum(spot) && isNum(support) && spot < support) { state = 'pe'; status = `Support broken — Nifty ${fmtK(Math.round(spot))} is below the ${fmtK(support)} support (highest put OI). The PE side applies only while it sustains below it.` }
  return { reading, state, status, row: rowOf(v) }
}

export function PcrDecision({ p }) {
  const c = pcrCheck(p)
  if (!c) return null
  return <div className="pcr-dec">
    <b>PCR decision guide</b>
    <table className="tbl compact pcr-dec-tbl"><thead><tr><th>PCR (OI)</th><th>Common interpretation</th><th>Response</th></tr></thead>
      <tbody>{PCR_TABLE.map((r, i) => <tr key={r[0]} className={i === c.row ? 'on' : ''}><td className="strong">{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td></tr>)}</tbody></table>
    <div><b>Now:</b> {c.reading}</div>
    <div className="pcr-dec-levels">Support (highest put OI) <b className="up">{fmtK(p.support)}</b> · Spot <b>{fmtK(isNum(p.spot) ? Math.round(p.spot) : null)}</b> · Resistance (highest call OI) <b className="down">{fmtK(p.resistance)}</b> · expiry {p.expiry}</div>
    <div className={'pcr-dec-status ' + c.state}>{c.status}</div>
    <ul className="pcr-dec-rules">
      <li><b>CE side</b> — only if Nifty's price action confirms a bullish reversal or breakout (sustains above resistance).</li>
      <li><b>PE side</b> — only if Nifty breaks support and sustains below it.</li>
      <li><b>Wait</b> — if price is moving sideways or PCR conflicts with price action.</li>
    </ul>
    <div className="muted small">Ranges are rough guides, not fixed rules — PCR levels vary by expiry, market conditions and data provider. Never trade on PCR alone: confirm option-chain changes, support / resistance and price action. Not a buy/sell recommendation.</div>
  </div>
}

// Meter shown on every page except Crypto: Nifty PCR for the nearest expiry, zone bar and meaning.
export function PcrMeter({ compact = false, noPcr = false }) {
  const { d, e, s } = useOiChange()
  const [open, setOpen] = useState(false)
  const v = s?.pcr
  const z = pcrZone(v)
  if (!d || !z) return null
  const pos = Math.max(0, Math.min(100, (v - 0.4) / (1.9 - 0.4) * 100))  // scale 0.4 … 1.9
  if (compact) return <span className={'pcr-mini ' + z.tone} title={z.text}>
    <span className="pcr-k">Nifty PCR (OI)</span> <b className="pcr-v">{v.toFixed(2)}</b> <span className={'pcr-pill ' + z.tone}>{z.label}</span>
    <span className="pcr-bar">{[0.7, 1.0, 1.3, 1.5].map(t => <i key={t} className="pcr-tick" style={{ left: (t - 0.4) / 1.5 * 100 + '%' }} />)}<i className="pcr-mark" style={{ left: pos + '%' }} /></span></span>
  const k = n => Math.round(n).toLocaleString('en-IN')
  const ok = isNum(e.move) && isNum(d.spot)
  return <div className="pcr-row">
    <div className={'pcr-two' + (noPcr ? ' em-only' : '')}>
      {!noPcr && <div className={'pcr-meter tinted ' + z.tone}>
        <div className="pcr-main">
          <span className="pcr-k">Nifty PCR (OI)</span>
          <b className="pcr-v">{v.toFixed(2)}</b>
          <span className={'pcr-pill ' + z.tone}>{z.label}</span><span className={'pcr-kid ' + z.tone}>{z.kid}</span><PcrGauge v={v} size={52} />
          <span className="pcr-bar" title="< 0.7 oversold · 0.7–1.0 bearish→neutral · 1.0–1.3 healthy bullish · 1.3–1.5 strong · > 1.5 overbought">
            {[0.7, 1.0, 1.3, 1.5].map(t => <i key={t} className="pcr-tick" style={{ left: (t - 0.4) / 1.5 * 100 + '%' }} />)}
            <i className="pcr-mark" style={{ left: pos + '%' }} /></span>
          <button className="btn sm" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'What is PCR?'}</button>
        </div>
        <div className="pcr-sub"><span className="pcr-text muted small">{z.text}</span>
          <span className="muted small">Expiry {e.expiry_ist.split(',')[0]} · {spanText(s)} · all strikes {isNum(e.pcr_oi) ? e.pcr_oi.toFixed(2) : '—'} · all expiries {isNum(d.pcr_oi) ? d.pcr_oi.toFixed(2) : '—'} · {istTime(d.fetched_at)} IST</span></div>
      </div>}
      <div className="pcr-meter tinted em" title="From option prices (at-the-money implied volatility): about a 2-in-3 chance Nifty ends this expiry inside the range. Not a prediction.">
        <div className="pcr-main"><span className="pcr-k">Expected Move</span>
          <b className="pcr-v">{ok ? '±' + k(e.move) : '—'}</b>
          {ok && <span className="pcr-pill em-pill">±{e.move_pct.toFixed(2)}%</span>}</div>
        <div className="pcr-sub"><span className="small"><b>{ok ? `${k(d.spot - e.move)} – ${k(d.spot + e.move)}` : ''}</b></span>
          <span className="muted small">Nifty range to expiry {e.expiry_ist.split(',')[0]} (options)</span></div>
      </div>
    </div>
    {open && !noPcr && <div className={'pcr-meter ' + z.tone}><PcrGuide /><PcrDecision p={{ v, ...levels(d, e), expiry: e.expiry_ist.split(',')[0] }} /></div>}
  </div>
}

// Nifty PCR inside the Market Bias panel (Market Overview): reading, zone, bar, meaning and the
// support / resistance status, with "What is PCR?" opening the guide and decision table.
export function PcrInBias() {
  const { d, e, s } = useOiChange()
  const [open, setOpen] = useState(false)
  const v = s?.pcr, z = pcrZone(v)
  if (!d || !z) return null
  const pos = Math.max(0, Math.min(100, (v - 0.4) / (1.9 - 0.4) * 100))
  const p = { v, ...levels(d, e), expiry: e.expiry_ist.split(',')[0] }, c = pcrCheck(p)
  return <div className={'pcr-in-bias pcr-meter tinted ' + z.tone}>
    <div className="pcr-main">
      <span className="pcr-k">Nifty PCR (OI)</span>
      <b className="pcr-v">{v.toFixed(2)}</b>
      <span className={'pcr-pill ' + z.tone}>{z.label}</span><span className={'pcr-kid ' + z.tone}>{z.kid}</span><PcrGauge v={v} size={52} />
      <span className="pcr-bar" title="< 0.7 oversold · 0.7–1.0 bearish→neutral · 1.0–1.3 healthy bullish · 1.3–1.5 strong · > 1.5 overbought">
        {[0.7, 1.0, 1.3, 1.5].map(t => <i key={t} className="pcr-tick" style={{ left: (t - 0.4) / 1.5 * 100 + '%' }} />)}
        <i className="pcr-mark" style={{ left: pos + '%' }} /></span>
      <button className="btn sm" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'What is PCR?'}</button>
    </div>
    <div className="pcr-sub"><span className="pcr-text muted small">{z.text}</span></div>
    <div className={'pcr-dec-status small ' + c.state}>{c.status}</div>
    <div className="muted small">Expiry {p.expiry} · {spanText(s)} · all strikes {isNum(e.pcr_oi) ? e.pcr_oi.toFixed(2) : '—'} · {istTime(d.fetched_at)} IST</div>
    {open && <><PcrGuide /><PcrDecision p={p} /></>}
  </div>
}

const biasClass = l => l === 'BULLISH' ? 'bull' : l === 'BEARISH' ? 'bear' : 'neutral'

export function MarketBias({ bias }) {
  return <Section title="Market Bias" subtitle="Breadth-based read of the current session" className="bias-section">
    <div className="bias-grid">
      <div className={'bias-main ' + biasClass(bias.label)}>
        <div className="k">Overall Market Bias</div>
        <div className="bias-label">{bias.label}</div>
        <div className="bias-score">Score {bias.score > 0 ? '+' : ''}{bias.score} / 5</div>
        <div className="bias-scale">+3 to +5 Bullish · −2 to +2 Neutral · −3 to −5 Bearish</div>
      </div>
      <table className="tbl compact bias-table">
        <thead><tr><th>Component</th><th>Reading</th></tr></thead>
        <tbody>{bias.components.map(c => <tr key={c.key}>
          <td>{c.label}</td><td className={'strong ' + tone(c.points)} title={c.basis}><AdText text={c.detail} /></td>
        </tr>)}</tbody>
      </table>
    </div>
    <PcrInBias />
  </Section>
}

// A small card of the top strip that opens its full details in a side panel on click.
function DetailCard({ tone: t, title, tip, head, children, detail }) {
  const [open, setOpen] = useState(false)
  return <>
    <div className={'mcard clickable ' + (t || '')} role="button" tabIndex={0} onClick={() => setOpen(true)}
      onKeyDown={ev => (ev.key === 'Enter' || ev.key === ' ') && (ev.preventDefault(), setOpen(true))} title={(tip ? tip + '\n\n' : '') + 'Click for the details.'}>
      <div className="mk">{head || title}</div>{children}
    </div>
    <Drawer open={open} onClose={() => setOpen(false)} title={title} wide>{open && <div className="ol-drawer">{detail()}</div>}</Drawer>
  </>
}
const num = v => isNum(v) ? v.toLocaleString('en-IN') : '—'
const share = (a, b) => a + b ? a / (a + b) * 100 : null
const LEAN = { up: 'BULLISH', down: 'BEARISH', amber: 'NEUTRAL' }
const leanOf = pct => pct == null ? '' : pct >= 55 ? 'up' : pct <= 45 ? 'down' : 'amber'

// Overall Market: advances vs declines of every stock traded on NSE (its Market Statistics). 55% or more of the
// moving stocks up = Bullish, 45% or less = Bearish, in between = Neutral.
function MarketCard({ breadth, bias }) {
  const m = usePoll(() => api('/api/market-stats'), 60000, []).data
  const t = leanOf(m && share(m.up, m.down))
  return <DetailCard tone={'mall ' + t} title="Overall Market" detail={() => <MarketDetail m={m} breadth={breadth} bias={bias} />}>
    <div className="mv mv-side"><span>{LEAN[t] || '—'}</span>
      {m && <span className="mside"><span><b className="up">▲ {num(m.up)}</b><b className="down">▼ {num(m.down)}</b></span><span><b>Unch</b>{num(m.unch)} <b>Total</b>{num(m.total)}</span></span>}</div>
  </DetailCard>
}

function MarketDetail({ m, breadth, bias }) {
  if (!m) return <Empty>NSE market statistics are not available right now.</Empty>
  const pct = share(m.up, m.down), t = leanOf(pct)
  const groups = [['All NSE stocks', m.up, m.down], ['F&O stocks', breadth?.fo?.up, breadth?.fo?.down], ['Nifty 50', breadth?.nifty50?.up, breadth?.nifty50?.down], ['Sectors', breadth?.sectors?.up, breadth?.sectors?.down]].filter(g => isNum(g[1]))
  const b = bias?.label
  const compare = !b || !t ? null : b === LEAN[t] ? `Market Bias is ${b} too: the big stocks and the whole market agree.`
    : `Market Bias is ${b}, the whole market is ${LEAN[t]}: the move in the big stocks is not shared equally by the rest.`
  return <>
    <div className={'bias-main ' + ({ up: 'bull', down: 'bear' }[t] || 'neutral')}>
      <div className="k">Overall Market</div><div className="bias-label">{LEAN[t] || '—'}</div>
      <div className="bias-score">{isNum(pct) ? pct.toFixed(1) + '% of the stocks that moved are up' : ''}</div>
      <div className="bias-scale">55% or more Bullish · 45% to 55% Neutral · 45% or less Bearish</div>
    </div>
    <div className="md-facts">
      {[['Stocks traded', m.total], ['Advances', m.up, 'up'], ['Declines', m.down, 'down'], ['Unchanged', m.unch, 'amber'], ['At 52-week high', m.high52, 'up'], ['At 52-week low', m.low52, 'down'], ['In upper circuit', m.upper, 'up'], ['In lower circuit', m.lower, 'down']]
        .filter(f => isNum(f[1])).map(([l, v, c]) => <div key={l}><span>{l}</span><b className={c || ''}>{num(v)}</b></div>)}
    </div>
    <h4>How widely is the move shared?</h4>
    <table className="tbl compact"><thead><tr><th>Group</th><th className="num">Up</th><th className="num">Down</th><th className="num">% up</th><th>Read</th></tr></thead>
      <tbody>{groups.map(([l, u, dn]) => { const s = share(u, dn), k = leanOf(s); return <tr key={l}><td className="strong">{l}</td><td className="num up">{num(u)}</td><td className="num down">{num(dn)}</td><td className="num">{isNum(s) ? s.toFixed(0) + '%' : '—'}</td><td className={'strong ' + k}>{LEAN[k] || '—'}</td></tr> })}</tbody></table>
    {compare && <p>{compare}</p>}
    <p className="muted small">NSE Market Statistics, as on {m.as_of} IST. % up = advances ÷ (advances + declines). Circuit = the price hit its limit for the day. A count of stocks, not a buy / sell signal.</p>
  </>
}

function ExpectedMoveDetail({ d }) {
  const rows = (d?.expiries || []).filter(x => isNum(x.move))
  const e = rows[0]
  if (!e || !isNum(d.spot)) return <Empty>Loading the Nifty option chain…</Empty>
  const k = n => Math.round(n).toLocaleString('en-IN'), day = d.spot * e.atm_iv / 100 / Math.sqrt(365)
  const lv = levels(d, e)
  return <>
    <div className="bias-main neutral em-main">
      <div className="k">Nifty by {e.expiry_ist.split(',')[0]}</div><div className="bias-label">±{k(e.move)}</div>
      <div className="bias-score">{k(d.spot - e.move)} to {k(d.spot + e.move)}</div>
      <div className="bias-scale">About a 2-in-3 chance Nifty ends this expiry inside the range</div>
    </div>
    <div className="md-facts">
      {[['Nifty now', k(d.spot)], ['Usual one-day move', '±' + k(day)], ['Wide range (about 95%)', `${k(d.spot - 2 * e.move)} – ${k(d.spot + 2 * e.move)}`], ['ATM implied volatility', isNum(e.atm_iv) ? e.atm_iv.toFixed(2) + '%' : '—'],
        ['India VIX', isNum(d.dvol) ? d.dvol.toFixed(2) : null], ['Support (highest put OI)', num(lv.support)], ['Resistance (highest call OI)', num(lv.resistance)], ['Max pain', num(e.max_pain)]]
        .filter(f => f[1]).map(([l, v]) => <div key={l}><span>{l}</span><b>{v}</b></div>)}
    </div>
    <h4>Range for each expiry</h4>
    <table className="tbl compact"><thead><tr><th>Expiry</th><th className="num">Days left</th><th className="num">Move</th><th className="num">%</th><th className="num">Range</th></tr></thead>
      <tbody>{rows.map(x => <tr key={x.code}><td className="strong">{x.expiry_ist.split(',')[0]}</td><td className="num">{x.days < 1 ? '<1' : Math.round(x.days)}</td><td className="num">±{k(x.move)}</td><td className="num">±{x.move_pct.toFixed(2)}%</td><td className="num strong">{k(d.spot - x.move)} – {k(d.spot + x.move)}</td></tr>)}</tbody></table>
    <p className="muted small">Worked out from option prices: Nifty × at-the-money implied volatility × √(days left ÷ 365). It gives the size of the move, not the direction, and news can push Nifty outside it. NSE option chain, {istTime(d.fetched_at)} IST. Not a prediction or a buy / sell signal.</p>
  </>
}

function PcrDetail() {
  const { d, e, s } = useOiChange()
  if (!d || !isNum(s?.pcr)) return <Empty>Loading the Nifty option chain…</Empty>
  return <><PcrMeterBox d={d} e={e} s={s} /><PcrGuide /><PcrDecision p={{ v: s.pcr, ...levels(d, e), expiry: e.expiry_ist.split(',')[0] }} /></>
}
function PcrMeterBox({ d, e, s }) {
  const z = pcrZone(s.pcr)
  return <>
    <div className={'bias-main ' + ({ up: 'bull', down: 'bear' }[z.tone] || 'neutral')}>
      <div className="k">Nifty PCR (OI) · expiry {e.expiry_ist.split(',')[0]}</div><div className="bias-label">{s.pcr.toFixed(2)} <PcrGauge v={s.pcr} size={62} /></div>
      <div className="bias-score">{z.label} · {z.kid}</div><div className="bias-scale">{z.text}</div>
    </div>
    <div className="md-facts">
      {[['Strikes counted', `${num(s.lo)} – ${num(s.hi)}`], ['Put OI', shares(s.po)], ['Call OI', shares(s.co)], ['At the open', isNum(s.open) ? s.open.toFixed(2) : '—'], ['All strikes', isNum(e.pcr_oi) ? e.pcr_oi.toFixed(2) : '—'], ['All expiries', isNum(d.pcr_oi) ? d.pcr_oi.toFixed(2) : '—']]
        .map(([l, v]) => <div key={l}><span>{l}</span><b>{v}</b></div>)}
    </div>
  </>
}

// Top strip as small 2-line cards (name, then value), 2 per row: Market Bias, Nifty OI
// Change, Nifty PCR (OI), Expected Move + Market Outlook (children). Breadth and FII / DII are not repeated
// here: they have their own panels on Market Overview.
export function MiniCards({ bias, breadth, fiiDii, nifty, always = false, children }) {
  const res = usePoll(() => api('/api/index-options?symbol=NIFTY'), 30000, [])
  const { s } = useOiChange()
  const d = res.data, e = d?.expiries?.[0], v = s?.pcr, z = pcrZone(v)
  const k = n => Math.round(n).toLocaleString('en-IN')
  const em = e && isNum(e.move) && isNum(d.spot)
  const b = bias?.label
    const card = (key, tone, label, value, tip, side, title, detail) => <DetailCard key={key} tone={tone} head={label} title={title} tip={tip} detail={detail}>
    {side ? <div className="mv mv-side"><span>{value}</span><span className="mside">{side}</span></div> : <div className="mv">{value}</div>}</DetailCard>
  // calls / puts as "a/b" with one unit when both share it (3.68Cr/3.64Cr -> 3.68/3.64Cr)
  const pair = (a, b, sg) => { const f = v => (sg && v > 0 ? '+' : '') + shares(v), x = f(a), y = f(b), ua = x.replace(/[−+\d.,]/g, ''), ub = y.replace(/[−+\d.,]/g, '')
    return ua && ua === ub ? x.slice(0, -ua.length) + '/' + y : x + '/' + y }
  return <div className={'mini-cards ' + (always === 'full' ? 'always f-only' : always ? 'always' : 'c-only')}>  {/* f-only: Full data view on phones / tablets */}
    <MarketCard breadth={breadth} bias={bias} />
    {card('bias', b === 'BULLISH' ? 'up' : b === 'BEARISH' ? 'down' : 'amber', 'Market Bias',
      <>{b || 'N/A'} {isNum(bias?.score) && <small>{bias.score > 0 ? '+' : ''}{bias.score} / 5</small>}</>, undefined, null, 'Market Bias',
      () => bias?.components ? <MarketBias bias={bias} /> : <Empty>Loading live market data…</Empty>)}
    {card('oi', s && { bull: 'up', bear: 'down' }[s.sent.key] || (s ? 'amber' : ''), <>Nifty OI<span className="mk-long"> Change</span> <LeanTag l={oiLean(s, nifty, bias)} /></>,
      <>{s ? s.sent.label : '—'}</>,
      s && `${oiLean(s, nifty, bias)?.why}\n\n${s.sent.why}${isNum(s.sent.pct) ? ` (${s.sent.key === 'bear' ? 'calls' : 'puts'} ${s.sent.pct}% of fresh OI)` : ''}\nOI change today: calls ${s.cc > 0 ? '+' : ''}${shares(s.cc)}, puts ${s.pc > 0 ? '+' : ''}${shares(s.pc)}\nTotal OI: calls ${shares(s.co)}, puts ${shares(s.po)}\nStrikes ${s.lo.toLocaleString('en-IN')}–${s.hi.toLocaleString('en-IN')}, OI in shares.`,
      s && <><span><b>Chg</b> {pair(s.cc, s.pc, true)}</span><span><b>OI</b> {pair(s.co, s.po)}</span></>, 'Nifty OI Change', () => <OiChange nifty={nifty} bias={bias} />)}
    {card('pcr', z?.tone, 'Nifty PCR (OI)', <>{z ? v.toFixed(2) : '—'} {z && <small>{z.kid}</small>}{z && <PcrGauge v={v} size={62} />}</>, z ? `${z.label}: ${z.text} (${spanText(s)}; all strikes ${isNum(e.pcr_oi) ? e.pcr_oi.toFixed(2) : '—'})` : undefined, null, 'Nifty PCR (OI)', () => <PcrDetail />)}
    {card('em', 'em', 'Expected Move', em ? <>±{k(e.move)} <small>{k(d.spot - e.move)}–{k(d.spot + e.move)}</small></> : '—',
      'From option prices (at-the-money implied volatility): about a 2-in-3 chance Nifty ends this expiry inside the range. Not a prediction.', null, 'Expected Move', () => <ExpectedMoveDetail d={d} />)}
    {children}
  </div>
}

// Nifty PCR card (Sector Heatmap top row, Market Overview beside India VIX).
export function PcrCard() {
  const pcr = usePcr()
  return <>
    <div className={'card hm-card pcr-card ' + (pcr?.zone.tone || '')}>
      <div className="card-k">Nifty PCR (OI)</div>
      <div className="card-v">{pcr ? pcr.v.toFixed(2) : '—'} {pcr && <span className={'pcr-pill ' + pcr.zone.tone}>{pcr.zone.label}</span>}{pcr && <span className={'pcr-kid ' + pcr.zone.tone}>{pcr.zone.kid}</span>}{pcr && <PcrGauge v={pcr.v} size={56} />}</div>
      <div className="card-n">{pcr ? <>{pcr.zone.text} <span className="muted">Expiry {pcr.expiry} · {pcr.span} · all strikes {isNum(pcr.full) ? pcr.full.toFixed(2) : '—'}</span></> : 'Loading…'}</div>
      {pcr && (() => { const c = pcrCheck(pcr); return <div className={'pcr-dec-status small ' + c.state} title="Support = highest put OI strike, resistance = highest call OI strike (nearest expiry)">
        {c.state === 'wait' ? `Wait — inside ${pcr.support?.toLocaleString('en-IN')} support / ${pcr.resistance?.toLocaleString('en-IN')} resistance` : c.state === 'ce' ? `Above ${pcr.resistance?.toLocaleString('en-IN')} resistance — CE side only if it sustains` : `Below ${pcr.support?.toLocaleString('en-IN')} support — PE side only if it sustains`}</div> })()}
    </div>
  </>
}

// Nifty OI change (nearest expiry, strikes around ATM), the same read as StockMojo's Open Interest
// panel: today's change in call vs put OI, total OI, PCR now vs at the open, and a sentiment from
// the OI change. Read from the option writers' side like the PCR zones: fresh put OI = support
// being built (bullish), fresh call OI = resistance being built (bearish). OI is in shares (contracts × lot).
export const OI_RANGES = [{ value: 5, label: '±5' }, { value: 10, label: '±10' }, { value: 20, label: '±20' }, { value: 0, label: 'All' }]
export const shares = v => (v < 0 ? '−' : '') + fmtVol(Math.abs(v)).replace(' ', '')

export function oiSentiment(cc, pc) {
  if (pc > 0 && cc <= 0) return { key: 'bull', label: 'Bullish', why: 'Put OI is being added while call OI is cut — writers building support, not resistance.' }
  if (cc > 0 && pc <= 0) return { key: 'bear', label: 'Bearish', why: 'Call OI is being added while put OI is cut — writers building resistance, not support.' }
  if (cc <= 0 && pc <= 0) return { key: 'neutral', label: 'Neutral', why: 'OI is falling on both sides — positions are being closed (unwinding), no fresh conviction.' }
  const share = pc / (pc + cc)
  const pct = Math.round(Math.max(share, 1 - share) * 100)
  if (share >= 0.6) return { key: 'bull', label: 'Bullish', pct, why: `Puts are ${pct}% of the fresh OI — put writing (support) outweighs call writing.` }
  if (share <= 0.4) return { key: 'bear', label: 'Bearish', pct, why: `Calls are ${pct}% of the fresh OI — call writing (resistance) outweighs put writing.` }
  return { key: 'neutral', label: 'Neutral', pct: Math.round(share * 100), why: `Fresh OI is close to even (puts ${Math.round(share * 100)}%) — no clear side.` }
}

// OI lean: which option side today's open-interest change favours, confirmed by price. Option writers' fresh
// positions are read as support (puts written) or resistance (calls written); a lean is shown only when the
// OI is one-sided (60%+ of fresh OI), Nifty is not moving against it since the open and Market Bias does not
// point the other way. A reading, not a trade.
export function oiLean(s, nifty, bias) {
  if (!s) return null
  const mv = nifty?.pct_open, b = bias?.label
  if (s.sent.key === 'bull' && b === 'BEARISH') return { key: 'wait', tag: 'Wait', why: 'Put writers lead the fresh OI, but Market Bias is Bearish: the signals disagree, so no side is favoured.' }
  if (s.sent.key === 'bear' && b === 'BULLISH') return { key: 'wait', tag: 'Wait', why: 'Call writers lead the fresh OI, but Market Bias is Bullish: the signals disagree, so no side is favoured.' }
  if (s.sent.key === 'bull') return isNum(mv) && mv < -0.2
    ? { key: 'wait', tag: 'Wait', why: `Put writers lead the fresh OI (support building), but Nifty is ${mv.toFixed(2)}% since the open: wait for price to agree.` }
    : { key: 'ce', tag: 'CE side ▲', why: 'Put writers lead the fresh OI (support building below) and Nifty is not falling: the OI favours the upside (CE side). Confirm with price before acting.' }
  if (s.sent.key === 'bear') return isNum(mv) && mv > 0.2
    ? { key: 'wait', tag: 'Wait', why: `Call writers lead the fresh OI (resistance building), but Nifty is +${mv.toFixed(2)}% since the open: wait for price to agree.` }
    : { key: 'pe', tag: 'PE side ▼', why: 'Call writers lead the fresh OI (resistance building above) and Nifty is not rising: the OI favours the downside (PE side). Confirm with price before acting.' }
  return { key: 'wait', tag: 'Wait', why: 'Fresh call and put OI are close to even: the OI does not favour either side yet.' }
}
const LeanTag = ({ l }) => l && <span className={'oi-lean ' + l.key} title={l.why}>{l.tag}</span>

export function OiBars({ title, c, p, signed }) {
  const max = Math.max(Math.abs(c), Math.abs(p)) || 1
  return <div className="oi-bars">
    <div className="oi-bars-k">{title}</div>
    <div className="oi-bars-plot">{[['CALL', c, 'call'], ['PUT', p, 'put']].map(([l, v, k]) => <div key={k} className="oi-bar-col">
      <span className="oi-bar-v">{signed && v > 0 ? '+' : ''}{shares(v)}</span>
      <i className={'oi-bar ' + k + (v < 0 ? ' neg' : '')} style={{ height: Math.max(2, Math.abs(v) / max * 100) + '%' }} />
      <span className="oi-bar-l">{l}</span></div>)}</div>
  </div>
}

// Shared by the Market Overview panel and the Sector Heatmap card; the strike range is one setting.
export function useOiChange() {
  const res = usePoll(() => api('/api/index-options?symbol=NIFTY'), 30000, [])
  const [range, setRange] = usePersistentState('oiRange', 10)
  const d = res.data, e = d?.expiries?.[0]
  const s = useMemo(() => {
    const ch = e?.chain || []
    if (!ch.length || !d.lot) return null
    const i = Math.max(0, ch.findIndex(r => r.k === e.atm_strike))
    const w = range ? ch.slice(Math.max(0, i - range), i + range + 1) : ch
    const sum = (side, k) => w.reduce((a, r) => a + (Number(r[side][k]) || 0), 0) * d.lot
    const cc = sum('call', 'oi_chg'), pc = sum('put', 'oi_chg'), co = sum('call', 'oi'), po = sum('put', 'oi')
    const pcr = co ? po / co : null, open = co - cc ? (po - pc) / (co - cc) : null
    return { cc, pc, co, po, pcr, open, chgRatio: cc > 0 && pc > 0 ? pc / cc : null, lo: w[0].k, hi: w[w.length - 1].k, sent: oiSentiment(cc, pc) }
  }, [d, e, range])
  return { res, d, e, s, range, setRange }
}

const pcrDelta = s => isNum(s.open) && isNum(s.pcr) && <span className={s.pcr >= s.open ? 'up' : 'down'}> ({s.pcr >= s.open ? '+' : ''}{(+s.pcr.toFixed(2) - +s.open.toFixed(2)).toFixed(2)})</span>

// Ribbon pill for the pages without the full panel.
export function OiPill() {
  const { s } = useOiChange()
  if (!s) return null
  const tone = { bull: 'bull', bear: 'bear', neutral: 'neutral' }[s.sent.key]
  return <span className={'bias-pill ' + tone} title={s.sent.why}>
    <span className="hide-m">Nifty </span>OI Change: {s.sent.label}
    <span className="hide-m">{isNum(s.sent.pct) ? ` (${s.sent.key === 'bear' ? 'calls' : 'puts'} ${s.sent.pct}%)` : ''} · C {s.cc > 0 ? '+' : ''}{shares(s.cc)} / P {s.pc > 0 ? '+' : ''}{shares(s.pc)}</span></span>
}

// Compact card for the Sector Heatmap top row (beside Market Bias).
export function OiCard({ nifty, bias }) {
  const { e, s, range } = useOiChange()
  const tone = s ? { bull: 'up', bear: 'down', neutral: 'amber' }[s.sent.key] : ''
  const max = s ? Math.max(Math.abs(s.cc), Math.abs(s.pc)) || 1 : 1
  return <div className={'card hm-card oi-card ' + tone} title={s ? s.sent.why : ''}>
    <div className="card-k">Nifty OI Change <LeanTag l={oiLean(s, nifty, bias)} /></div>
    <div className={'card-v ' + tone}>{s ? s.sent.label : '—'} {isNum(s?.sent.pct) && <small>({s.sent.key === 'bear' ? 'calls' : 'puts'} {s.sent.pct}%)</small>}</div>
    {s ? <>
      {[['Call', s.cc, 'call'], ['Put', s.pc, 'put']].map(([l, v, k]) => <div key={k} className="oi-hbar">
        <span>{l}</span><i className={'oi-bar ' + k + (v < 0 ? ' neg' : '')} style={{ width: Math.max(2, Math.abs(v) / max * 100) + '%' }} /><b>{v > 0 ? '+' : ''}{shares(v)}</b></div>)}
      <div className="card-n">PCR <b>{s.pcr?.toFixed(2) ?? '—'}</b>{pcrDelta(s)} · PCR OI chg <b>{s.chgRatio ? s.chgRatio.toFixed(2) : '—'}</b>
        <span className="muted"> · ATM {range ? '±' + range : 'all strikes'} · exp {e.expiry_ist.split(',')[0]}</span></div>
    </> : <div className="card-n">Loading…</div>}
  </div>
}

export function OiChange({ nifty, bias }) {
  const { res, d, e, s, range, setRange } = useOiChange()
  const move = nifty?.pct_prev
  const verb = !isNum(move) ? '' : move > 0.1 ? 'up' : move < -0.1 ? 'down' : 'flat'
  const priceRead = !s || !verb ? null
    : s.sent.key === 'bull' ? (verb === 'up' ? 'Price is rising with it — the OI backs the up move.' : verb === 'down' ? 'But price is falling — writers are defending lower levels; watch whether support holds.' : 'Price is flat — support is being built under a range.')
    : s.sent.key === 'bear' ? (verb === 'down' ? 'Price is falling with it — the OI backs the down move.' : verb === 'up' ? 'But price is rising — writers are capping it from above; watch whether resistance holds.' : 'Price is flat — resistance is being built over a range.')
    : 'Wait for price to pick a side.'
  return <Section title="Nifty OI Change" subtitle={e ? `Change in open interest this session · expiry ${e.expiry_ist.split(',')[0]} · strikes ${s ? `${s.lo.toLocaleString('en-IN')}–${s.hi.toLocaleString('en-IN')}` : '…'} · ${istTime(d.fetched_at)} IST` : 'Nearest Nifty expiry, NSE option chain'}
    right={<Seg options={OI_RANGES.map(o => ({ ...o, title: o.value ? `ATM ± ${o.value} strikes` : 'Every strike in the chain' }))} value={range} onChange={setRange} />} className="oi-section">
    {!s ? <Empty>{res.error || 'Loading the Nifty option chain…'}</Empty> : <div className="oi-grid">
      <div className={'bias-main oi-sent ' + s.sent.key}>
        <div className="k">Market Sentiment (OI)</div>
        <div className="bias-label">{s.sent.label}</div>
        {isNum(s.sent.pct) && <div className="bias-score">{s.sent.key === 'bear' ? 'Calls' : 'Puts'} {s.sent.pct}% of fresh OI</div>}
        <div className="oi-lean-row">OI lean <LeanTag l={oiLean(s, nifty, bias)} /></div>
        <div className="oi-pcr">PCR <b>{s.pcr?.toFixed(2) ?? '—'}</b>{pcrDelta(s)}
          <br />PCR OI change <b>{s.chgRatio ? s.chgRatio.toFixed(2) : '—'}</b></div>
      </div>
      <OiBars title="Open Interest Change" c={s.cc} p={s.pc} signed />
      <OiBars title="Total Open Interest" c={s.co} p={s.po} />
      <div className="oi-read">
        <b>Analysis</b>
        <p>Calls {s.cc > 0 ? '+' : ''}{shares(s.cc)}, puts {s.pc > 0 ? '+' : ''}{shares(s.pc)} since the previous close. {s.sent.why}</p>
        {priceRead && <p>{isNum(move) && <>Nifty {move > 0 ? '+' : ''}{move.toFixed(2)}%: </>}{priceRead}</p>}
        {isNum(s.open) && <p>PCR moved from {s.open.toFixed(2)} at the open to {s.pcr.toFixed(2)}.</p>}
        <p><b>OI lean: {oiLean(s, nifty, bias).tag}.</b> {oiLean(s, nifty, bias).why}</p>
        <p className="muted small">PCR OI change = put OI change ÷ call OI change. OI in shares (contracts × lot {d.lot}). A positioning read, not a buy/sell signal.</p>
      </div>
    </div>}
  </Section>
}
