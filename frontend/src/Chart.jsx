import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { findSignals, SIG, SIGNALS } from './chartpat.js'
import { Empty, Seg } from './components.jsx'
import { api, isNum, istTime, usePersistentState, usePoll, useSessionState } from './lib.js'
import OptionTools, { BIAS_VIEW, BUYER, FIT, NONE, VIEWS, legPrice, refStrikes, setMoney } from './OptionTools.jsx'

// Live chart shared by Crypto -> Live Chart (OKX, $) and Intraday Scanner -> Live Chart (NSE via
// Yahoo, INR): candles with volume, session-break lines, drag back in time (older candles load as
// you go), scroll to zoom, and the multi-timeframe indicator table beside it. Times are IST.

export const CHART_TFS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '3h', '4h', '1D', '1W', '1M']
const LONG_TF = new Set(['1D', '1W', '1M'])
const ORB_TF = new Set(['1m', '3m', '5m', '15m'])  // timeframes fine enough to show the 15-minute opening range
// Supertrend at every candle (chart: ATR 11, multiplier 2; same rules as the backend's indicator table, which uses 10 / 3):
// {v, dir} with dir 1 = up (line below price), -1 = down (line above price); null before the ATR exists.
function supertrendSeries(cs, n = 10, mult = 3) {
  const out = new Array(cs.length).fill(null)
  if (cs.length < n + 1) return out
  const tr = cs.map((b, i) => i ? Math.max(b.h - b.l, Math.abs(b.h - cs[i - 1].c), Math.abs(b.l - cs[i - 1].c)) : b.h - b.l)
  let atr = tr.slice(0, n).reduce((t, v) => t + v, 0) / n, fub = null, flb = null, dir = null
  for (let k = n - 1; k < cs.length; k++) {
    if (k > n - 1) atr = (atr * (n - 1) + tr[k]) / n
    const hl2 = (cs[k].h + cs[k].l) / 2, ub = hl2 + mult * atr, lb = hl2 - mult * atr
    const pc = k ? cs[k - 1].c : cs[k].c
    fub = fub == null || ub < fub || pc > fub ? ub : fub
    flb = flb == null || lb > flb || pc < flb ? lb : flb
    if (dir == null) dir = cs[k].c > fub ? 1 : -1
    else if (dir === -1 && cs[k].c > fub) dir = 1
    else if (dir === 1 && cs[k].c < flb) dir = -1
    out[k] = { v: dir === 1 ? flb : fub, dir }
  }
  return out
}
// Fibonacci pivot points for a day, from the previous day's high / low / close.
const FIB = [['R3', 1], ['R2', 0.618], ['R1', 0.382], ['P', 0], ['S1', -0.382], ['S2', -0.618], ['S3', -1]]
const fibPivots = ({ h, l, c }) => { const p = (h + l + c) / 3; return FIB.map(([k, f]) => [k, p + f * (h - l)]) }
const EMA_DEFAULT = [{ p: 5, on: true }, { p: 9, on: true }, { p: 15, on: true }]  // three slots: blue, orange, violet
// EMA of the close at every candle (null until n candles exist), seeded with the first n-candle mean.
function emaSeries(cs, n) {
  const out = new Array(cs.length).fill(null)
  if (cs.length < n) return out
  let e = cs.slice(0, n).reduce((t, c) => t + c.c, 0) / n
  out[n - 1] = e
  for (let i = n; i < cs.length; i++) { e = cs[i].c * 2 / (n + 1) + e * (1 - 2 / (n + 1)); out[i] = e }
  return out
}
// RSI (Wilder, same as the indicator table) at every candle; null until n moves exist.
export function rsiSeries(cs, n = 14) {
  const out = new Array(cs.length).fill(null)
  let g = 0, l = 0
  for (let i = 1; i < cs.length; i++) {
    const d = cs[i].c - cs[i - 1].c, up = Math.max(d, 0), dn = Math.max(-d, 0)
    if (i <= n) { g += up / n; l += dn / n } else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n }
    if (i >= n) out[i] = g + l === 0 ? 50 : 100 * g / (g + l)
  }
  return out
}
// Candles where line a goes from one side of line b to the other: [{i, up}]
export function crossings(a, b) {
  const out = []
  let side = 0
  for (let i = 0; i < a.length; i++) {
    if (a[i] == null || b[i] == null || a[i] === b[i]) continue
    const s = a[i] > b[i] ? 1 : -1
    if (side && s !== side) out.push({ i, up: s > 0 })
    side = s
  }
  return out
}
const IST = { timeZone: 'Asia/Kolkata', hour12: false }
const pctEl = v => isNum(v) ? <span className={v > 0 ? 'up' : v < 0 ? 'down' : ''}>{v > 0 ? '+' : ''}{v.toFixed(2)}%</span> : '—'
const fix = s => s.replace('Sept', 'Sep')
const istDay = t => fix(new Date(t).toLocaleDateString('en-GB', { ...IST, day: '2-digit', month: 'short' }))
const istHm = t => new Date(t).toLocaleTimeString('en-GB', { ...IST, hour: '2-digit', minute: '2-digit' })
const istMon = t => fix(new Date(t).toLocaleDateString('en-GB', { ...IST, month: 'short', year: 'numeric' }))
const istYear = t => new Date(t).toLocaleDateString('en-GB', { ...IST, year: 'numeric' })
const istFull = t => fix(new Date(t).toLocaleDateString('en-GB', { ...IST, day: '2-digit', month: 'short', year: 'numeric' }))

// The 20 chart signals under the chart: every one with how often it was found, and the newest ones. Click a name to show only
// that one, click a found signal to move the chart to it.
const MARK = { bull: '▲', bear: '▼', flat: '◆' }
const sigState = (s, len) => s.state === 'forming' ? 'forming: not confirmed yet' : s.state === 'now' ? 'now' : s.i === len - 1 ? 'on the latest candle: can still change' : ''
function SignalPanel({ sig, only, setOnly, onJump, candles, fmt, fmtT }) {
  const all = [...sig.shapes, ...sig.candles], count = {}
  all.forEach(s => { count[s.k] = (count[s.k] || 0) + 1 })
  const list = all.filter(s => only ? s.k === only : !['dj', 'st'].includes(s.k)).sort((a, b) => (b.state === 'now') - (a.state === 'now') || b.i - a.i).slice(0, 10)
  return <div className="lc-sigs">
    <div className="lc-sig-groups">{['Trend & levels', 'Reversal shapes', 'Continuation shapes', 'Candles'].map(g => <div key={g}><h4>{g}</h4>
      {SIGNALS.filter(x => x[4] === g).map(([k, tag, name, side, , tip]) => <button key={k} className={'lc-sg ' + side + (only === k ? ' on' : '') + (count[k] ? '' : ' none')} aria-pressed={only === k} disabled={!count[k] && only !== k}
        onClick={() => setOnly(only === k ? null : k)} title={tip + (count[k] ? '. Click to show only this one' : '. None on this chart')}>
        <i>{MARK[side]}</i>{name}{tag && <small>{tag}</small>}<b>{count[k] || 0}</b></button>)}</div>)}</div>
    <div className="lc-sig-list"><h4>{only ? SIG[only].name : 'Newest signals'} {only && <button className="btn sm" onClick={() => setOnly(null)}>Show all</button>}</h4>
      {list.map(s => { const m = SIG[s.k], note = sigState(s, candles.length)
        return <button key={s.k + s.i + s.from} className="lc-sr" onClick={() => onJump(s)} title={m.tip + '. Click to see it on the chart'}>
          <b className={m.side === 'bull' ? 'up' : m.side === 'bear' ? 'down' : 'muted'}>{MARK[m.side]} {m.name}</b>
          <span className="muted">{s.price ? `${fmt(s.price)} · ${s.touches} touches` : s.state === 'now' ? 'now' : fmtT(candles[s.i].t) + (note ? ' · ' + note : '')}</span></button> })}
      {!list.length && <p className="muted small">No signal found on the candles loaded.</p>}</div>
    <p className="muted small">Found by fixed rules on the candles loaded here. These are shapes, not buy or sell signals, and they often fail: check the trend, volume and levels yourself.</p>
  </div>
}

export function CandleChart({ candles, tf, fmt, onNeedOlder, loadingOlder, height, y52 }) {
  const box = useRef(null)
  const [w, setW] = useState(900)
  const [hover, setHover] = useState(null)
  const [off, setOff] = useState(0)        // candles hidden on the right (0 = live end)
  const [span, setSpan] = useState(null)   // candles in view (null = fit the width)
  const clip = 'lc' + useId().replace(/[^\w-]/g, '')                     // plot-area clip so stretched candles don't spill over the axes
  const [yz, setYz] = useState(1)          // price-scale zoom: 1 = auto fit, > 1 = squeezed (more price range), < 1 = stretched
  const [yp, setYp] = useState(0)          // vertical pan: price shift of the view's middle (0 = centred on the candles)
  const zoomY = f => setYz(z => Math.max(0.2, Math.min(5, z * f)))
  const drag = useRef(null)
  // Measure the box whenever it appears (it mounts only once candles arrive) and on resize.
  const ro = useRef(null)
  const setBox = el => {
    box.current = el
    ro.current?.disconnect()
    if (!el) return
    setW(Math.max(280, Math.round(el.getBoundingClientRect().width)))
    ro.current = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))))
    ro.current.observe(el)
  }
  useEffect(() => () => ro.current?.disconnect(), [])
  const H = Math.max(380, Math.round(height || 0)), VOL = Math.round(H * 0.16), L = 8, R = 72, T = 10, B = 24  // height follows the P&L card beside it
  const len = candles.length
  const n = Math.max(10, Math.min(len, span || Math.floor((w - L - R) / 7)))
  const o = Math.max(0, Math.min(off, len - n))
  const cs = candles.slice(len - o - n, len - o)
  // EMAs over every loaded candle (accurate at the left edge), then the visible slice
  const [emaCfg, setEmaCfg] = usePersistentState('lc.emas', EMA_DEFAULT)  // on / off and period per slot, remembered in this browser
  const setEma = (k, patch) => setEmaCfg(cfg => cfg.map((e, j) => j === k ? { ...e, ...patch } : e))
  const emas = useMemo(() => emaCfg.map(e => e.on && e.p >= 2 ? emaSeries(candles, e.p) : null), [candles, emaCfg])
  const ev = emas.map(e => e && e.slice(len - o - n, len - o))
  const [stOn, setStOn] = usePersistentState('lc.st', true)
  const stAll = useMemo(() => stOn ? supertrendSeries(candles, 11, 2) : null, [candles, stOn])
  const sv = stAll && stAll.slice(len - o - n, len - o)
  // Pivots: each day's high / low / close from the loaded candles; a day's levels use the day before it.
  const [pivOn, setPivOn] = usePersistentState('lc.pivots', true)
  const [y52On, setY52On] = usePersistentState('lc.y52', true)  // 52-week high / low lines (when the page passes y52 = [high, low])
  const dayPiv = useMemo(() => {
    if (!pivOn || LONG_TF.has(tf)) return {}
    const days = []
    candles.forEach((c, i) => {
      const d = istDay(c.t), cur = days[days.length - 1]
      if (cur?.d === d) { cur.h = Math.max(cur.h, c.h); cur.l = Math.min(cur.l, c.l); cur.c = c.c }
      else days.push({ d, h: c.h, l: c.l, c: c.c, full: i > 0 })  // the oldest loaded day may be partial
    })
    const m = {}
    days.forEach((day, j) => { if (j && days[j - 1].full) m[day.d] = fibPivots(days[j - 1]) })
    return m
  }, [candles, tf, pivOn])
  const [rsiOn, setRsiOn] = usePersistentState('lc.rsi', true)  // RSI panel under the candles
  const rsiAll = useMemo(() => rsiOn ? rsiSeries(candles) : null, [candles, rsiOn])
  // Crossover = the fastest and the slowest EMA ticked above the chart
  const pair = emaCfg.map((e, k) => ({ ...e, k })).filter(e => emas[e.k]).sort((a, b) => a.p - b.p), fast = pair[0], slow = pair[pair.length - 1]
  const canCross = !!fast && fast.p !== slow.p
  const crosses = useMemo(() => rsiOn && canCross ? crossings(emas[fast.k], emas[slow.k]) : [], [emas, rsiOn])
  const RP = rsiOn ? 130 : 0
  const [patOn, setPatOn] = usePersistentState('lc.signals', true)  // the 20 chart signals (chartpat.js)
  const [only, setOnly] = useState(null)                           // show just this one
  const sig = useMemo(() => patOn ? findSignals(candles) : null, [candles, patOn])
  useEffect(() => { if (len - o - n < 20 && onNeedOlder) onNeedOlder() }, [o, n, len])
  const zoom = useRef({ n, len })
  zoom.current = { n, len }
  useEffect(() => {  // non-passive wheel listener so the page doesn't scroll while zooming
    const el = box.current?.querySelector('svg')
    if (!el) return
    const wheel = e => {
      e.preventDefault()
      if (e.offsetX > el.clientWidth - 72) { zoomY(e.deltaY > 0 ? 1.1 : 1 / 1.1); return }  // over the price scale: zoom price
      const z = zoom.current; setSpan(Math.max(20, Math.min(z.len, Math.round(z.n * (e.deltaY > 0 ? 1.15 : 1 / 1.15)))))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [cs.length > 0])
  if (!cs.length) return null
  // 15-minute opening range per day, from every loaded candle (so it shows even when the morning is
  // scrolled off-screen); drawn across that day's visible candles. The oldest loaded day may start
  // mid-session, so it is skipped.
  const dayOr = useMemo(() => {
    const m = {}
    if (!ORB_TF.has(tf)) return m
    candles.forEach((c, i) => {
      const d = istDay(c.t)
      if (!m[d]) m[d] = { t: c.t, hi: -Infinity, lo: Infinity, ok: i > 0 }
      if (c.t < m[d].t + 15 * 60000) { m[d].hi = Math.max(m[d].hi, c.h); m[d].lo = Math.min(m[d].lo, c.l) }
    })
    return m
  }, [candles, tf])
  const orbs = []
  cs.forEach((c, i) => {
    const r = dayOr[istDay(c.t)]
    if (!r?.ok) return
    const cur = orbs[orbs.length - 1]
    if (cur && cur.d === istDay(c.t)) { cur.last = i; if (c.t < r.t + 15 * 60000) cur.end = i }
    else orbs.push({ d: istDay(c.t), t: r.t, hi: r.hi, lo: r.lo, i, last: i, end: c.t < r.t + 15 * 60000 ? i : null })
  })
  const hi = Math.max(...cs.map(c => c.h), ...orbs.map(r => r.hi)), lo = Math.min(...cs.map(c => c.l), ...orbs.map(r => r.lo))  // keep ORB levels on the scale
  const pad = (hi - lo) * 0.05 || hi * 0.001
  const mid = (hi + lo) / 2 + yp, half = ((hi - lo) / 2 + pad) * yz  // price-scale zoom around the middle of the view
  const yMax = mid + half, yMin = mid - half
  const vMax = Math.max(...cs.map(c => c.v)) || 1
  const cw = (w - L - R) / cs.length
  const x = i => L + cw * i + cw / 2
  const y = p => T + (yMax - p) / (yMax - yMin) * (H - VOL - T - B)
  const last = candles[len - 1]
  const ticks = Array.from({ length: 5 }, (_, i) => yMin + (yMax - yMin) * (i + 0.5) / 5)
  const long = LONG_TF.has(tf)
  const fmtT = t => long ? istFull(t) : `${istDay(t)} ${istHm(t)} IST`
  // Period that starts a new axis "section": day (intraday), month (1D), year (1W / 1M).
  const period = t => tf === '1D' ? istMon(t) : long ? istYear(t) : istDay(t)
  const plain = t => tf === '1D' ? istDay(t) : long ? istMon(t) : istHm(t)
  const every = Math.max(1, Math.ceil(cs.length / Math.max(2, Math.floor(w / 80))))
  // Session breaks: the first candle of each new day (intraday timeframes).
  const breaks = long ? [] : cs.map((c, i) => i && istDay(cs[i - 1].t) !== istDay(c.t) ? i : null).filter(i => i != null)
  const axis = []
  cs.forEach((c, i) => {
    if (i && period(cs[i - 1].t) !== period(c.t)) axis.push({ i, text: period(c.t), day: true })
    else if (i % every === 0) axis.push({ i, text: plain(c.t) })
  })
  if (axis.length && !axis.some(a => a.day)) axis[0] = { ...axis[0], text: period(cs[axis[0].i].t), day: true }
  // Keep labels at least ~50px apart: date labels win over time labels, earlier dates over later ones.
  const days = []
  for (const a of axis.filter(a => a.day)) if (!days.length || (a.i - days[days.length - 1].i) * cw >= 50) days.push(a)
  const ticksX = [...days, ...axis.filter(a => !a.day && !days.some(b => Math.abs(b.i - a.i) * cw < 50))]
  const h = hover != null ? cs[hover] : cs[cs.length - 1]
  const chg = h ? (h.c - h.o) / h.o * 100 : null
  const down = e => {
    const onAxis = e.clientX - e.currentTarget.getBoundingClientRect().left > w - R  // drag on the price scale = stretch / squeeze price
    drag.current = onAxis ? { y: e.clientY, yz, axis: true } : { x: e.clientX, y: e.clientY, o, yp }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = e => {
    const r = e.currentTarget.getBoundingClientRect()
    if (drag.current?.axis) { setYz(Math.max(0.2, Math.min(5, drag.current.yz * Math.exp((e.clientY - drag.current.y) * 0.006)))); return }
    if (drag.current) {  // left / right moves through time, up / down moves the price view
      setOff(Math.max(0, drag.current.o + Math.round((e.clientX - drag.current.x) / cw)))
      setYp(drag.current.yp + (e.clientY - drag.current.y) / (H - VOL - T - B) * (yMax - yMin))
      setHover(null); return
    }
    const i = Math.floor((e.clientX - r.left - L) / cw)
    setHover(i >= 0 && i < cs.length ? i : null)
  }
  return <div className="lc-wrap" ref={setBox}>
    <div className="lc-emas small" role="group" aria-label="EMA lines">
      <b>EMA</b>
      {emaCfg.map((e, k) => <label key={k} className={'lc-ema-opt s' + k + (e.on ? '' : ' off')} title="Tick to show this EMA; type any period from 2 to 200">
        <input type="checkbox" checked={e.on} onChange={ev => setEma(k, { on: ev.target.checked })} aria-label={`Show EMA ${e.p}`} />
        <input type="number" min="2" max="200" value={e.p} onChange={ev => setEma(k, { p: Math.max(2, Math.min(200, Math.round(+ev.target.value) || 2)) })} aria-label={`EMA ${k + 1} period`} /></label>)}
      <label className={'lc-ema-opt lc-ema-all' + (emaCfg.some(e => e.on) ? '' : ' off')} title="Turn every EMA line on or off"><input type="checkbox" checked={emaCfg.some(e => e.on)} onChange={ev => setEmaCfg(cfg => cfg.map(e => ({ ...e, on: ev.target.checked })))} aria-label="All EMAs on or off" />EMA on/off</label>
      <label className={'lc-ema-opt lc-piv-opt' + (pivOn ? '' : ' off')} title="Daily Fibonacci pivots (P, R1–R3, S1–S3) from the previous day's high, low and close; intraday timeframes">
        <input type="checkbox" checked={pivOn} onChange={e => setPivOn(e.target.checked)} aria-label="Show Fibonacci pivots" />Pivots (Fib)</label>
      <label className={'lc-ema-opt lc-st-opt' + (stOn ? '' : ' off')} title="Supertrend (ATR 11, multiplier 2): green below price = uptrend, red above = downtrend; Buy / Sell where it flips">
        <input type="checkbox" checked={stOn} onChange={e => setStOn(e.target.checked)} aria-label="Show Supertrend" />Supertrend</label>
      {y52 && <label className={'lc-ema-opt lc-52-opt' + (y52On ? '' : ' off')} title="52-week high (green) and low (red) lines; when a level is off the price view, an arrow at the top / bottom shows how far away it is">
        <input type="checkbox" checked={y52On} onChange={e => setY52On(e.target.checked)} aria-label="Show 52-week high and low" />52W H / L</label>}
      <label className={'lc-ema-opt lc-rsi-opt' + (rsiOn ? '' : ' off')} title="RSI 14 under the candles. A green or red band marks where the fastest ticked EMA crosses the slowest one">
        <input type="checkbox" checked={rsiOn} onChange={e => setRsiOn(e.target.checked)} aria-label="Show RSI" />RSI</label>
      <label className={'lc-ema-opt lc-pat-opt' + (patOn ? '' : ' off')} title="Marks the 20 classic chart signals: trend, support and resistance, tops and bottoms, flags, triangles and candles">
        <input type="checkbox" checked={patOn} onChange={e => setPatOn(e.target.checked)} aria-label="Show chart signals" />Chart signals</label>
      {emaCfg.some((e, k) => e.p !== EMA_DEFAULT[k].p || !e.on) && <button className="btn sm" onClick={() => setEmaCfg(EMA_DEFAULT)} title="Back to EMA 5, 9 and 15, all on">Reset</button>}
    </div>
    <div className="lc-ohlc small">{h && <><b>{fmtT(h.t)}</b> O {fmt(h.o)} · H {fmt(h.h)} · L {fmt(h.l)} · C <b className={h.c >= h.o ? 'up' : 'down'}>{fmt(h.c)}</b> {pctEl(chg)} · Vol {h.v.toLocaleString('en-US', { maximumFractionDigits: 2 })}
      {emaCfg.map((e, k) => { const v = ev[k]?.[hover != null ? hover : cs.length - 1]; return v == null ? null : <span key={k} className={'lc-ema-k s' + k}> · EMA {e.p} {fmt(v)}</span> })}
      {sv && sv[hover != null ? hover : cs.length - 1] && (() => { const p = sv[hover != null ? hover : cs.length - 1]; return <span className={'lc-st-k ' + (p.dir === 1 ? 'up' : 'down')}> · ST {fmt(p.v)} {p.dir === 1 ? '▲' : '▼'}</span> })()}
      {orbs.length > 0 && (() => { const r = orbs.find(r => r.i <= (hover ?? cs.length - 1) && (hover ?? cs.length - 1) <= r.last) || orbs[orbs.length - 1]; return <span className="lc-orb-k"> · ORB 15 H {fmt(r.hi)} / L {fmt(r.lo)}</span> })()}</>}
      <span className="lc-nav">{loadingOlder && <span className="muted">loading older candles…</span>}
        <button className="btn sm" onClick={() => zoomY(1.25)} title="Squeeze the price scale (candles shorter)" aria-label="Zoom price out">−</button>
        <button className="btn sm" onClick={() => zoomY(0.8)} title="Stretch the price scale (candles taller)" aria-label="Zoom price in">+</button>
        {(o > 0 || span || yz !== 1 || yp !== 0) && <button className="btn sm" onClick={() => { setOff(0); setSpan(null); setYz(1); setYp(0) }} title="Back to the latest candles and the automatic price scale">Latest ⟶</button>}</span></div>
    <svg width={w} height={H + RP} className={'lc' + (drag.current ? ' dragging' : '') + (sig && only ? ' lc-focus' : '')} onPointerDown={down} onPointerMove={move}
      onPointerUp={() => { drag.current = null }} onPointerLeave={() => { if (!drag.current) setHover(null) }}
      onDoubleClick={() => { setOff(0); setSpan(null); setYz(1); setYp(0) }}>
      <rect x={w - R} y={T} width={R} height={H - VOL - T - B} className="lc-yaxis"><title>Drag up / down or scroll here to stretch or squeeze the price scale · double-click the chart to reset</title></rect>
      {ticks.map((p, i) => <g key={i}><line x1={L} x2={w - R} y1={y(p)} y2={y(p)} className="lc-grid" /><text x={w - R + 6} y={y(p) + 4} className="lc-ax">{fmt(p)}</text></g>)}
      {breaks.map(i => <line key={'s' + cs[i].t} x1={x(i) - cw / 2} x2={x(i) - cw / 2} y1={T} y2={H - B} className="lc-session"><title>New session · {istDay(cs[i].t)}</title></line>)}
      {ticksX.map(a => <text key={'t' + cs[a.i].t} x={x(a.i) < L + 24 ? L : x(a.i)} y={H - 6} className={'lc-ax' + (a.day ? ' lc-day' : '')} textAnchor={x(a.i) < L + 24 ? 'start' : 'middle'}>{a.text}</text>)}
      <clipPath id={clip}><rect x={0} y={T} width={w - R} height={H - B - T} /></clipPath>
      <g clipPath={`url(#${clip})`}>
      {cs.map((c, i) => {
        const up = c.c >= c.o, bw = Math.max(1, cw * 0.65)
        return <g key={c.t} className={up ? 'lc-up' : 'lc-dn'}>
          <rect x={x(i) - bw / 2} y={H - B - c.v / vMax * VOL} width={bw} height={c.v / vMax * VOL} className="lc-vol" />
          <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} />
          <rect x={x(i) - bw / 2} y={y(Math.max(c.o, c.c))} width={bw} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} />
        </g>
      })}
      {orbs.map(r => <g key={'orb' + r.t} className="lc-orb"><title>15-min opening range · H {fmt(r.hi)} · L {fmt(r.lo)}</title>
        {r.end != null && <rect x={x(r.i) - cw / 2} y={y(r.hi)} width={(r.end - r.i + 1) * cw} height={Math.max(1, y(r.lo) - y(r.hi))} className="lc-orz" />}
        <line x1={x(r.i) - cw / 2} x2={x(r.last) + cw / 2} y1={y(r.hi)} y2={y(r.hi)} /><line x1={x(r.i) - cw / 2} x2={x(r.last) + cw / 2} y1={y(r.lo)} y2={y(r.lo)} /></g>)}
      {pivOn && (() => {  // one set of levels per visible day, labelled at the day's first visible candle
        const segs = []
        cs.forEach((c, i) => { const d = istDay(c.t), sg = segs[segs.length - 1]; if (sg?.d === d) sg.last = i; else if (dayPiv[d]) segs.push({ d, i, last: i }) })
        return segs.map(sg => dayPiv[sg.d].filter(([, v]) => v <= yMax && v >= yMin).map(([k, v]) => <g key={sg.d + k} className={'lc-piv ' + (k === 'P' ? 'p' : k[0] === 'R' ? 'r' : 's')}>
          <title>{k} {fmt(v)} · Fibonacci pivot from the previous day</title>
          <line x1={x(sg.i) - cw / 2} x2={x(sg.last) + cw / 2} y1={y(v)} y2={y(v)} />
          <text x={x(sg.i) - cw / 2 + 3} y={y(v) - 3}>{k} {fmt(v)}</text></g>))
      })()}
      {sv && (() => {  // one polyline per run of the same direction, so flips don't draw a vertical joint
        const runs = []
        sv.forEach((p, i) => { if (!p) return; const r = runs[runs.length - 1]; if (r && r.dir === p.dir && r.last === i - 1) { r.pts.push(`${x(i)},${y(p.v)}`); r.last = i } else runs.push({ dir: p.dir, last: i, pts: [`${x(i)},${y(p.v)}`] }) })
        // Buy / Sell where the trend flips: Buy under the candle that turns it up, Sell above the one that turns it down
        const flips = sv.map((p, i) => p && i && sv[i - 1] && sv[i - 1].dir !== p.dir ? i : null).filter(i => i != null)
        return <>{runs.map((r, j) => <polyline key={'st' + j} className={'lc-st ' + (r.dir === 1 ? 'up' : 'down')} points={r.pts.join(' ')} />)}
          {flips.map(i => { const buy = sv[i].dir === 1, c = cs[i], yy = buy ? y(c.l) + 8 : y(c.h) - 8
            return <g key={'sig' + c.t} className={'lc-sig ' + (buy ? 'buy' : 'sell')}><title>{buy ? 'Buy' : 'Sell'} signal · Supertrend turned {buy ? 'up' : 'down'} · close {fmt(c.c)}</title>
              <path d={buy ? `M${x(i)},${yy} l-5,8 h10 z` : `M${x(i)},${yy} l-5,-8 h10 z`} />
              <rect x={x(i) - 15} y={buy ? yy + 10 : yy - 24} width="30" height="14" rx="3" />
              <text x={x(i)} y={buy ? yy + 21 : yy - 13} textAnchor="middle">{buy ? 'Buy' : 'Sell'}</text></g> })}</>
      })()}
      {ev.map((e, k) => e && <polyline key={'ema' + k} className={'lc-ema s' + k} points={e.map((v, i) => v == null ? '' : `${x(i)},${y(v)}`).filter(Boolean).join(' ')} />)}
      {sig && (() => {  // shapes: lines and a name; candles: a small tag above or below (a dot for doji and spinning top)
        const s0 = len - o - n, X = i => x(i - s0), show = s => s.i >= s0 && s.from < s0 + n && (!only || s.k === only)
        const pts = l => l.map(q => `${X(q.i)},${y(q.p)}`).join(' ')
        return <>{sig.shapes.filter(show).map(s => { const m = SIG[s.k], lab = s.label, top = lab.p >= s.lines[0][0].p || s.k === 'res'
          const lx = Math.max(L + 4, Math.min(w - R - 4, X(lab.i))), end = lx > w - R - 110, name = m.name + (s.touches ? ` · ${s.touches} touches` : s.state === 'forming' ? ' (forming)' : '')
          return <g key={s.k + s.i + s.from} className={'lc-shape ' + m.side + (s.state === 'forming' ? ' forming' : '')}><title>{m.name}: {m.tip}{s.state === 'forming' ? '. Not confirmed yet' : ''}</title>
            {s.lines.map((l, j) => <polyline key={j} points={pts(l)} className={s.dash === j || s.k === 'sup' || s.k === 'res' ? 'dash' : ''} />)}
            {s.state === 'done' && cs[s.i - s0] && <circle cx={X(s.i)} cy={y(cs[s.i - s0].c)} r="4" />}
            <text x={lx} y={y(lab.p) + (top ? -7 : 15)} textAnchor={end ? 'end' : lx < L + 60 ? 'start' : 'middle'}>{name}</text></g> })}
          {sig.candles.filter(s => show(s) && s.i < s0 + n).map(s => { const m = SIG[s.k], c = cs[s.i - s0], below = m.side === 'bull', yy = below ? y(Math.min(...cs.slice(Math.max(0, s.from - s0), s.i - s0 + 1).map(b => b.l))) + 6 : y(Math.max(...cs.slice(Math.max(0, s.from - s0), s.i - s0 + 1).map(b => b.h))) - 6
            const tip = <title>{m.name}: {m.tip} · {fmtT(c.t)}{s.i === len - 1 ? ' · latest candle, can still change' : ''}</title>
            if (m.side === 'flat') return <circle key={s.k + s.i} className={'lc-dot ' + s.k} cx={X(s.i)} cy={yy} r={only ? 3.5 : 2}>{tip}</circle>
            const text = only || cw >= 26 ? m.name : m.tag, tw = text.length * 6 + 8, mx = X((s.i + s.from) / 2)
            return <g key={s.k + s.i} className={'lc-cs ' + m.side}>{tip}<rect x={mx - tw / 2} y={below ? yy : yy - 14} width={tw} height="14" rx="3" /><text x={mx} y={below ? yy + 10.5 : yy - 3.5} textAnchor="middle">{text}</text></g> })}</>
      })()}
      </g>
      {y52 && y52On && last && [[y52[0], 'hi', '52W high'], [y52[1], 'lo', '52W low']].filter(([v]) => isNum(v)).map(([v, k, name]) => {
        const away = (v - last.c) / last.c * 100, tip = `${name} ${fmt(v)} · ${away > 0 ? '+' : ''}${away.toFixed(2)}% from the last price`
        if (v <= yMax && v >= yMin) return <g key={'y52' + k} className={'lc-52 ' + k}><title>{tip}</title>
          <line x1={L} x2={w - R} y1={y(v)} y2={y(v)} /><text x={L + 4} y={y(v) + (k === 'hi' ? -4 : 12)}>{name} {fmt(v)}</text></g>
        const top = v > yMax  // off the view: a small arrow tag at the edge
        return <g key={'y52' + k} className={'lc-52 off ' + k}><title>{tip} (off the current price view)</title>
          <text x={L + 4} y={top ? T + 12 : H - VOL - B - 6}>{top ? '↑' : '↓'} {name} {fmt(v)} ({away > 0 ? '+' : ''}{away.toFixed(1)}%)</text></g>
      })}
      {hover != null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="lc-cross" />}
      {rsiAll && (() => {  // RSI panel: same candles, zoom and crosshair as the chart above
        const s0 = len - o - n, top = H + 20, bot = H + RP - 6, ry = v => bot - v / 100 * (bot - top), rv = rsiAll.slice(s0, s0 + n), at = hover ?? cs.length - 1, v = rv[at], bw = Math.max(6, Math.min(16, cw))
        return <g className="lc-rsi">
          <line x1={0} x2={w} y1={H} y2={H} className="edge" />
          <rect x={L} y={ry(70)} width={w - R - L} height={ry(30) - ry(70)} className="zone" />
          {[70, 50, 30].map(k => <g key={k}><line x1={L} x2={w - R} y1={ry(k)} y2={ry(k)} className={k === 50 ? 'mid' : 'lim'} /><text x={w - R + 6} y={ry(k) + 4} className="lc-ax">{k}</text></g>)}
          {crosses.filter(c => c.i >= s0 && c.i < s0 + n).map(c => { const X = x(c.i - s0), r = rsiAll[c.i]
            return <g key={candles[c.i].t} className={'x ' + (c.up ? 'up' : 'down')}><title>{`EMA ${fast.p} crossed ${c.up ? 'above' : 'below'} EMA ${slow.p} · ${fmtT(candles[c.i].t)}${r == null ? '' : ' · RSI ' + r.toFixed(1)}${c.i === len - 1 ? ' · latest candle, can still change' : ''}`}</title>
              <rect x={X - bw / 2} y={H + 1} width={bw} height={RP - 1} />{r != null && <><line x1={X} x2={X} y1={ry(r) - 16} y2={ry(r) + 16} /><circle cx={X} cy={ry(r)} r="4.5" /></>}</g> })}
          <polyline points={rv.map((r, i) => r == null ? '' : `${x(i)},${ry(r)}`).filter(Boolean).join(' ')} />
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={H} y2={H + RP} className="lc-cross" />}
          <text x={L + 2} y={H + 14} className="name">RSI 14 <tspan className="val">{v == null ? '—' : v.toFixed(1)}</tspan><tspan className="key">{canCross ? `  ·  bands: EMA ${fast.p} × ${slow.p} crossover` : '  ·  tick two EMAs to mark crossovers'}</tspan></text>
        </g>
      })()}
      {last && last.c <= yMax && last.c >= yMin && <g><line x1={L} x2={w - R} y1={y(last.c)} y2={y(last.c)} className={'lc-last ' + (last.c >= last.o ? 'up' : 'down')} />
        <rect x={w - R + 2} y={y(last.c) - 9} width={R - 4} height={18} rx="3" className={'lc-tag ' + (last.c >= last.o ? 'up' : 'down')} />
        <text x={w - R + 6} y={y(last.c) + 4} className="lc-tag-t">{fmt(last.c)}</text></g>}
    </svg>
    {sig && <SignalPanel sig={sig} only={only} setOnly={setOnly} candles={candles} fmt={fmt} fmtT={fmtT}
      onJump={s => { const size = Math.max(n, Math.min(len, s.i - (s.state === 'now' ? s.i : s.from) + 30)); setSpan(size); setOff(Math.max(0, Math.min(len - size, len - Math.round((s.i + (s.state === 'now' ? s.i : s.from)) / 2 + size / 2)))); setYz(1); setYp(0) }} />}
  </div>
}

// Indicator table: timeframes as rows, indicators as columns; each value coloured by its trend
// (green = up, red = down, black = neutral).
const IND_ROWS = [['vwap', 'VWAP'], ['ema5', 'EMA 5'], ['ema9', 'EMA 9'], ['st', 'ST'], ['rsi', 'RSI'], ['adx', 'ADX'], ['dip', 'DI +'], ['dim', 'DI −']]
const indTone = (t, k) => {
  const v = t[k]
  if (!isNum(v)) return ''
  if (k === 'vwap' || k === 'ema5' || k === 'ema9') return t.close > v ? 'up' : 'down'
  if (k === 'st') return t.st_dir === 1 ? 'up' : 'down'
  if (k === 'rsi') return v > 60 ? 'up' : v < 40 ? 'down' : ''
  if (k === 'adx') return v > 25 ? (t.dip > t.dim ? 'up' : 'down') : ''  // strong trend, in the DI direction
  if (k === 'dip') return t.dip > t.dim ? 'up' : ''
  if (k === 'dim') return t.dim > t.dip ? 'down' : ''
  return ''
}

export function IndTable({ url, sym, fmtShort, source }) {
  const res = usePoll(() => api(url), 20000, [url])
  const d = res.data && res.data.symbol === sym ? res.data : null
  if (!d) return <div className="ind-tbl muted small">{res.error || `Loading indicators for ${sym}…`}</div>
  const fmt = (k, v) => !isNum(v) ? '—' : ['rsi', 'adx', 'dip', 'dim'].includes(k) ? v.toFixed(1) : fmtShort(v)
  return <div className="ind-tbl"><div className="tbl-wrap"><table className="tbl compact">
    <thead><tr><th>TF</th>{IND_ROWS.map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
    <tbody>{d.tfs.map(tf => { const t = d.rows[tf]
      return <tr key={tf}><td className="strong">{tf}</td>
        {IND_ROWS.map(([k]) => <td key={k} className={'num ind-v ' + (t ? indTone(t, k) : '')}>{t ? fmt(k, t[k]) : '—'}</td>)}</tr> })}</tbody>
  </table></div><div className="muted small">Green = up, red = down, black = neutral. VWAP / EMA: price above = up · ST = Supertrend direction · RSI &gt; 60 up, &lt; 40 down · ADX &gt; 25 = strong trend, coloured by the DI direction · DI+ / DI−: the higher line. VWAP resets each day (intraday), week (1D), month (1W), year (1M). {source}. Updated {istTime(d.fetched_at)} IST.</div></div>
}

// Type-to-filter picker: typing R lists symbols starting with R, RE narrows to RE…, then company
// names starting with the text (e.g. "Tata"). Arrow keys + Enter or click to pick, Esc to close.
function SymbolPicker({ opts, value, onPick, label }) {
  const [q, setQ] = useState(null)  // null = closed
  const [hi, setHi] = useState(0)
  const box = useRef(null)
  useEffect(() => {
    if (q == null) return
    const out = e => { if (box.current && !box.current.contains(e.target)) setQ(null) }
    document.addEventListener('pointerdown', out)
    return () => document.removeEventListener('pointerdown', out)
  }, [q != null])
  const cur = opts.find(o => o.symbol === value)
  const qq = (q || '').trim().toUpperCase()
  const list = q == null ? [] : !qq ? opts.slice(0, 80)
    : [...opts.filter(o => o.symbol.startsWith(qq)), ...opts.filter(o => !o.symbol.startsWith(qq) && (o.name || '').toUpperCase().startsWith(qq))].slice(0, 80)
  const pick = o => { onPick(o.symbol); setQ(null) }
  const key = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, list.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter') { if (list[hi]) { pick(list[hi]); e.target.blur() } }
    else if (e.key === 'Escape') { setQ(null); e.target.blur() }
  }
  return <div className="sym-pick" ref={box}>
    <input className="coin-pick" aria-label={label} placeholder={`Type a ${label.toLowerCase()}…`}
      value={q ?? (value + (cur?.name ? ' · ' + cur.name : ''))}
      onFocus={e => { setQ(''); setHi(0); e.target.select() }} onChange={e => { setQ(e.target.value); setHi(0) }} onKeyDown={key} />
    {q != null && <ul className="sym-list" role="listbox">
      {list.length ? list.map((o, i) => <li key={o.symbol} role="option" aria-selected={i === hi} className={(i === hi ? 'hi ' : '') + (o.symbol === value ? 'cur' : '')}
        onPointerDown={e => { e.preventDefault(); pick(o) }} onPointerEnter={() => setHi(i)}>
        <b>{o.symbol}</b>{o.name && <span className="muted"> · {o.name}</span>}</li>)
        : <li className="muted">No match for “{q}”</li>}
      {!qq && opts.length > 80 && <li className="muted small">Type to narrow down the {opts.length} {label.toLowerCase()}s…</li>}
    </ul>}
  </div>
}

// Chart page body: symbol dropdown + timeframe buttons + chart + indicator table.
// candlesUrl(sym, tf, before?) / indUrl(sym) build the API calls; fallback(d) marks data without
// older history or indicators (crypto coins charted from CoinGecko).
export function ChartView({ prefix, opts, sym, onPick, candlesUrl, indUrl, fmt, fmtShort, pollMs, sourceLine, indSource, head, note, fallback = () => false, label = 'Symbol', bias, biasName = 'Market Bias', optNote, chainUrl, premFmt, optMarket, y52 }) {
  // Option chain for the strategy card and the payoff calculator (symbols with listed options only).
  const cUrl = chainUrl ? chainUrl(sym) : null
  const chain = usePoll(() => cUrl ? api(cUrl) : Promise.resolve(null), 60000, [cUrl])
  const cd = cUrl && chain.data && chain.data.ccy === sym ? chain.data : null
  const exp = cd?.expiries?.find(e => e.chain?.length)
  const [loadReq, setLoadReq] = useState(null)
  const loadSpec = spec => { setLoadReq(r => ({ spec, n: (r?.n || 0) + 1 })); setTimeout(() => document.getElementById('payoff-calc')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50) }
  if (optMarket) setMoney(optMarket)
  const [tfRaw, setTf] = useSessionState(prefix + '.tf', '5m')
  const tf = CHART_TFS.includes(tfRaw) ? tfRaw : tfRaw === '1d' ? '1D' : '5m'
  const res = usePoll(() => api(candlesUrl(sym, tf)), pollMs, [sym, tf])
  const d = res.data && res.data.symbol === sym && res.data.tf === tf ? res.data : null
  // The candle chart takes the height of the Trade P&L card beside it (side-by-side layout only).
  const [sideH, setSideH] = useState(null)
  const roRef = useRef(null)
  const sideRef = el => {  // callback ref: starts measuring whenever the card mounts
    roRef.current?.disconnect()
    if (!el) return
    roRef.current = new ResizeObserver(() => {
      const top = el.parentElement
      const sideBySide = top && Math.abs(el.getBoundingClientRect().top - top.getBoundingClientRect().top) < 5
      setSideH(sideBySide ? Math.round(el.getBoundingClientRect().height) : null)
    })
    roRef.current.observe(el)
  }
  const key = sym + '|' + tf
  const [older, setOlder] = useState({ key, rows: [], end: false, loading: false })
  const hist = older.key === key ? older : { key, rows: [], end: false, loading: false }
  const cs = useMemo(() => {
    const latest = d?.candles || []
    const first = latest[0]?.t ?? Infinity
    return [...hist.rows.filter(c => c.t < first), ...latest]
  }, [d, hist.rows])
  const fb = d && fallback(d)
  const loadOlder = () => {
    if (fb || hist.loading || hist.end || !cs.length) return
    const before = cs[0].t
    setOlder({ ...hist, loading: true })
    api(candlesUrl(sym, tf, before))
      .then(r => setOlder(o => o.key !== key && o.key !== hist.key ? o : { key, rows: [...(r.candles || []).filter(c => c.t < before), ...hist.rows], end: !!r.end, loading: false }))
      .catch(() => setOlder(o => ({ ...o, loading: false })))
  }
  const last = cs[cs.length - 1]
  return <div className="clive">
    <div className="toolbar">
      <SymbolPicker opts={opts} value={sym} onPick={onPick} label={label} />
      <Seg value={tf} onChange={setTf} options={CHART_TFS.map(v => ({ value: v, label: v }))} />
      {d && <span className="muted small">{sourceLine(d)} · updated {istTime(d.fetched_at)} IST{d.stale ? ' · showing last good data' : ''}</span>}
    </div>
    {!d ? <Empty>{res.error || `Loading ${sym} candles…`}</Empty> : <>
      <div className="lc-head"><span className="lc-px">{fmt(last?.c)}</span>{head}</div>
      <div className="lc-top">  {/* candle chart | trade P&L calculator */}
        <CandleChart key={key} candles={cs} tf={tf} fmt={fmt} onNeedOlder={loadOlder} loadingOlder={hist.loading} height={sideH ? sideH - 32 : null} y52={y52} />
        <div ref={sideRef} className="lc-top-side">
        {(() => { const ap = atmPremium(exp, bias); const lot = cd?.lot || cd?.contract || optMarket?.lot || 1
          return <PnlCalc id={prefix + ':' + sym} name={sym} lot={lot} buy={ap?.price ?? (isNum(last?.c) ? +last.c.toFixed(2) : '')} buyLabel={ap ? ap.label : 'last price'} /> })()}
        </div>
      </div>
      <div className="muted small">Drag the chart left / right to move through time and up / down to move the price view (older candles load as you go) · scroll to zoom time · drag or scroll the price scale (right) to stretch / squeeze price, or use − / + · double-click or “Latest” to return · dashed lines = new session (day) · EMA lines (blue / orange / violet) Supertrend 11 / 2 (green up / red down, Buy / Sell where it flips) and daily Fibonacci pivots — tick or change them above the chart · blue shaded box + dashed blue lines = 15-min opening range (intraday timeframes). Hover a candle for its open / high / low / close. Times in IST.{note ? ' ' + note : ''}</div>
      <div className="lc-cards">
        <section className="lc-card"><div className="lc-card-h"><h3>Indicators</h3><span className="muted small">{sym} · 1m … 1M</span></div>
          {!fb && indUrl ? <IndTable url={indUrl(sym)} sym={sym} fmtShort={fmtShort} source={indSource} /> : <div className="muted small">No indicator data for {sym} (not on OKX).</div>}</section>
        <StrategyCard prefix={prefix} bias={bias} biasName={biasName} sym={sym} optNote={optNote} hasChain={!!cUrl} chainErr={chain.error} d={cd} exp={exp} onLoad={loadSpec} fmt={premFmt || fmt} />
      </div>
      {exp && optMarket && <div className="lc-calc">
        <OptionTools key={sym + exp.code} d={cd} exp={exp} market={optMarket} bias={bias ? { label: bias } : null} only="calc" loadReq={loadReq} />
      </div>}
    </>}
  </div>
}

// Strategy explainer card: what option sellers (left) and buyers (right) typically use for a market
// view, with the strikes from the live option chain where the symbol has options (nearest expiry;
// same rules as Index Options: sellers sell the 3rd out-of-the-money strike and hedge with a further
// strike costing about 10% of the sold premium). Follows the bias until the user picks a view.
// Educational, not a recommendation.
function StrategyCard({ prefix, bias, biasName, sym, optNote, hasChain, chainErr, d, exp, onLoad, fmt }) {
  const [pick, setPick] = useSessionState(prefix + '.view', null)
  const biasView = BIAS_VIEW[bias]
  const view = pick || biasView || 'bull'
  const v = VIEWS[view]
  const ref = useMemo(() => exp ? refStrikes(exp) : null, [exp])
  const legsFor = spec => spec.map(([type, side, at]) => { const l = { type, side, k: ref[at], at }; return { ...l, prem: legPrice(exp.chain, l) } })
  const groups = [['sell', 'For option sellers', 'credit — you collect the premium; loss capped by the hedge leg'],
                  ['buy', 'For option buyers', 'debit — you pay the premium; risk limited to what you pay']]
  return <section className="lc-card strat-card">
    <div className="lc-card-h"><h3>Strategy explainer</h3>
      <span className="muted small">{pick ? 'your view' : bias ? `following the ${biasName} (${bias})` : 'pick a view'}{exp ? ` · strikes from the ${exp.expiry_ist.split(',')[0]} expiry, spot ${fmt(d.spot)}` : ''}</span></div>
    <div className="toolbar">
      <div className="seg">{Object.entries(VIEWS).map(([k, x]) => <button key={k} className={(view === k ? 'on ' : '') + (x.tone || '')} onClick={() => setPick(k === biasView ? null : k)}>{x.label}</button>)}</div>
      {hasChain && !d && <span className="muted small">{chainErr ? 'Option chain unavailable right now' : 'Loading option chain…'}</span>}
    </div>
    {exp && <div className="lc-chain-stats">
      <span>Expiry <b>{exp.expiry_ist.split(',')[0]}</b> <span className="muted">({exp.days < 1 ? Math.round(exp.days * 24) + 'h' : exp.days.toFixed(1) + ' days'})</span></span>
      <span title="At-the-money implied volatility">ATM IV <b>{isNum(exp.atm_iv) ? exp.atm_iv.toFixed(1) + '%' : '—'}</b></span>
      <span title="±1 standard deviation move to expiry implied by ATM IV">Expected move <b>±{fmt(exp.move)}</b> <span className="muted">({isNum(exp.move_pct) ? exp.move_pct + '%' : '—'})</span></span>
      <span title="Put OI ÷ Call OI">PCR <b className={exp.pcr_oi >= 1 ? 'down' : exp.pcr_oi <= 0.7 ? 'up' : ''}>{exp.pcr_oi ?? '—'}</b></span>
      <span title="Expiry price at which option buyers lose the most">Max pain <b>{fmt(exp.max_pain)}</b> <span className="muted">({isNum(exp.max_pain_pct) ? (exp.max_pain_pct > 0 ? '+' : '') + exp.max_pain_pct + '%' : '—'})</span></span>
      <span>ATM strike <b>{fmt(ref?.atm)}</b></span>
    </div>}
    <div className="lc-strat-groups">{groups.map(([k, title, sub]) => {
      const list = v.list.filter(x => (k === 'buy') === BUYER.has(x[0]))
      const fit = FIT[k][view]?.normal
      return <div key={k} className={'lc-strat-group ' + k}>
        <div className="lc-strat-gh"><b>{title}</b> <span className="muted small">{sub}</span></div>
        {list.length ? <div className="lc-strat-list">{list.map(([name, why, spec]) => {
          const ls = ref ? legsFor(spec) : []
          const sold = ls.find(l => l.side === 'sell')
          return <div key={name} className={'lc-strat' + (name === fit ? ' fit' : '')}>
            {name === fit && <span className="fit-badge">✓ Typical for this view</span>}
            <div className="strat-h"><b className="lc-strat-name">{name}</b>{ref && <button className="btn sm" onClick={() => onLoad(spec)}>Open in calculator ↓</button>}</div>
            <div className="muted small">{why}</div>
            {ls.length > 0 && <div className="strat-legs">{ls.map((l, i) => {
              const tag = l.at === 'c3' || l.at === 'p3' ? ' · 3rd OTM' : sold && sold.prem && l.side === 'buy' && (l.at === 'ch' || l.at === 'ph') ? ` · ${Math.round(l.prem / sold.prem * 100)}% of sold` : l.at === 'atm' ? ' · ATM' : ''
              return <span key={i} className={'leg ' + l.side}>{l.side === 'buy' ? 'Buy' : 'Sell'} {fmt(l.k)} {l.type === 'C' ? 'call' : 'put'} @ {isNum(l.prem) ? fmt(l.prem) : '—'}{tag}</span>
            })}</div>}
          </div>
        })}</div> : <div className="muted small">{NONE[k]}</div>}
      </div>
    })}</div>
    <div className="muted small">{v.label} view on {sym}. {optNote || ''} Premiums are per unit (sells at the bid, buys at the ask). Strategies explained for learning — not a buy/sell recommendation.</div>
  </section>
}

// Trade P&L calculator for one instrument (the stock / coin on the Live Chart, or Nifty 50 / Sensex
// on Index Options). Quantity defaults to the exchange lot size and the buy price to the at-the-money
// option premium (put when the bias is bearish, call otherwise); risk : reward defaults to 1:5 with a 3% stop-loss (15% target) — all
// editable. Total buy = buy price × quantity × lots; sell price = buy price × (1 + target %);
// P&L = (sell − buy) × quantity × lots.
const n2 = v => isNum(v) ? v.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—'
const PNL_STORE = new Map()  // per instrument, kept for the visit

export function atmPremium(exp, bias) {
  if (!exp?.chain?.length) return null
  const ref = refStrikes(exp)
  const side = bias === 'BEARISH' ? 'put' : 'call'
  const q = exp.chain.find(r => r.k === ref.atm)?.[side] || {}
  const p = q.ask || q.mark
  return isNum(p) ? { price: +p.toFixed(2), label: `ATM ${ref.atm.toLocaleString('en-IN')} ${side} (ask)` } : null
}

const RR = [1, 2, 3, 5]  // 1:N = target is N × the stop-loss % (risk : reward)
const SL_DEFAULT = 3     // default stop-loss %

export function PnlCalc({ id, name, lot, buy, buyLabel, horizontal = false }) {
  const fresh = () => ({ buy: buy ?? '', qty: lot || 1, lots: 1, sl: SL_DEFAULT, tgt: SL_DEFAULT * 5, edited: false })  // default 3% stop, 1:5
  const [c, setC] = useState(() => PNL_STORE.get(id) || fresh())
  useEffect(() => { setC(PNL_STORE.get(id) || fresh()) }, [id])
  // follow the live default (lot size / ATM premium) until the user edits a field
  useEffect(() => { if (!c.edited) setC(x => ({ ...x, buy: buy ?? x.buy, qty: lot || x.qty })) }, [buy, lot])
  useEffect(() => { PNL_STORE.set(id, c) }, [id, c])
  const set = patch => setC(x => ({ ...x, ...patch, edited: true }))
  const num = v => v === '' ? '' : Number(v)
  const b = Number(c.buy) || 0, tg = Number(c.tgt) || 0, sl = Number(c.sl) || 0
  const ratio = sl > 0 && RR.includes(+(tg / sl).toFixed(6)) ? +(tg / sl).toFixed(6) : null  // which 1:N button is on (else Custom)
  const units = (Number(c.qty) || 0) * (Number(c.lots) || 0)
  const sell = b * (1 + tg / 100), slPx = b * (1 - sl / 100)
  const totBuy = b * units, totSell = sell * units, pnl = totSell - totBuy, slLoss = (slPx - b) * units
  const inp = (k, step = 'any') => <input type="number" step={step} value={c[k]} onChange={e => set({ [k]: num(e.target.value) })} />
  const pctIn = k => <input type="number" step="0.5" min="0" value={c[k]} onChange={e => set({ [k]: num(e.target.value) })} />  // same box size as the other inputs
  // Horizontal strip (inside the Index Options Expiries card): every field side by side.
  const slPxIn = <input type="number" step="any" value={+slPx.toFixed(2)} onChange={e => b && set({ sl: +((1 - (Number(e.target.value) || 0) / b) * 100).toFixed(2) })} />
  const sellIn = <input type="number" step="any" value={+sell.toFixed(2)} onChange={e => b && set({ tgt: +(((Number(e.target.value) || 0) / b - 1) * 100).toFixed(2) })} />
  if (horizontal) return <section className="pnl-calc pnl-h">
    <div className="pnl-h-head"><h3>Trade P&amp;L · {name}</h3>
      <div className="seg rr-seg" title="Risk : reward — 1:3 means the target is 3 × your stop-loss % (e.g. 3% stop → 9% target)">
        {RR.map(n => <button key={n} className={ratio === n ? 'on' : ''} onClick={() => set({ tgt: +((sl || SL_DEFAULT) * n).toFixed(2), sl: sl || SL_DEFAULT })}>1:{n}</button>)}
        <button className={ratio == null ? 'on' : ''} onClick={() => set({})} title="Set your own stop-loss % and target %">Custom</button>
      </div>
      {buyLabel && !c.edited && <span className="muted small">Buy price: {buyLabel}</span>}
      {c.edited && <button className="btn sm" onClick={() => setC(fresh())}>Reset</button>}
    </div>
    <div className="pnl-cards">  {/* Buy | Sell | P&L */}
      <div className="pnl-card buy"><h4>Buy</h4>
        <div className="pnl-h-grid">
          <label><span>Buy price</span>{inp('buy')}</label>
          <label><span>Quantity (lot {lot || 1})</span>{inp('qty', 1)}</label>
          <label><span>Lots</span>{inp('lots', 1)}</label>
          <div className="calc"><span>Total buy</span><b>{n2(totBuy)}</b></div>
        </div></div>
      <div className="pnl-card sell"><h4>Sell</h4>
        <div className="pnl-h-grid">
          <label><span>Stop-loss (%)</span>{pctIn('sl')}</label>
          <label><span>SL price</span>{slPxIn}</label>
          <label><span>Target profit (%)</span>{pctIn('tgt')}</label>
          <label><span>Sell price</span>{sellIn}</label>
          <div className="calc"><span>Total sell</span><b>{n2(totSell)}</b></div>
        </div></div>
      <div className="pnl-card result"><h4>P&amp;L</h4>
        <div className="pnl-h-grid">
          <div className="calc big"><span>P&amp;L at target</span><b className={pnl > 0 ? 'up' : pnl < 0 ? 'down' : ''}>{pnl > 0 ? '+' : ''}{n2(pnl)}</b></div>
          <div className="calc"><span>Loss at stop-loss</span><b className={slLoss < 0 ? 'down' : ''}>{n2(slLoss)}</b></div>
          <div className="calc"><span>Risk : reward</span><b>{sl > 0 ? '1 : ' + (+(tg / sl).toFixed(2)) : '—'}</b></div>
        </div></div>
    </div>
    <div className="muted small">1:N = target is N × your stop-loss % (default 3% stop; Custom: set your own). Edit a % or a price — the other follows. Total = price × quantity × lots. Your numbers, not a recommendation.</div>
  </section>
  return <section className="lc-card pnl-calc">
    <div className="lc-card-h"><h3>Trade P&amp;L · {name}</h3>
      {c.edited && <button className="btn sm" onClick={() => setC(fresh())}>Reset</button>}</div>
    <div className="seg rr-seg" title="Risk : reward — 1:3 means the target is 3 × your stop-loss % (e.g. 3% stop → 9% target)">
      {RR.map(n => <button key={n} className={ratio === n ? 'on' : ''} onClick={() => set({ tgt: +((sl || SL_DEFAULT) * n).toFixed(2), sl: sl || SL_DEFAULT })}>1:{n}</button>)}
      <button className={ratio == null ? 'on' : ''} onClick={() => set({})} title="Set your own stop-loss % and target % below">Custom</button>
    </div>
    <table className="pnl-tbl"><tbody>
      <tr><td>Buy price {buyLabel && !c.edited && <div className="muted small">{buyLabel}</div>}</td><td>{inp('buy')}</td></tr>
      <tr><td>Quantity <span className="muted">(lot size{lot ? ' ' + lot : ''})</span></td><td>{inp('qty', 1)}</td></tr>
      <tr><td>Lots</td><td>{inp('lots', 1)}</td></tr>
      <tr className="calc-row"><td>Total buy</td><td>{n2(totBuy)}</td></tr>
      <tr><td>Stop-loss <span className="muted">(%)</span></td><td>{pctIn('sl')}</td></tr>
      <tr><td>SL price</td><td><input type="number" step="any" value={+slPx.toFixed(2)} onChange={e => b && set({ sl: +((1 - (Number(e.target.value) || 0) / b) * 100).toFixed(2) })} /></td></tr>
      <tr className="calc-row"><td>Loss at SL</td><td className={slLoss < 0 ? 'down' : ''}>{n2(slLoss)}</td></tr>
      <tr><td>Target profit <span className="muted">(%)</span></td><td>{pctIn('tgt')}</td></tr>
      <tr><td>Sell price</td><td><input type="number" step="any" value={+sell.toFixed(2)} onChange={e => b && set({ tgt: +(((Number(e.target.value) || 0) / b - 1) * 100).toFixed(2) })} /></td></tr>
      <tr className="calc-row"><td>Total sell</td><td>{n2(totSell)}</td></tr>
      <tr className="calc-row big"><td>P&amp;L at target</td><td className={pnl > 0 ? 'up' : pnl < 0 ? 'down' : ''}>{pnl > 0 ? '+' : ''}{n2(pnl)}</td></tr>
    </tbody></table>
    <div className="muted small">1:N = target is N × your stop-loss % (default 3% stop; Custom: set your own). SL / sell price = buy price − SL % / + target % (edit either). Total = price × quantity × lots. Your numbers, not a recommendation.</div>
  </section>
}
