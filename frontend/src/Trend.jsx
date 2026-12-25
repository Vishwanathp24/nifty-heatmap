import React, { useContext, useMemo, useState } from 'react'
import { CopyTv, Empty, NEAR52_HIGH, NEAR52_LOW, NEAR52_OPTS, near52, Seg, SortTh, StockLink, TopTag, useTopPass, VolCtx, VolTd, VolTh, Y52Td, Y52Th } from './components.jsx'
import { fmtNum, hhmmTo12, isNum, sortRows, useSessionState } from './lib.js'

// Indicator checks per timeframe. Bullish: price above VWAP / EMA 5 / EMA 9,
// Supertrend up, RSI above the threshold, ADX above the threshold (trend strength),
// DI+ above DI-. Bearish mirrors each one (RSI below 100 - threshold, DI- above DI+).
// Stocks also check EMA 21 (8 conditions per timeframe); crypto keeps 7.
const COLS7 = [
  ['vwap', 'VWAP'], ['ema5', 'EMA 5'], ['ema9', 'EMA 9'], ['st', 'ST'],
  ['rsi', 'RSI'], ['adx', 'ADX'], ['dip', 'DI +'], ['dim', 'DI −'],
]
const COLS8 = [...COLS7.slice(0, 3), ['ema21', 'EMA 21'], ...COLS7.slice(3)]

function checks(t, bull, rsiMin, adxMin, e21) {
  if (!t) return null
  const above = v => isNum(v) && (bull ? t.close > v : t.close < v)
  return {
    vwap: above(t.vwap), ema5: above(t.ema5), ema9: above(t.ema9), ...(e21 ? { ema21: above(t.ema21) } : {}),
    st: t.st_dir === (bull ? 1 : -1),
    rsi: isNum(t.rsi) && (bull ? t.rsi > rsiMin : t.rsi < 100 - rsiMin),
    adx: isNum(t.adx) && t.adx > adxMin,
    dip: isNum(t.dip) && isNum(t.dim) && (bull ? t.dip > t.dim : t.dim > t.dip),
  }
}
const passCount = c => c ? Object.values(c).filter(Boolean).length : 0

function Cells({ t, c, bull, cols: COLS }) {
  if (!t) return COLS.map(([k]) => <td key={k} className="num muted">—</td>)
  return COLS.map(([k]) => {
    // DI−/DI+: the line against the chosen direction is shown neutral, as in the reference table.
    const neutral = (bull && k === 'dim') || (!bull && k === 'dip')
    const ok = k === 'dim' || k === 'dip' ? c.dip : c[k]
    const val = k === 'rsi' || k === 'adx' || k === 'dip' || k === 'dim' ? fmtNum(t[k], 1) : fmtNum(t[k], t[k] >= 1000 ? 1 : 2)
    return <td key={k} className={'num ind ' + (neutral ? 'neutral' : ok ? 'pass' : 'fail')}
      title={k === 'st' ? `Supertrend ${t.st_dir === 1 ? 'UP' : 'DOWN'}` : undefined}>{val}</td>
  })
}

// Rows with their pass/fail checks and score for the chosen settings.
const STEP_KEYS = ['close', 'vwap', 'ema5', 'ema9', 'st_dir', 'rsi', 'adx', 'dip', 'dim', 'ema21']
const unpack = a => a ? Object.fromEntries(STEP_KEYS.map((k, i) => [k, a[i]])) : null

// Replay today's 15-min candles: the time from which every selected condition has held.
function sinceFor(steps, bull, rsiMin, adxMin, use15, use60, e21, use30 = false) {
  let since = null
  for (const [t, a15, a60, a30] of steps || []) {
    const n = (use15 ? passCount(checks(unpack(a15), bull, rsiMin, adxMin, e21)) : 0) + (use60 ? passCount(checks(unpack(a60), bull, rsiMin, adxMin, e21)) : 0) + (use30 ? passCount(checks(unpack(a30), bull, rsiMin, adxMin, e21)) : 0)
    const ok = n === (use15 ? (e21 ? 8 : 7) : 0) + (use60 ? (e21 ? 8 : 7) : 0) + (use30 ? (e21 ? 8 : 7) : 0)
    since = ok ? (since || t) : null
  }
  return since
}

// Timeframe choice -> which charts count: '15', '30', '60', 'b30' (15 + 30), 'all3' (15 + 30 + 60) or 'both' (15 + 60, crypto only)
const tfUse = tfs => ({ use15: ['15', 'b30', 'both', 'all3'].includes(tfs), use30: ['30', 'b30', 'all3'].includes(tfs), use60: ['60', 'both', 'all3'].includes(tfs) })

// either: with both timeframes selected, a row qualifies when all 7 hold on 15-min OR on 1-hour
// (crypto); otherwise all selected conditions must hold together (stocks).
export function trendRows(rows, { dir, tfs, rsiMin, adxMin, either = false }) {
  const bull = dir === 'bull', { use15, use30, use60 } = tfUse(tfs)
  const union = either && use15 && use60, e21 = !either
  return (rows || []).map(r => {
    const c15 = checks(r.tf15, bull, rsiMin, adxMin, e21), c60 = checks(r.tf60, bull, rsiMin, adxMin, e21), c30 = checks(r.tf30, bull, rsiMin, adxMin, e21)
    const p15 = passCount(c15), p60 = passCount(c60), p30 = passCount(c30)
    const score = (use15 ? p15 : 0) + (use60 ? p60 : 0) + (use30 ? p30 : 0)
    let since, ok
    if (union) {
      const s = [p15 === 7 && sinceFor(r.steps, bull, rsiMin, adxMin, true, false), p60 === 7 && sinceFor(r.steps, bull, rsiMin, adxMin, false, true)].filter(Boolean).sort()
      since = s[0] || null; ok = p15 === 7 || p60 === 7
    } else {
      since = sinceFor(r.steps, bull, rsiMin, adxMin, use15, use60, e21, use30); ok = score === trendNeed(tfs, either)
    }
    return { ...r, c15, c30, c60, p15, p30, p60, rsi30: r.tf30?.rsi, adx30: r.tf30?.adx, score, ok, since, adx15: r.tf15?.adx, adx60: r.tf60?.adx, rsi15: r.tf15?.rsi, rsi60: r.tf60?.rsi }
  })
}
export const trendNeed = (tfs, crypto = false) => (crypto ? 7 : 8) * (tfs === 'all3' ? 3 : tfs === 'both' || tfs === 'b30' ? 2 : 1)
// Min score choices: all conditions down to about two-thirds of them
export const trendMins = need => Array.from({ length: need === 24 ? 9 : need === 16 ? 6 : 4 }, (_, i) => need - i)

export function useTrendSettings(prefix = 'trend') {
  const [dir, setDir] = useSessionState(prefix + '.dir', 'bull')
  const [tfs, setTfs] = useSessionState(prefix + '.tfs', prefix === 'ctrend' ? 'both' : '15')
  const [rsiMin, setRsiMin] = useSessionState(prefix + '.rsi', 60)
  const [adxMin, setAdxMin] = useSessionState(prefix + '.adx', 25)
  const [universe, setUniverse] = useSessionState(prefix + '.universe', 'fo')
  return { dir, setDir, tfs, setTfs, rsiMin, setRsiMin, adxMin, setAdxMin, universe, setUniverse }
}

// Banking Stocks: fixedList = the rows are already the chosen list (no F&O / All switch); pass = its own Top 10 / 20 filter
// crypto: link(row) renders the symbol link and hides the F&O / All switch
// min / setMin (stocks): Min score dropdown instead of the "all conditions" checkbox.
// Trend vs the 52-week range (crypto Trending: coins carry from_high_1y / from_low_1y)
function trend52(bull, fh, fl) {
  const nh = isNum(fh) && fh >= -NEAR52_HIGH, nl = isNum(fl) && fl <= NEAR52_LOW
  if (bull && nh) return { rank: 1, tone: 'up', text: '▲ Uptrend near 52W high', tip: `Trending up within ${NEAR52_HIGH}% of its 52-week high` }
  if (!bull && nl) return { rank: 1, tone: 'down', text: '▼ Downtrend near 52W low', tip: `Trending down within ${NEAR52_LOW}% of its 52-week low` }
  if (bull && nl) return { rank: 2, tone: 'up', text: '▲ Turning up near 52W low', tip: `Trending up while within ${NEAR52_LOW}% of its 52-week low` }
  if (!bull && nh) return { rank: 2, tone: 'down', text: '▼ Turning down near 52W high', tip: `Trending down while within ${NEAR52_HIGH}% of its 52-week high` }
  return null
}

export default function Trend({ trend, settings, link, prefix = 'trend', fmtLtp = fmtNum, noun = 'stock', either = false, onPick, picked, min, minOther, setMin, fixedList = false, pass }) {
  const { dir, setDir, tfs, setTfs, rsiMin, setRsiMin, adxMin, setAdxMin, universe, setUniverse } = settings
  const [allOnly, setAllOnly] = useSessionState(prefix + '.allOnly', true)
  const [search, setSearch] = useState('')
  const is52 = prefix === 'ctrend'  // crypto: 52W read column + 52W switch
  const [f52, setF52] = useSessionState(prefix + '.f52', 'all')
  const [sort, setSort] = useState({ key: 'score', dir: 'desc' })
  const data = trend.data
  const bull = dir === 'bull'
  const { use15, use30, use60 } = tfUse(tfs)
  const union = either && use15 && use60
  const need = union ? 7 : trendNeed(tfs, either)
  const COLS = either ? COLS7 : COLS8, emas = either ? 'EMA 5 and EMA 9' : 'EMA 5, EMA 9 and EMA 21'
  const tfWord = union ? ' on 15 Min or 1 Hour' : ''

  const rows = useMemo(() => trendRows(data?.rows, { dir, tfs, rsiMin, adxMin, either }), [data, dir, tfs, rsiMin, adxMin, either])
  const q = search.trim().toUpperCase()
  const inList = r => (fixedList || universe === 'all' || r.fo) && (!q || r.symbol.includes(q) || (r.company || '').toUpperCase().includes(q))
  const vol5 = useContext(VolCtx)  // Vol vs 5D, so the column can be sorted
  const base = rows.filter(r => inList(r)
    && (!is52 || near52(f52, r.from_high_1y, r.from_low_1y)))
    .map(r => ({ ...r, vol_ratio: vol5[r.symbol] }))
    .map(r => { if (!is52) return r; const x = trend52(bull, r.from_high_1y, r.from_low_1y); return { ...r, r52: x, r52_rank: x ? x.rank : 9 } })
  const full = base.filter(r => r.ok)
  const sharedPass = useTopPass(), topPass = pass || sharedPass
  const useMin = min != null && !union
  const sorted = sortRows(useMin ? base.filter(r => r.score >= min) : allOnly ? full : base, sort.key, sort.dir)
  const shown = link ? sorted : topPass(sorted)  // crypto (link) has no NSE Top 20
  // Stocks: how many each side lists. The other side is counted with the Min score it opens on.
  const other = useMemo(() => link ? [] : trendRows(data?.rows, { dir: bull ? 'bear' : 'bull', tfs, rsiMin, adxMin }), [data, dir, tfs, rsiMin, adxMin])
  const nOther = link ? 0 : topPass(other.filter(r => inList(r) && r.score >= (minOther ?? need))).length
  const sideLabel = (word, on) => link ? word : <>{word} <span className="count">{on ? shown.length : nOther}</span></>
  const sp = { sort, setSort }

  return <>
    <div className="toolbar trend-bar">
      <Seg value={dir} onChange={setDir} options={[{ value: 'bull', label: sideLabel('Bullish', bull), tone: 'up' }, { value: 'bear', label: sideLabel('Bearish', !bull), tone: 'down' }]} />
      <Seg value={tfs} onChange={setTfs} options={[...(link ? [{ value: 'both', label: '15 Min + 1 Hour' }] : [{ value: 'b30', label: '15 Min + 30 Min' }, { value: 'all3', label: '15 Min + 30 Min + 1 Hour' }]), { value: '15', label: '15 Min only' }, ...(link ? [] : [{ value: '30', label: '30 Min only' }]), { value: '60', label: '1 Hour only' }]} />
      {!link && <CopyTv symbols={shown.map(r => r.symbol)} />}
      {is52 && <Seg value={f52} onChange={setF52} options={NEAR52_OPTS} />}
      {is52 && <CopyTv symbols={shown.map(r => r.symbol)} tv={s => 'OKX:' + s + 'USDT'} />}
      <label className="field-inline">RSI {bull ? '>' : '<'}
        <select value={rsiMin} onChange={e => setRsiMin(Number(e.target.value))}>
          {[50, 55, 60, 65, 70].map(v => <option key={v} value={v}>{bull ? v : 100 - v}</option>)}</select></label>
      <label className="field-inline">ADX &gt;
        <select value={adxMin} onChange={e => setAdxMin(Number(e.target.value))}>
          {[20, 25, 30, 40].map(v => <option key={v} value={v}>{v}</option>)}</select></label>
      {!link && !fixedList && <Seg value={universe} onChange={setUniverse} options={[{ value: 'fo', label: 'F&O' }, { value: 'all', label: 'All' }]} />}
      <input className="search" placeholder="Search symbol" value={search} onChange={e => setSearch(e.target.value)} />
      {useMin ? <label className="check-label min-f">Min score <select value={min} onChange={e => setMin(Number(e.target.value))}>{[...trendMins(need)].reverse().map(v => <option key={v} value={v}>{v} of {need}</option>)}</select></label>
        : <label className="check-label"><input type="checkbox" checked={allOnly} onChange={e => setAllOnly(e.target.checked)} />Only {noun}s meeting all {need} conditions{tfWord}</label>}
    </div>
    <p className="muted small qualify-line"><b className={bull ? 'up' : 'down'}>{useMin ? shown.length : full.length}</b> of {base.length} {noun}s meet {useMin && min < need ? `at least ${min} of ${need}` : `all ${need}`} {bull ? 'bullish' : 'bearish'} conditions{tfWord}.{' '}
      VWAP · EMA 5 · EMA 9{either ? '' : ' · EMA 21'} · Supertrend (10, 3) · RSI 14 · ADX / DI 14 on 15-min, 30-min and 1-hour candles ({bull ? `price above VWAP, ${emas} · Supertrend UP · RSI > ${rsiMin} · ADX > ${adxMin} · DI+ > DI−` : `price below VWAP, ${emas} · Supertrend DOWN · RSI < ${100 - rsiMin} · ADX > ${adxMin} · DI− > DI+`}
      {union ? ', on 15-min or on 1-hour — either is enough' : tfs === 'all3' ? ', on 15-min, 30-min and 1-hour together' : tfs === 'b30' ? ', on both 15-min and 30-min' : use15 && use60 ? ', on both 15-min and 1-hour' : use15 ? ', on 15-min' : use30 ? ', on 30-min' : ', on 1-hour'}).</p>
    {<div className="tbl-wrap panel trend-wrap">
        <table className={'tbl trend-tbl' + (either ? '' : ' e21') + (onPick ? ' pickable' : '')}>
          <thead>
            <tr className="grp"><th colSpan={is52 ? 8 : 7} />
              {use15 && <th colSpan={COLS.length} className="grp-h">15 Min</th>}
              {use30 && <th colSpan={COLS.length} className="grp-h">30 Min</th>}
              {use60 && <th colSpan={COLS.length} className="grp-h">1 Hour</th>}</tr>
            <tr>
              <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
              <SortTh label="Sector" k="sector" {...sp} defaultDir="asc" />
              <SortTh label="LTP" k="ltp" {...sp} num />
              <SortTh label="Chg %" k="pct_prev" {...sp} num />
              {prefix === 'ctrend' ? <SortTh label="Vol vs 5D" k="vol_5d" {...sp} num title="Last 24 hours' volume ÷ the average of the last 5 full days (OKX)" /> : <VolTh sp={sp} />}
              <SortTh label="Score" k="score" {...sp} num title={union ? 'Conditions met on 15 Min · on 1 Hour (out of 7 each)' : `Conditions met out of ${need}`} />
              {is52 && <SortTh label="52W read" k="r52_rank" {...sp} defaultDir="asc" title="The trend vs the 52-week range: an uptrend near the 52W high or a downtrend near the 52W low is also at a 1-year extreme" />}
              <SortTh label="Time" k="since" {...sp} title={`Time (IST) since when the ${noun} has met every selected condition today (close of the first qualifying 15-min candle)`} />
              {use15 && COLS.map(([k, l]) => k === 'rsi' ? <SortTh key={'a' + k} label={l} k="rsi15" {...sp} num /> : k === 'adx' ? <SortTh key={'a' + k} label={l} k="adx15" {...sp} num /> : <th key={'a' + k} className="num">{l}</th>)}
              {use30 && COLS.map(([k, l]) => k === 'rsi' ? <SortTh key={'c' + k} label={l} k="rsi30" {...sp} num /> : k === 'adx' ? <SortTh key={'c' + k} label={l} k="adx30" {...sp} num /> : <th key={'c' + k} className="num">{l}</th>)}
              {use60 && COLS.map(([k, l]) => k === 'rsi' ? <SortTh key={'b' + k} label={l} k="rsi60" {...sp} num /> : k === 'adx' ? <SortTh key={'b' + k} label={l} k="adx60" {...sp} num /> : <th key={'b' + k} className="num">{l}</th>)}
            <Y52Th /></tr>
          </thead>
          <tbody>{shown.map(r => <tr key={r.symbol} onClick={onPick && (() => onPick(r))} className={picked === r.symbol ? 'active' : undefined}>
            <td>{link ? link(r) : <><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></>}</td>
            <td className="muted">{r.sector}</td>
            <td className="num">{fmtLtp(r.ltp)}</td>
            <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
            {prefix === 'ctrend' ? <td className={'num ' + (r.vol_5d >= 1.5 ? 'up strong' : 'muted')}>{isNum(r.vol_5d) ? r.vol_5d.toFixed(2) + '×' : '—'}</td> : <VolTd symbol={r.symbol} />}
            <td className={'num strong ' + (r.ok ? (bull ? 'up' : 'down') : '')}>{union ? <><span className={r.p15 === 7 ? '' : 'muted'}>{r.p15}</span> · <span className={r.p60 === 7 ? '' : 'muted'}>{r.p60}</span></> : `${r.score}/${need}`}</td>
            {is52 && <td className={r.r52 ? r.r52.tone + ' strong small' : 'muted'} title={r.r52?.tip}>{r.r52 ? r.r52.text : '—'}</td>}
            <td className="num">{!r.ok ? '—' : r.since ? hhmmTo12(r.since) : 'just now'}</td>
            {use15 && <Cells t={r.tf15} c={r.c15} bull={bull} cols={COLS} />}
            {use30 && <Cells t={r.tf30} c={r.c30} bull={bull} cols={COLS} />}
            {use60 && <Cells t={r.tf60} c={r.c60} bull={bull} cols={COLS} />}
          <Y52Td s={r} {...(prefix === 'ctrend' ? { own: true, y: isNum(r.high_1y) ? [r.high_1y, r.low_1y] : null, fmt: fmtLtp } : {})} /></tr>)}</tbody>
        </table>
        {!shown.length && <Empty>{useMin ? `No ${noun} reaches this score right now. Pick a lower Min score, the other side or another chart.` : `No ${noun} meets every condition right now. Untick “Only ${noun}s meeting all conditions” to see the closest ones (sort by Score).`}</Empty>}
      </div>}
    <p className="muted small">Green = condition met, red = not met, grey = the opposing DI line. Values use the latest candle, which is still forming during market hours, so they change through the day (Yahoo data can lag NSE by a minute or two). An indicator screen, not a buy/sell recommendation.</p>
  </>
}
