import React, { useContext, useEffect, useMemo, useState } from 'react'
import { BiasPill, CopyTv, Empty, Pct, Seg, SortTh, StockLink, TopFilter, TopMoversCtx, TopTag, topRows, useTopPass, Y52Td, Y52Th, IxTag, MomFilter, MomTd, MomTh, useSort, VolTd, VolTh } from './components.jsx'
import { api, fmtNum, heatClass, fmtVol, hhmmTo12, isNum, istTime, setSessionValue, sortRows, usePersistentState, usePoll, useSessionState } from './lib.js'
import Trend, { trendMins, trendNeed, trendRows, useTrendSettings } from './Trend.jsx'
import { SectorMulti, StockDrawer } from './Scanner.jsx'
import { FoMovers, inR, PctBox, rng } from './Heatmap.jsx'
import { INDIA, OptionsBoard } from './CryptoOptions.jsx'
import { ChartView } from './Chart.jsx'
import { OS_CHECKS, OS_KIND, OsPlan, osNear, osRegime, osScore } from './OptSell.jsx'
import { OptionOutlook } from './Outlook.jsx'

// Condition scans modelled on the Chartink screens the user follows. "Daily" = today's
// candle (NSE official open/high/low/last/volume) on top of Yahoo daily history;
// "1 hour" = 09:15-aligned hourly candles, the latest one still forming in market hours.
const n2 = v => fmtNum(v, 2)
const gt = (a, b) => isNum(a) && isNum(b) && a > b
const lt = (a, b) => isNum(a) && isNum(b) && a < b

const m1Pct = (a, b) => isNum(a) && b ? (a / b - 1) * 100 : null

const SCANS = {
  bull: {
    title: 'Bullish Intraday', universe: 'fo', tone: 'up',
    about: 'F&O stocks (futures segment) where the daily and hourly close are above their 20-period SMA and above the highs of the previous 5 candles, with RSI above 60 on both.',
    conds: [
      { k: 'dsma', label: 'D SMA 20', title: 'Daily close > daily SMA(close, 20)', val: r => r.daily?.sma20, pass: r => gt(r.daily?.close, r.daily?.sma20) },
      { k: 'dhi', label: 'D 5-day High', title: 'Daily close > high of each of the last 5 days', val: r => r.daily?.hi5, pass: r => gt(r.daily?.close, r.daily?.hi5) },
      { k: 'hsma', label: '1H SMA 20', title: '1-hour close > 1-hour SMA(close, 20)', val: r => r.hourly?.sma20, pass: r => gt(r.hourly?.close, r.hourly?.sma20) },
      { k: 'hhi', label: '1H 5-bar High', title: '1-hour close > high of each of the previous 5 hourly candles', val: r => r.hourly?.hi5, pass: r => gt(r.hourly?.close, r.hourly?.hi5) },
      { k: 'drsi', label: 'D RSI', title: 'Daily RSI(14) > 60', val: r => r.daily?.rsi, fmt: v => fmtNum(v, 1), pass: r => gt(r.daily?.rsi, 60) },
      { k: 'hrsi', label: '1H RSI', title: '1-hour RSI(14) > 60', val: r => r.hourly?.rsi, fmt: v => fmtNum(v, 1), pass: r => gt(r.hourly?.rsi, 60) },
    ],
  },
  bear: {
    title: 'Bearish Intraday', universe: 'fo', tone: 'down',
    about: 'F&O stocks (futures segment) where the daily and hourly close are below their 20-period SMA and below the lows of the previous 5 candles, with RSI below 40 on both.',
    conds: [
      { k: 'dsma', label: 'D SMA 20', title: 'Daily close < daily SMA(close, 20)', val: r => r.daily?.sma20, pass: r => lt(r.daily?.close, r.daily?.sma20) },
      { k: 'dlo', label: 'D 5-day Low', title: 'Daily close < low of each of the last 5 days', val: r => r.daily?.lo5, pass: r => lt(r.daily?.close, r.daily?.lo5) },
      { k: 'hsma', label: '1H SMA 20', title: '1-hour close < 1-hour SMA(close, 20)', val: r => r.hourly?.sma20, pass: r => lt(r.hourly?.close, r.hourly?.sma20) },
      { k: 'hlo', label: '1H 5-bar Low', title: '1-hour close < low of each of the previous 5 hourly candles', val: r => r.hourly?.lo5, pass: r => lt(r.hourly?.close, r.hourly?.lo5) },
      { k: 'drsi', label: 'D RSI', title: 'Daily RSI(14) < 40', val: r => r.daily?.rsi, fmt: v => fmtNum(v, 1), pass: r => lt(r.daily?.rsi, 40) },
      { k: 'hrsi', label: '1H RSI', title: '1-hour RSI(14) < 40', val: r => r.hourly?.rsi, fmt: v => fmtNum(v, 1), pass: r => lt(r.hourly?.rsi, 40) },
    ],
  },
  // 5-min momentum screens (Chartink style). [0] = latest 5-min candle, still forming in market hours.
  m5bull: {
    title: '5 Min Momentum (Bullish)', universe: 'fo', tone: 'up',
    about: 'F&O stocks up 2% or more on the day, with the latest 5-minute candle on 1.5× the average volume of the 20 before it, above VWAP, EMA 5 > EMA 9 > EMA 15, and RSI between 55 and 75.',
    conds: [
      { k: 'day', label: 'Day +2%', title: 'Daily close > 1 day ago close × 1.02 (up 2% or more today)', val: r => r.pct_prev, fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => gt(r.pct_prev, 2) },
      { k: 'vol', label: 'Vol × 20 avg', title: '5-min volume > SMA(volume, 20) of the previous 20 candles × 1.5', val: r => r.m5?.vol_sma20 ? r.m5.vol / r.m5.vol_sma20 : null, fmt: v => isNum(v) ? v.toFixed(2) + '×' : '—', pass: r => gt(r.m5?.vol, r.m5?.vol_sma20 * 1.5) },
      { k: 'vwap', label: 'VWAP', title: '5-min close > VWAP', val: r => r.m5?.vwap, pass: r => gt(r.m5?.close, r.m5?.vwap) },
      { k: 'e59', label: 'EMA 5 > 9', title: '5-min EMA(5) > EMA(9)', val: r => r.m5?.ema5, pass: r => gt(r.m5?.ema5, r.m5?.ema9) },
      { k: 'e915', label: 'EMA 9 > 15', title: '5-min EMA(9) > EMA(15)', val: r => r.m5?.ema9, pass: r => gt(r.m5?.ema9, r.m5?.ema15) },
      { k: 'rsi', label: 'RSI 55–75', title: '5-min RSI(14) > 55 and < 75', val: r => r.m5?.rsi, fmt: v => fmtNum(v, 1), pass: r => gt(r.m5?.rsi, 55) && lt(r.m5?.rsi, 75) },
    ],
  },
  m5bear: {
    title: '5 Min Momentum (Bearish)', universe: 'fo', tone: 'down',
    about: 'F&O stocks down 2% or more on the day, with the latest 5-minute candle on 1.5× the average volume of the 20 before it, below VWAP, EMA 5 < EMA 9 < EMA 15, and RSI between 25 and 45.',
    conds: [
      { k: 'day', label: 'Day −2%', title: 'Daily close < 1 day ago close × 0.98 (down 2% or more today)', val: r => r.pct_prev, fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => lt(r.pct_prev, -2) },
      { k: 'vol', label: 'Vol × 20 avg', title: '5-min volume > SMA(volume, 20) of the previous 20 candles × 1.5', val: r => r.m5?.vol_sma20 ? r.m5.vol / r.m5.vol_sma20 : null, fmt: v => isNum(v) ? v.toFixed(2) + '×' : '—', pass: r => gt(r.m5?.vol, r.m5?.vol_sma20 * 1.5) },
      { k: 'vwap', label: 'VWAP', title: '5-min close < VWAP', val: r => r.m5?.vwap, pass: r => lt(r.m5?.close, r.m5?.vwap) },
      { k: 'e59', label: 'EMA 5 < 9', title: '5-min EMA(5) < EMA(9)', val: r => r.m5?.ema5, pass: r => lt(r.m5?.ema5, r.m5?.ema9) },
      { k: 'e915', label: 'EMA 9 < 15', title: '5-min EMA(9) < EMA(15)', val: r => r.m5?.ema9, pass: r => lt(r.m5?.ema9, r.m5?.ema15) },
      { k: 'rsi', label: 'RSI 25–45', title: '5-min RSI(14) < 45 and > 25', val: r => r.m5?.rsi, fmt: v => fmtNum(v, 1), pass: r => lt(r.m5?.rsi, 45) && gt(r.m5?.rsi, 25) },
    ],
  },
  // 3-min VWAP pullback screens (Chartink style). [0] = latest 3-minute candle, [-1] the one before.
  vwbull: {
    title: 'VWAP Pullback (Bullish)', universe: 'fo', tone: 'up',
    about: 'F&O stocks in an uptrend above VWAP that dip back to VWAP on the latest 3-minute candle and close green just above it (within 0.3%), with a hammer or bullish engulfing candle.',
    conds: [
      { k: 'prev', label: 'Prev > VWAP', title: '[-1] 3-min close > [-1] 3-min VWAP: the candle before was above VWAP', val: r => r.m3?.pc, pass: r => gt(r.m3?.pc, r.m3?.vwap1) },
      { k: 'rise', label: 'VWAP rising', title: '[0] VWAP > VWAP 3 candles ago', val: r => r.m3?.vwap, pass: r => gt(r.m3?.vwap, r.m3?.vwap3) },
      { k: 'touch', label: 'Low at VWAP', title: '[0] low ≤ VWAP × 1.001: the candle dipped to VWAP', val: r => r.m3?.l, pass: r => isNum(r.m3?.l) && isNum(r.m3?.vwap) && r.m3.l <= r.m3.vwap * 1.001 },
      { k: 'above', label: 'Close > VWAP', title: '[0] close > VWAP', val: r => r.m3?.c, pass: r => gt(r.m3?.c, r.m3?.vwap) },
      { k: 'green', label: 'Green candle', title: '[0] close > open', val: r => r.m3?.o, pass: r => gt(r.m3?.c, r.m3?.o) },
      { k: 'near', label: '≤ 0.3% above', title: '[0] close ≤ VWAP × 1.003: still close to VWAP, not run away', val: r => isNum(r.m3?.c) && r.m3?.vwap ? (r.m3.c / r.m3.vwap - 1) * 100 : null, fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => isNum(r.m3?.c) && isNum(r.m3?.vwap) && r.m3.c <= r.m3.vwap * 1.003 },
      { k: 'pat', label: 'Pattern', title: 'Hammer (open − low ≥ 2 × body, high − close ≤ body) OR bullish engulfing (previous red, open ≤ previous close, close ≥ previous open)', val: r => bullPattern(r.m3), fmt: v => v || '—', pass: r => !!bullPattern(r.m3) },
    ],
  },
  vwbear: {
    title: 'VWAP Pullback (Bearish)', universe: 'fo', tone: 'down',
    about: 'F&O stocks in a downtrend below VWAP that bounce up to VWAP on the latest 3-minute candle and close red just below it (within 0.3%), with a shooting star or bearish engulfing candle.',
    conds: [
      { k: 'prev', label: 'Prev < VWAP', title: '[-1] 3-min close < [-1] 3-min VWAP: the candle before was below VWAP', val: r => r.m3?.pc, pass: r => lt(r.m3?.pc, r.m3?.vwap1) },
      { k: 'fall', label: 'VWAP falling', title: '[0] VWAP < VWAP 3 candles ago', val: r => r.m3?.vwap, pass: r => lt(r.m3?.vwap, r.m3?.vwap3) },
      { k: 'touch', label: 'High at VWAP', title: '[0] high ≥ VWAP × 0.999: the candle rose to VWAP', val: r => r.m3?.h, pass: r => isNum(r.m3?.h) && isNum(r.m3?.vwap) && r.m3.h >= r.m3.vwap * 0.999 },
      { k: 'below', label: 'Close < VWAP', title: '[0] close < VWAP', val: r => r.m3?.c, pass: r => lt(r.m3?.c, r.m3?.vwap) },
      { k: 'red', label: 'Red candle', title: '[0] close < open', val: r => r.m3?.o, pass: r => lt(r.m3?.c, r.m3?.o) },
      { k: 'near', label: '≤ 0.3% below', title: '[0] close ≥ VWAP × 0.997: still close to VWAP', val: r => isNum(r.m3?.c) && r.m3?.vwap ? (r.m3.c / r.m3.vwap - 1) * 100 : null, fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => isNum(r.m3?.c) && isNum(r.m3?.vwap) && r.m3.c >= r.m3.vwap * 0.997 },
      { k: 'pat', label: 'Pattern', title: 'Shooting star (high − open ≥ 2 × body, close − low ≤ body) OR bearish engulfing (previous green, open ≥ previous close, close ≤ previous open)', val: r => bearPattern(r.m3), fmt: v => v || '—', pass: r => !!bearPattern(r.m3) },
    ],
  },
  // First 1-minute candle of the day (9:15), fixed once 9:16 starts. Same rules as the user's two Chartink scans.
  m1bull: {
    title: 'First Minute (Bullish)', universe: 'fo', tone: 'up', fixed: true,
    about: 'F&O stocks that opened above yesterday’s close, dipped below the open inside the first minute (9:15), and closed that minute above the open.',
    conds: [
      { k: 'gap', label: 'Gap %', title: 'First 1-minute open > yesterday’s close', val: r => m1Pct(r.m1?.o, r.m1?.prev), fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => gt(r.m1?.o, r.m1?.prev) },
      { k: 'dip', label: 'Dip %', title: 'First 1-minute low < its open', val: r => m1Pct(r.m1?.l, r.m1?.o), fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => lt(r.m1?.l, r.m1?.o) },
      { k: 'end', label: '1-min Close %', title: 'First 1-minute close > its open (shown as % from the open)', val: r => m1Pct(r.m1?.c, r.m1?.o), fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => gt(r.m1?.c, r.m1?.o) },
    ],
  },
  m1bear: {
    title: 'First Minute (Bearish)', universe: 'fo', tone: 'down', fixed: true,
    about: 'F&O stocks that opened below yesterday’s close, rose above the open inside the first minute (9:15), and closed that minute below the open.',
    conds: [
      { k: 'gap', label: 'Gap %', title: 'First 1-minute open < yesterday’s close', val: r => m1Pct(r.m1?.o, r.m1?.prev), fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => lt(r.m1?.o, r.m1?.prev) },
      { k: 'dip', label: 'Rise %', title: 'First 1-minute high > its open', val: r => m1Pct(r.m1?.h, r.m1?.o), fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => gt(r.m1?.h, r.m1?.o) },
      { k: 'end', label: '1-min Close %', title: 'First 1-minute close < its open (shown as % from the open)', val: r => m1Pct(r.m1?.c, r.m1?.o), fmt: v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—', pass: r => lt(r.m1?.c, r.m1?.o) },
    ],
  },
  btst: {
    title: 'BTST Stocks', universe: 'fo', tone: 'up',
    about: 'F&O stocks (futures segment) with volume above 3× the 5-day average, daily RSI above 65, open and close above yesterday’s, and close within 15% of the 250-day high.',
    conds: [
      { k: 'vol', label: 'Vol × 5D avg', title: 'Daily volume > 3 × SMA(daily volume, 5)', val: r => r.daily?.vol_sma5 ? r.daily.vol / r.daily.vol_sma5 : null, fmt: v => isNum(v) ? v.toFixed(2) + '×' : '—', pass: r => gt(r.daily?.vol, 3 * (r.daily?.vol_sma5 ?? NaN)) },
      { k: 'drsi', label: 'D RSI', title: 'Daily RSI(14) > 65', val: r => r.daily?.rsi, fmt: v => fmtNum(v, 1), pass: r => gt(r.daily?.rsi, 65) },
      { k: 'open', label: 'Prev Open', title: 'Daily open > yesterday’s open', val: r => r.daily?.prev_open, pass: r => gt(r.daily?.open, r.daily?.prev_open) },
      { k: 'close', label: 'Prev Close', title: 'Daily close > yesterday’s close', val: r => r.daily?.prev_close, pass: r => gt(r.daily?.close, r.daily?.prev_close) },
      { k: 'h250', label: '% of 250D High', title: 'Daily close ≥ 0.85 × highest high of the last 250 days', val: r => r.daily?.high250 ? r.daily.close / r.daily.high250 * 100 : null, fmt: v => isNum(v) ? v.toFixed(1) + '%' : '—', pass: r => isNum(r.daily?.close) && isNum(r.daily?.high250) && r.daily.close >= 0.85 * r.daily.high250 },
    ],
  },
}

function bullPattern(m) {
  if (!m || ![m.o, m.h, m.l, m.c].every(isNum)) return null
  const body = m.c - m.o
  if (body > 0 && m.o - m.l >= 2 * body && m.h - m.c <= body) return 'Hammer'
  if (isNum(m.po) && isNum(m.pc) && m.pc < m.po && m.o <= m.pc && m.c >= m.po) return 'Engulfing'
  return null
}
function bearPattern(m) {
  if (!m || ![m.o, m.h, m.l, m.c].every(isNum)) return null
  const body = m.o - m.c
  if (body > 0 && m.h - m.o >= 2 * body && m.c - m.l <= body) return 'Shooting star'
  if (isNum(m.po) && isNum(m.pc) && m.pc > m.po && m.o >= m.pc && m.c <= m.po) return 'Engulfing'
  return null
}
// Optional high-volume filter: [0] 3-min volume > SMA(volume, 20) of the 20 candles before × 1.5
const VW_VOL = { k: 'vol', label: 'Vol × 20 avg', title: '[0] 3-min volume > SMA(volume, 20) of the previous 20 candles × 1.5', val: r => r.m3?.vol_sma20 ? r.m3.vol / r.m3.vol_sma20 : null, fmt: v => isNum(v) ? v.toFixed(2) + '×' : '—', pass: r => isNum(r.m3?.vol) && isNum(r.m3?.vol_sma20) && r.m3.vol > r.m3.vol_sma20 * 1.5 }
SCANS.vwbullv = { ...SCANS.vwbull, conds: [...SCANS.vwbull.conds, VW_VOL] }
SCANS.vwbearv = { ...SCANS.vwbear, conds: [...SCANS.vwbear.conds, VW_VOL] }

export function scanRows(rows, id) {
  const sc = SCANS[id]
  return (rows || []).filter(r => sc.universe === 'all' || r.fo).map(r => {
    const res = sc.conds.map(c => c.pass(r))
    return { ...r, met: res.filter(Boolean).length, res, since: id.startsWith('vw') ? r.m3?.candle || null : id.startsWith('m5') ? r.m5?.candle || null : r.since?.[id] || null }  // 5-min screens: the candle checked
  })
}

function ConditionScan({ id, data, min, setMin, onPick, picked, pass }) {
  const sc = SCANS[id]
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState(sc.fixed ? { key: 'v_gap', dir: id === 'm1bear' ? 'asc' : 'desc' } : { key: 'met', dir: 'desc' })
  const rows = useMemo(() => scanRows(data?.rows, id).map(r => ({ ...r, ...Object.fromEntries(sc.conds.map(c => ['v_' + c.k, c.val(r)])), ...(sc.fixed && r.m1 ? { m1h: r.m1.h, m1l: r.m1.l, m1since: m1Pct(r.ltp, r.m1.c) } : {}) })), [data, id])
  const ready = !sc.fixed || rows.some(r => r.m1)
  const q = search.trim().toUpperCase()
  const base = rows.filter(r => !q || r.symbol.includes(q) || (r.company || '').toUpperCase().includes(q))
  const N = sc.conds.length
  const full = base.filter(r => r.met >= min)
  const shared = useTopPass(), topPass = pass || shared
  const shown = topPass(sortRows(full, sort.key, sort.dir))
  const sp = { sort, setSort }
  return <>
    <p className="muted small qualify-line"><b className={sc.tone}>{shown.length}</b> of {base.length} stocks meet {min === N ? `all ${N}` : `at least ${min} of ${N}`} conditions. {sc.about}</p>
    <div className="toolbar">
      <input className="search" placeholder="Search symbol" value={search} onChange={e => setSearch(e.target.value)} />
      {!sc.fixed && <label className="check-label">Min score <select value={min} onChange={e => setMin(Number(e.target.value))}>{Array.from({ length: N - 2 }, (_, i) => N - i).reverse().map(v => <option key={v} value={v}>{v} of {N}</option>)}</select></label>}
      <CopyTv symbols={shown.map(r => r.symbol)} />
    </div>
    <div className="tbl-wrap panel trend-wrap">
      <table className="tbl trend-tbl cond-tbl pickable">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="Sector" k="sector" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct_prev" {...sp} num />
          <VolTh sp={sp} />
          {!sc.fixed && <><SortTh label="Met" k="met" {...sp} num title={`Conditions met out of ${N}`} />
          <SortTh label="Time" k="since" {...sp} title="Time (IST) since when the stock has met every condition today (close of the first qualifying 15-min candle)" /></>}
          {sc.conds.map(c => <SortTh key={c.k} label={c.label} k={'v_' + c.k} {...sp} num title={c.title} />)}
          {sc.fixed && <><SortTh label="1-min High" k="m1h" {...sp} num title="High of the 9:15 one-minute candle" /><SortTh label="1-min Low" k="m1l" {...sp} num title="Low of the 9:15 one-minute candle" />
            <SortTh label="Since 9:16" k="m1since" {...sp} num title="LTP against the close of the 9:15 candle: what the price did after the signal" /></>}
        <Y52Th sp={sp} /></tr></thead>
        <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => onPick(r)} className={picked === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
          <td className="muted">{r.sector}</td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} />
          {!sc.fixed && <><td className={'num strong ' + (r.met === N ? sc.tone : '')}>{r.met}/{N}</td>
          <td className="num">{r.met === N ? (r.since ? hhmmTo12(r.since) : 'just now') : '—'}</td></>}
          {sc.conds.map((c, i) => <td key={c.k} className={'num ind ' + (r.res[i] ? 'pass' : 'fail')} title={c.title}>{(c.fmt || n2)(r['v_' + c.k], r)}</td>)}
          {sc.fixed && <><td className="num">{n2(r.m1h)}</td><td className="num">{n2(r.m1l)}</td><td className={'num ' + (r.m1since > 0 ? 'up' : r.m1since < 0 ? 'down' : '')}>{isNum(r.m1since) ? (r.m1since > 0 ? '+' : '') + r.m1since.toFixed(2) + '%' : '—'}</td></>}
        <Y52Td s={r} /></tr>)}</tbody>
      </table>
      {!shown.length && sc.fixed && <Empty>{ready ? 'No stock met all 3 conditions in the first minute.' : 'The 9:15 candle is not ready yet. The list fills in the first minutes after 9:16.'}</Empty>}
      {!shown.length && !sc.fixed && <Empty>No stock meets {min} of {N} conditions right now. Pick a lower Min score to see the closest ones.</Empty>}
    </div>
    <p className="muted small">{sc.fixed ? 'First 1-minute candle (9:15) from Yahoo Finance, yesterday’s close and LTP from NSE. A stock can differ from Chartink when the two data feeds disagree by a tick. The candle is final after 9:16, so the list stays the same for the rest of the day. ' : 'Each cell shows the level the condition compares against (hover for the exact rule); green = met, red = not met. Daily values use today’s live candle, so results change during the session. '}Condition screen, not a buy/sell recommendation.</p>
  </>
}

// Volume Spike: Daily Volume > Daily SMA(volume, 20) × 3 (the average includes today, as on Chartink),
// for the chosen list. Data from /api/volscan (NSE index lists for today + Yahoo daily history).
// Bullish = price up on the day with the volume, Bearish = price down, All = both.
const VOL_LISTS = [{ value: 'fo', label: 'F&O' }, { value: 'n50', label: 'Nifty 50' }, { value: 'n500', label: 'Nifty 500' },
  { value: 'mid', label: 'Midcap 150' }, { value: 'small', label: 'Smallcap 250' }]
const VOL_X = 3
const volDir = (r, dir) => dir === 'all' || (dir === 'bull' ? r.pct_prev > 0 : r.pct_prev < 0)
const volHits = (data, list, dir = 'all') => data ? data.rows.filter(r => r.lists.includes(list) && r.ratio > VOL_X && volDir(r, dir)) : null

function VolumeSpike({ vol, stocks, list, setList, onPick, picked }) {
  const [dir, setDir] = useSessionState('vol.dir', 'all')
  const [allRows, setAllRows] = useSessionState('vol.all', false)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState({ key: 'ratio', dir: 'desc' })
  const d = vol.data
  const sector = useMemo(() => Object.fromEntries((stocks || []).map(s => [s.symbol, s.sector])), [stocks])
  const q = search.trim().toUpperCase()
  const base = (d?.rows || []).filter(r => r.lists.includes(list) && volDir(r, dir) && (!q || r.symbol.includes(q) || (r.company || '').toUpperCase().includes(q)))
    .map(r => ({ ...r, sector: sector[r.symbol] || '—' }))
  const hits = base.filter(r => r.ratio > VOL_X)
  const topPass = useTopPass()
  const shown = topPass(sortRows(allRows ? base : hits, sort.key, sort.dir))  // Top 20 gainers / losers filter, as on the other scans
  const sp = { sort, setSort }
  const p = d?.progress
  const listName = VOL_LISTS.find(l => l.value === list)?.label
  const n = k => d ? topPass(volHits(d, list, k)).length : ''  // follow the Top 20 button, like the list
  return <>
    <div className="toolbar">
      <Seg value={dir} onChange={setDir} className="vol-dir" options={[{ value: 'all', label: <>All <span className="count">{n('all')}</span></> },
        { value: 'bull', label: <>Bullish <span className="count">{n('bull')}</span></>, tone: 'up' },
        { value: 'bear', label: <>Bearish <span className="count">{n('bear')}</span></>, tone: 'down' }]} />
      <CopyTv symbols={shown.map(r => r.symbol)} />
      <Seg options={VOL_LISTS} value={list} onChange={setList} />
      <input className="search" placeholder="Search symbol" value={search} onChange={e => setSearch(e.target.value)} />
      <label className="check-label"><input type="checkbox" checked={allRows} onChange={e => setAllRows(e.target.checked)} />Show all stocks (sorted by × average)</label>
    </div>
    <p className="muted small qualify-line"><b className={dir === 'bear' ? 'down' : 'up'}>{hits.length}</b> of {base.length} {listName} stocks{dir === 'bull' ? ' trading up' : dir === 'bear' ? ' trading down' : ''} with <b>Daily Volume &gt; Daily SMA(volume, 20) × {VOL_X}</b> (today's volume more than 3 times its 20-day average, today included){dir === 'all' ? '' : dir === 'bull' ? '; bullish = price up on the day' : '; bearish = price down on the day'}.</p>
    {!d ? <Empty>{vol.error || 'Loading volume data…'}</Empty> : <div className="tbl-wrap panel trend-wrap">
      <table className="tbl trend-tbl pickable">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="Sector" k="sector" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct_prev" {...sp} num />
          <VolTh sp={sp} />
          <SortTh label="Volume" k="vol" {...sp} num title="Today's traded volume (NSE)" />
          <SortTh label="SMA 20 Vol" k="sma20" {...sp} num title="Average daily volume of the last 20 sessions, today included" />
          <SortTh label="× Avg" k="ratio" {...sp} num title="Today's volume ÷ SMA(volume, 20); above 3 = signal" />
        <Y52Th sp={sp} /></tr></thead>
        <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => onPick(r)} className={picked === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
          <td className="muted">{r.sector}</td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} />
          <td className="num">{fmtVol(r.vol)}</td>
          <td className="num muted">{fmtVol(r.sma20)}</td>
          <td className={'num strong ind ' + (r.ratio > VOL_X ? 'pass' : 'fail')}>{isNum(r.ratio) ? r.ratio.toFixed(2) + '×' : '—'}</td>
        <Y52Td s={r} /></tr>)}</tbody>
      </table>
      {!shown.length && <Empty>{p && p.done < p.total ? `Loading 20-day volume history… ${p.done} of ${p.total} stocks` : `No ${listName} stock has more than ${VOL_X}× its average volume right now.`}</Empty>}
    </div>}
    <p className="muted small">Volume and price: NSE index lists (session {d?.session || '…'}{d?.quotes_at ? `, updated ${istTime(d.quotes_at)} IST` : ''}; every 2 minutes in market hours). Earlier daily volumes: Yahoo Finance, refreshed once a day{p && p.done < p.total ? ` (loading ${p.done}/${p.total})` : ''}. During the session today's volume is still growing, so early in the day only very heavy volume shows up. Condition screen, not a buy/sell signal.</p>
  </>
}

const ALL_TABS = [['watch', 'My Watchlist'], ['nse', 'NSE'], ['pbo', 'Premium Breakout'], ['setup', 'Trade Setup'], ['fno', 'F&O Stocks'], ['osell', 'Option Selling'], ['trend', 'Trending Stocks'], ['bank', 'Banking Stocks'], ['m1', 'First Minute (9:15)']]
// Banking Stocks: F&O banks only (NSE's bank indices, plus banks outside them, by name)
const isBank = r => r.fo && (r.sectors.some(s => / BANK$/.test(s)) || /\bbank\b/i.test(r.company || ''))
// Unused Screeners page (footer link): scans moved out of the Intraday Scanner
const UNUSED_TABS = [['common', 'Common Stocks'], ['candle', 'Candlestick'], ['chart', 'Live Chart'], ['vol', 'Volume Spike'], ['btst', 'BTST Stocks'], ['ema', 'EMA 9/21 + RSI'], ['bull', 'Bullish Intraday'], ['bear', 'Bearish Intraday'], ['m5', '5 Min Momentum'], ['vwap', 'VWAP Pullback'], ['vol5', 'Volume > 5 Days'], ['t15', '15 Min Trend'], ['ixsell', 'Index Option Selling'], ['iopt', 'Index Options']]
// Extra scanners: hidden unless "More scanners" is switched on (remembered in this browser)
const HIDDEN_TABS = []
const BASE_TABS = ALL_TABS.filter(([v]) => !HIDDEN_TABS.includes(v))
// Basic mode shows these scans; phones never show Option Selling
const BASIC_TABS = ALL_TABS.filter(([v]) => ['watch', 'nse', 'pbo', 'setup', 'trend', 'bank', 'm1'].includes(v))  // Option Selling: Advanced on computers only

// Live Chart: NSE stock candles (Yahoo) on 1m ... 1M with the indicator table; the stock list
// follows the sector filter.
// Prices without the ₹ sign (cleaner).
const inr = v => !isNum(v) ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const inrShort = v => !isNum(v) ? '—' : v >= 1000 ? Math.round(v).toLocaleString('en-IN') : inr(v)
// Common Stocks: F&O stocks that appear in every scan for one direction - Trending Stocks, Bullish /
// Bearish Intraday and the 15 / 30 / 60-minute ORB breakouts (breakdowns) - each list as its tab shows it.
const COMMON = [['trend', 'Trending'], ['intra', 'Intraday'], ['o15', '15 Min ORB'], ['o30', '30 Min ORB'], ['o60', '1 Hour ORB']]
function CommonStocks({ data, settings, orbLists, bias, onPick, picked }) {
  const [dir, setDir] = useState(bias === 'BEARISH' ? 'bear' : 'bull')
  const [allOnly, setAllOnly] = useSessionState('common.allOnly', true)
  const bull = dir === 'bull', sig = bull ? 'BREAKOUT' : 'BREAKDOWN'
  const rows = useMemo(() => {
    const need = trendNeed(settings.tfs), intra = bull ? 'bull' : 'bear'
    const sets = {
      trend: trendRows(data.rows, { ...settings, dir }).filter(r => (settings.universe === 'all' || r.fo) && r.score === need),
      intra: scanRows(data.rows, intra).filter(r => r.met === SCANS[intra].conds.length),
      o15: (orbLists[15] || []).filter(r => r.signal === sig), o30: (orbLists[30] || []).filter(r => r.signal === sig), o60: (orbLists[60] || []).filter(r => r.signal === sig),
    }
    const info = Object.fromEntries(data.rows.map(r => [r.symbol, r]))
    const hits = new Map()
    // time each list caught the stock: ORB = break candle, Trending / Intraday = start of today's qualifying run
    for (const [k] of COMMON) for (const r of sets[k]) { const h = hits.get(r.symbol) || { symbol: r.symbol, company: r.company, sector: r.sector, ltp: r.ltp, pct_prev: r.pct_prev, ...info[r.symbol], in: {} }; h.in[k] = r.break_time || r.since || true; hits.set(r.symbol, h) }
    return [...hits.values()].map(h => { const ts = Object.values(h.in).filter(t => typeof t === 'string'); return { ...h, n: Object.keys(h.in).length, at: ts.sort().pop() || null } })
      .sort((a, b) => b.n - a.n || (b.at || '').localeCompare(a.at || '') || a.symbol.localeCompare(b.symbol))
  }, [data, settings, orbLists, dir])
  const topPass = useTopPass()
  const N = COMMON.length, all = rows.filter(r => r.n === N), sp = useSort()
  const shown = sortRows(topPass(allOnly ? all : rows.filter(r => r.n >= 2)), sp.sort.key, sp.sort.dir, Object.fromEntries(COMMON.map(([k]) => ['in_' + k, r => r.in[k] ? (typeof r.in[k] === 'string' ? r.in[k] : '00:00') : null])))
  return <>
    <div className="toolbar">
      <Seg value={dir} onChange={setDir} options={[{ value: 'bull', label: 'Bullish', tone: 'up' }, { value: 'bear', label: 'Bearish', tone: 'down' }]} />
      <label className="check-label"><input type="checkbox" checked={allOnly} onChange={e => setAllOnly(e.target.checked)} />Only stocks in all {N} scans</label>
      <CopyTv symbols={shown.map(r => r.symbol)} />
    </div>
    <p className="muted small qualify-line"><b className={bull ? 'up' : 'down'}>{all.length}</b> stock{all.length === 1 ? '' : 's'} in all {N} {bull ? 'bullish' : 'bearish'} scans: Trending Stocks, {bull ? 'Bullish' : 'Bearish'} Intraday and the 15 Min, 30 Min and 1 Hour ORB {bull ? 'breakouts' : 'breakdowns'} (each with the filters set on its own tab).</p>
    <div className="tbl-wrap panel"><table className="tbl pickable">
      <thead><tr><SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" /><SortTh label="Sector" k="sector" {...sp} defaultDir="asc" /><SortTh label="LTP" k="ltp" {...sp} num /><SortTh label="Chg %" k="pct_prev" {...sp} num /><VolTh sp={sp} /><SortTh label="In" k="n" {...sp} num /><SortTh label="Captured" k="at" {...sp} num title="When the stock entered the last of its scans (IST): the latest of the times below" />{COMMON.map(([k, l]) => <SortTh key={k} label={l} k={'in_' + k} {...sp} num />)}<Y52Th sp={sp} /></tr></thead>
      <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => onPick(r)} className={picked === r.symbol ? 'active' : undefined}>
        <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
        <td className="muted">{r.sector}</td>
        <td className="num">{fmtNum(r.ltp)}</td>
        <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} />
        <td className={'num strong ' + (r.n === N ? (bull ? 'up' : 'down') : '')}>{r.n}/{N}</td>
        <td className="num strong">{r.at ? hhmmTo12(r.at) : '—'}</td>
        {COMMON.map(([k]) => <td key={k} className={'num ind ' + (r.in[k] ? 'pass' : 'fail')}>{r.in[k] ? '✓' + (typeof r.in[k] === 'string' ? ' ' + hhmmTo12(r.in[k]) : '') : '—'}</td>)}
      <Y52Td s={r} /></tr>)}</tbody>
    </table>
    {!shown.length && <Empty>{allOnly ? `No stock is in all ${N} ${bull ? 'bullish' : 'bearish'} scans right now. Untick “Only stocks in all ${N} scans” to see the closest ones.` : 'No stock is in two or more of these scans right now.'}</Empty>}</div>
    <p className="muted small">✓ = the stock is in that scan right now (green), with the time it entered (ORB: break candle; Trending / Intraday: start of today’s qualifying run, blank when the replay has no start); — = not in it. Captured = the latest of those times. Lists follow each tab’s own filters and the sector selection, so changing a filter there changes this list. Condition screen, not a buy/sell recommendation.</p>
  </>
}

function StockLive({ stocks, selected, bias, nifty }) {
  const [sym, setSym] = useSessionState('slive.sym', 'NIFTY')  // Nifty 50 index first and by default
  const opts = useMemo(() => {
    const list = stocks.filter(r => !selected.length || r.sectors.some(x => selected.includes(x)))
      .map(r => ({ symbol: r.symbol, name: r.company })).sort((a, b) => a.symbol.localeCompare(b.symbol))
    if (sym !== 'NIFTY' && !list.some(c => c.symbol === sym)) { const r = stocks.find(r => r.symbol === sym); list.unshift({ symbol: sym, name: r?.company || '' }) }
    return [{ symbol: 'NIFTY', name: 'Nifty 50 index' }, ...list]
  }, [stocks, selected, sym])
  const st = sym === 'NIFTY' ? nifty && { ...nifty, sector: 'Index', fo: true } : stocks.find(r => r.symbol === sym)
  const chg = st && st.prev_close ? (st.ltp - st.prev_close) / st.prev_close * 100 : null
  return <ChartView prefix="slive" label="Stock" opts={opts} sym={sym} onPick={setSym}
    candlesUrl={(s, tf, before) => `/api/chart/candles?symbol=${encodeURIComponent(s)}&tf=${tf}` + (before ? `&before=${before}` : '')}
    indUrl={s => '/api/chart/indicators?symbol=' + encodeURIComponent(s)}
    fmt={inr} fmtShort={inrShort} pollMs={15000} indSource="Yahoo Finance candles; 3m built from 1m, 2h / 3h / 4h from 1h inside each session"
    sourceLine={() => `Yahoo Finance ${sym === 'NIFTY' ? '^NSEI (index, no volume)' : sym + '.NS'} · refreshes every 15 sec`}
    head={st && <span className="muted small">{st.sector} · LTP {inr(st.ltp)} <span className={chg > 0 ? 'up' : chg < 0 ? 'down' : ''}>{isNum(chg) ? (chg > 0 ? '+' : '') + chg.toFixed(2) + '%' : ''}</span> vs prev close</span>}
    bias={bias} biasName="Market Bias" chainUrl={st?.fo ? s => '/api/index-options?symbol=' + encodeURIComponent(s) : null}
    optMarket={{ key: 'slopt', cur: '', locale: 'en-IN', biasName: 'Market Bias', vol: 'ATM IV', unit: 'share', underlying: sym, ivBands: {} }}
    optNote={sym === 'NIFTY' ? 'Nifty 50 option chain (NSE) is used for the strikes below.' : st?.fo ? `${sym} is in the F&O segment, so its NSE option chain is used for the strikes below (lot sizes differ per stock).` : `${sym} is not in the F&O segment, so it has no listed options.`}
    note="The stock list follows the sector filter. Yahoo keeps 1-min candles for about 30 days and 5 – 60-min candles for 60 days, so dragging back stops there on those timeframes." />
}

// Which scans suit the current market bias (same 5-vote bias as the ORB Scanner).
// Compact Market Bias pill for pages other than Market Overview (which shows the full detail).

export function BiasBanner({ bias, onPick }) {
  const label = bias?.label
  const tone = label === 'BULLISH' ? 'bull' : label === 'BEARISH' ? 'bear' : 'neutral'
  const fit = label === 'BULLISH' ? [['trend', 'Trending Stocks (Bullish)']]
    : label === 'BEARISH' ? [['trend', 'Trending Stocks (Bearish)']] : null
  return <div className={'bias-banner ' + tone}>
    <span className={'bias-pill ' + tone}>Market Bias: {label || 'N/A'}{isNum(bias?.score) ? ` (${bias.score > 0 ? '+' : ''}${bias.score})` : ''}</span>
    <span className="bias-text">{fit ? <>Intraday Scanner tabs aligned with the market: {fit.map(([id, l], i) => <React.Fragment key={id}>{i ? ' · ' : ''}<button className="link-btn" onClick={() => onPick(id)} title="Open in Intraday Scanner">{l}</button></React.Fragment>)}</>
      : label ? 'Mixed market: no clear direction, so neither the bullish nor the bearish scans have the market behind them.' : 'Bias appears once live market data loads.'}</span>
    {bias?.components && <span className="bias-comps muted small">{bias.components.map(c => <span key={c.key} className={c.points > 0 ? 'up' : c.points < 0 ? 'down' : ''} title={c.detail + ' · ' + c.basis}>{c.label} {c.points > 0 ? '+1' : c.points < 0 ? '−1' : '0'}</span>)}</span>}
  </div>
}

export default function Scans({ basic = false, unused = false, openOsell, trend: trendRaw, live, selected, setSelected, chartReq = 0, orbLists = {} }) {
  const [more, setMore] = usePersistentState('scans.more', false)  // show BTST, Index Options, Volume Spike, EMA 9/21 + RSI, Candlestick
  const phone = window.matchMedia('(max-width: 700px)').matches
  const TABS = unused ? UNUSED_TABS : (basic ? BASIC_TABS : more ? ALL_TABS : BASE_TABS).filter(([v]) => !phone || v !== 'osell')
  const [tabRaw, setTab] = useSessionState(unused ? 'unused.tab' : 'scans.tab', unused ? 'common' : 'setup')  // Trade Setup is the first tab
  const tab = TABS.some(([v]) => v === tabRaw) ? tabRaw : unused ? 'common' : basic ? 'watch' : 'setup'  // a hidden tab opens the default one
  useEffect(() => { if (chartReq && unused) setTab('chart') }, [chartReq])  // chart icon clicked on a stock
  const base = useTrendSettings()
  // Bullish/Bearish follows the Market Bias until the user picks one by hand
  // (kept for the visit; "Clear filters" hands control back to the bias).
  const [dirManual, setDirManual] = useSessionState('trend.dirManual', false)
  const settings = useMemo(() => ({ ...base, setDir: v => { setDirManual(true); base.setDir(v) } }), [base])
  const biasLabel = live?.bias?.label
  useEffect(() => {
    if (dirManual) return
    if (biasLabel === 'BEARISH' && base.dir !== 'bear') base.setDir('bear')
    if (biasLabel === 'BULLISH' && base.dir !== 'bull') base.setDir('bull')
  }, [biasLabel, dirManual])
  const [resetKey, setResetKey] = useState(0)
  const topCtx = useContext(TopMoversCtx)
  const [nseRaw, setNseTab] = useSessionState('nse.tab', 'mom')
  const nseTab = nseSub(nseRaw)
  // Volume Gainers and IPO in Gain keep their own Top 10 / 20 switch (off at first), so the shared one is hidden there
  const sharedTop = tab !== 'watch' && tab !== 'bank' && tab !== 'm1' && tab !== 'pbo' && !(tab === 'nse' && ['volg', 'ipo', 'oic'].includes(nseTab)) && !['iopt', 'ixsell', 'chart'].includes(tab)
  const momTab = !['pbo', 'iopt', 'ixsell', 'chart'].includes(tab) && !(tab === 'nse' && nseTab === 'ipo')  // tabs with a stock list the momentum category filters
  const [condMin, setCondMin] = useSessionState('scan.min', {})  // Bullish / Bearish Intraday, BTST: minimum conditions met (all by default)
  // Until picked by hand: the strictest score (all conditions) that has stocks, stepping down to 3 at most
  const autoMin = id => {
    const N = SCANS[id].conds.length, met = data ? topPass(scanRows(data.rows, id)).map(r => r.met) : []
    for (let v = N; v >= 3; v--) if (met.some(m => m >= v)) return v
    return N
  }
  const minFor = id => condMin[id] ?? autoMin(id)
  // Trending Stocks: Min score per timeframe choice, the strictest with stocks until picked by hand
  const [trendMinRaw, setTrendMin] = useSessionState('trend.min', {})
  const trendMin = (side = settings.dir, d = data, pass = topPass, key = settings.tfs) => {
    const need = trendNeed(settings.tfs)
    if (trendMinRaw[key] != null) return trendMinRaw[key]
    const sc = d ? pass(trendRows(d.rows, { ...settings, dir: side }).filter(r => settings.universe === 'all' || r.fo)).map(r => r.score) : []
    return trendMins(need).find(v => sc.some(x => x >= v)) ?? need
  }
  // VWAP Pullback: side follows Market Bias until picked; the high-volume filter is optional (on at first)
  const [vwManual, setVwSide] = useSessionState('vw.sideManual', null)
  const vwSide = vwManual || (biasLabel === 'BEARISH' ? 'bear' : 'bull')
  const [vwVol, setVwVol] = useSessionState('vw.vol', true)
  const vwId = 'vw' + vwSide + (vwVol ? 'v' : '')
  // 5 Min Momentum: Bullish / Bearish follows Market Bias until picked by hand
  const [m5Manual, setM5Side] = useSessionState('m5.sideManual', null)
  const m5Side = m5Manual || (biasLabel === 'BEARISH' ? 'bear' : 'bull')
  // First Minute (9:15): side follows Market Bias until picked; own Top switch, off at first so the list equals the Chartink scan
  const [m1Manual, setM1Side] = useSessionState('m1.sideManual', null)
  const m1Side = m1Manual || (biasLabel === 'BEARISH' ? 'bear' : 'bull')
  const [m1Top, setM1Top] = useSessionState('m1.top', 0)
  const [volgTop, setVolgTop] = useSessionState('volg.top', 0)  // Volume Gainers: own switch, off at first
  const [oicTop, setOicTop] = useSessionState('oic.top', 0)  // Change in OI: own switch, off at first
  const [bankTop, setBankTop] = useSessionState('bank.top', 0)  // Banking Stocks: own switch, off at first (few banks are in the Top 10)
  const [watchTop, setWatchTop] = useSessionState('watch.top', 0)  // My Watchlist: own switch, off at first (it is your own list)
  const [pick, setPick] = useState(null)  // stock whose details drawer is open (row click, as on the ORB Scanner)
  const pp = { onPick: r => setPick(r), picked: pick?.symbol }
  // Clear filters: sectors, Trending settings, search, sort and the "all conditions only" boxes.
  const clearAll = () => {
    setSelected([])
    setDirManual(false); base.setDir(biasLabel === 'BEARISH' ? 'bear' : 'bull'); settings.setTfs('15'); settings.setRsiMin(60); settings.setAdxMin(25); settings.setUniverse('fo')
    setSessionValue('mom.sideManual', null); setSessionValue('oic.nselist', null); setSessionValue('vol5.dirManual', null); setSessionValue('watch.sideManual', null); setSessionValue('os.kindManual', null); setSessionValue('os.sector', ''); setM5Side(null); setM1Side(null); setM1Top(0); setVwSide(null); setVwVol(true); setOicTop(0); setVolgTop(0); setSessionValue('volg.dnRange', ['', '']); setSessionValue('volg.huge', 'all'); setSessionValue('volg.fo', false); setBankTop(0); setSessionValue('gl.sideManual', null)
    topCtx.setMomCat?.(''); topCtx.setTopN?.(10); topCtx.setTopOn(true)  // back to Top 10 gainers + losers
    setCondMin({}); setTrendMin({}); setSessionValue('trend.allOnly', true)
    setResetKey(k => k + 1)  // remount the tables so search / sort / checkboxes start fresh
  }
  // Sector selection is shared with the Sector Heatmap and the ORB Scanner.
  const trend = useMemo(() => !trendRaw.data || !selected.length ? trendRaw
    : { ...trendRaw, data: { ...trendRaw.data, rows: trendRaw.data.rows.filter(r => r.sectors.some(s => selected.includes(s))) } }, [trendRaw, selected])
  const data = trend.data
  const { dir, tfs, rsiMin, adxMin, universe } = settings
  // Tab counts = what each list shows by default, after the sector and Top 20 filters (same as the tables)
  const topPass = useTopPass()
  const { map: topMap, topN, only: topOnly } = useContext(TopMoversCtx)
  const bankTrend = useMemo(() => ({ ...trend, data: data && { ...data, rows: data.rows.filter(isBank) } }), [trend])
  const bankPass = topRows(topMap, bankTop), m1Pass = topRows(topMap, m1Top)
  const counts = useMemo(() => {
    const need = trendNeed(tfs)
    const tm = trendMin()  // once, not per row
    const c = { trend: data ? topPass(trendRows(data.rows, settings).filter(r => (universe === 'all' || r.fo) && r.score >= tm)).length : null, tmin: tm, tminOther: trendMin(dir === 'bull' ? 'bear' : 'bull') }
    const bd = bankTrend.data
    c.bmin = trendMin(dir, bd, bankPass, 'bank' + tfs); c.bminOther = trendMin(dir === 'bull' ? 'bear' : 'bull', bd, bankPass, 'bank' + tfs)
    c.bank = bd ? bankPass(trendRows(bd.rows, settings).filter(r => r.score >= c.bmin)).length : null
    for (const s of ['bull', 'bear']) c['m1' + s] = data ? m1Pass(scanRows(data.rows, 'm1' + s).filter(r => r.met === 3)).length : null
    c.m1 = c['m1' + m1Side]
    if (unused) for (const id of ['bull', 'bear', 'btst', 'm5bull', 'm5bear', vwId]) { const m = minFor(id); c[id] = data ? topPass(scanRows(data.rows, id).filter(r => r.met >= m)).length : null; c['min_' + id] = m }
    c.m5 = c[m5Side === 'bear' ? 'm5bear' : 'm5bull']
    c.vwap = c[vwId]
    return c
  }, [data, dir, tfs, rsiMin, adxMin, universe, topMap, topN, topOnly, topCtx.momCat, condMin, trendMinRaw, m5Side, vwId, unused, bankTrend, bankTop, m1Side, m1Top])
  const [volList, setVolList] = useSessionState('vol.list', 'fo')
  const vol = usePoll(() => api('/api/volscan'), tab === 'vol' ? 60000 : 300000, [tab === 'vol'])
  const cp = usePoll(() => api('/api/candle-patterns'), tab === 'candle' ? 60000 : 300000, [tab === 'candle'])
  const cpRows = useMemo(() => (cp.data?.rows || []).filter(r => !selected.length || r.sectors.some(x => selected.includes(x))), [cp.data, selected])
  const [emaTf] = useSessionState('ema.tf', 'tf15')
  const emaN = data ? topPass(emaRows(data.rows, emaTf).filter(r => r.side)).length : null
  const tabCounts = { ...counts, ema: emaN, vol: vol.data ? topPass(volHits(vol.data, volList)).length : null, candle: cp.data ? topPass(cpRows).length : null }
  const cyc = data?.cycle
  return <div className="trend-page">
    <div className="page-title"><h1>{unused ? 'Unused Screeners' : 'Intraday Scanner'}</h1>
      <span className="muted small">Indicator and condition scans · candles from Yahoo Finance (15-min, 1-hour, daily), today’s daily candle from NSE
        {cyc?.finished ? ` · last full pass ${istTime(cyc.finished)}` : ''}{cyc?.state === 'running' && cyc.finished ? ` · refreshing ${cyc.done}/${cyc.total}` : ''}{cyc?.state === 'running' && !cyc.finished && <b> · Still loading: {cyc.done} of {cyc.total} stocks so far, so the lists are short for now</b>}</span></div>
    <div className="toolbar"><SectorMulti sectors={live?.sectors || []} selected={selected} setSelected={setSelected} />
      {selected.length > 0 && <button className="btn sm clear-sectors" onClick={() => setSelected([])} title="Clear the sector filter (also clears the heatmap and ORB selection)">✕ Clear sectors ({selected.length})</button>}
      <button className="btn sm" onClick={clearAll} title="Reset every Intraday Scanner filter to its default (Bullish · 15 Min only · RSI 60 · ADX 25 · F&O · all sectors)">Clear filters</button>
      {sharedTop && <TopFilter />}{tab === 'nse' && nseTab === 'volg' && <TopFilter value={volgTop} setValue={setVolgTop} />}{tab === 'nse' && nseTab === 'oic' && <TopFilter value={oicTop} setValue={setOicTop} />}{tab === 'bank' && <TopFilter value={bankTop} setValue={setBankTop} />}{tab === 'm1' && <TopFilter value={m1Top} setValue={setM1Top} />}{tab === 'watch' && <TopFilter value={watchTop} setValue={setWatchTop} />}{momTab && <MomFilter />}</div>
    <div className={'orb-switch learn-cats scan-tabs' + (unused ? ' many' : '')} role="tablist" aria-label="Scan">
      {TABS.map(([v, label]) => <button key={v} role="tab" aria-selected={tab === v} className={tab === v ? 'on' : ''} onClick={() => setTab(v)}>
        {label}{tabCounts[v] != null && <span className="count">{tabCounts[v]}</span>}</button>)}
      {!basic && !unused && HIDDEN_TABS.length > 0 && <button className={'scan-more' + (more ? ' on' : '')} onClick={() => setMore(m => !m)} aria-pressed={more}
        title={more ? 'Hide Index Options' : 'Show Index Options'}>
        {more ? '− Fewer scanners' : `+ More scanners (${HIDDEN_TABS.length})`}</button>}
    </div>
    {tab === 'iopt' ? <OptionsBoard market={INDIA} bias={live?.bias} />
      : tab === 'fno' ? <FnoStocks key={'f' + resetKey} stocks={live?.stocks || []} selected={selected} bias={live?.bias} trendRows={data?.rows} />
      : tab === 't15' ? (!data ? <Empty>{trend.error || 'Loading scan data…'}</Empty> : <Trend15 key={'t15' + resetKey} data={data} live={live} {...pp} />)
      : tab === 'vol5' ? (!data ? <Empty>{trend.error || 'Loading scan data…'}</Empty> : <VolumeUp5 key={'v5' + resetKey} data={data} live={live} {...pp} />)
      : tab === 'm5' ? (!data ? <Empty>{trend.error || 'Loading scan data…'}</Empty> : <>
          <div className="toolbar"><Seg value={m5Side} onChange={setM5Side} options={[{ value: 'bull', label: 'Bullish', tone: 'up' }, { value: 'bear', label: 'Bearish', tone: 'down' }]} /></div>
          <ConditionScan key={'m5' + m5Side + resetKey} id={'m5' + m5Side} data={data} min={counts['min_m5' + m5Side] ?? minFor('m5' + m5Side)} setMin={v => setCondMin(m => ({ ...m, ['m5' + m5Side]: v }))} {...pp} /></>)
      : tab === 'm1' ? (!data ? <Empty>{trend.error || 'Loading scan data…'}</Empty> : <>
          <div className="toolbar"><Seg value={m1Side} onChange={setM1Side} options={[{ value: 'bull', label: <>Bullish <span className="count">{counts.m1bull}</span></>, tone: 'up' }, { value: 'bear', label: <>Bearish <span className="count">{counts.m1bear}</span></>, tone: 'down' }]} /></div>
          <ConditionScan key={'m1' + m1Side + resetKey} id={'m1' + m1Side} data={data} min={3} pass={m1Pass} {...pp} /></>)
      : tab === 'vwap' ? (!data ? <Empty>{trend.error || 'Loading scan data…'}</Empty> : <>
          <div className="toolbar"><Seg value={vwSide} onChange={setVwSide} options={[{ value: 'bull', label: 'Bullish (buy side)', tone: 'up' }, { value: 'bear', label: 'Bearish (sell side)', tone: 'down' }]} />
            <label className="check-label" title="Adds: latest 3-min volume above 1.5 × the average of the 20 candles before it"><input type="checkbox" checked={vwVol} onChange={e => setVwVol(e.target.checked)} />High-volume filter</label></div>
          <ConditionScan key={vwId + resetKey} id={vwId} data={data} min={counts['min_' + vwId] ?? minFor(vwId)} setMin={v => setCondMin(m => ({ ...m, [vwId]: v }))} {...pp} /></>)
      : tab === 'pbo' ? <PremiumBreakout />
      : tab === 'watch' ? <MyWatchlist topN={watchTop} live={live} {...pp} />
      : tab === 'nse' ? <NseTab key={'nse' + resetKey} live={live} selected={selected} bias={biasLabel} sub={nseTab} setSub={setNseTab} volgTop={volgTop} oicTop={oicTop} {...pp} />
      : tab === 'ixsell' ? <OptionOutlook live={live} onOpen={() => unused ? openOsell?.() : setTab('osell')} cardsOutside />
      : tab === 'osell' ? (!data ? <Empty>{trend.error || 'Loading scan data…'}</Empty> : <OptionSelling key={'os' + resetKey} data={data} live={live} />)
      : tab === 'setup' ? (!data ? <Empty>{trend.error || 'Loading scan data…'}</Empty> : <TradeSetup key={'ts' + resetKey} data={data} live={live} {...pp} />)
      : tab === 'vol' ? <VolumeSpike key={'v' + resetKey} vol={vol} stocks={live?.stocks} list={volList} setList={setVolList} {...pp} />
      : tab === 'ema' ? (!data ? <Empty>{trend.error || 'Loading scan data…'}</Empty> : <EmaRsi key={'e' + resetKey} data={data} {...pp} />)
      : tab === 'candle' ? <CandleScan key={'cs' + resetKey} res={cp} rows={cpRows} {...pp} />
      : tab === 'chart' ? <StockLive key={'sl' + chartReq} stocks={live?.stocks || []} selected={selected} bias={live?.bias?.label} nifty={live?.indices?.nifty50} />
      : !data ? <Empty>{trend.error || 'Loading scan data…'}</Empty>
      : !data.rows.length ? <Empty>Calculating for the first time — this takes about 2–3 minutes…</Empty>
        : tab === 'trend' ? <Trend key={'t' + resetKey} trend={trend} settings={settings} min={counts.tmin} minOther={counts.tminOther} setMin={v => setTrendMin(m => ({ ...m, [tfs]: v }))} {...pp} />
        : tab === 'bank' ? <>
          <h3 className="bank-trend-h">Banks meeting the Trending Stocks conditions</h3>
          <Trend key={'b' + resetKey} trend={bankTrend} settings={settings} noun="bank" fixedList pass={bankPass} min={counts.bmin} minOther={counts.bminOther} setMin={v => setTrendMin(m => ({ ...m, ['bank' + tfs]: v }))} {...pp} />
          <h3 className="bank-trend-h">All F&amp;O banks</h3>
          <FoMovers key={'bm' + resetKey} all="bank" prefix="bankmovers" stocks={bankPass((live?.stocks || []).filter(isBank))} selected={selected || []} labels={{}}
            onOpen={sym => setPick(live.stocks.find(s => s.symbol === sym))} openSym={pick?.symbol} /></>
        : tab === 'common' ? <CommonStocks key={'c' + resetKey} data={data} settings={settings} orbLists={orbLists} bias={live?.bias?.label} {...pp} />
        : <ConditionScan key={tab + resetKey} id={tab} data={data} min={counts['min_' + tab] ?? minFor(tab)} setMin={v => setCondMin(m => ({ ...m, [tab]: v }))} {...pp} />}
    {pick && <StockDrawer stock={live?.stocks?.find(s => s.symbol === pick.symbol) || pick} onClose={() => setPick(null)} />}
  </div>
}

// Candlestick tab: daily candle patterns on the F&O stocks (today's candle from the live NSE feed).
const CANDLE_SIDES = [{ value: 'all', label: 'All' }, { value: 'bull', label: 'Bullish', tone: 'up' }, { value: 'bear', label: 'Bearish', tone: 'down' }, { value: 'neutral', label: 'Indecision' }]
const PATTERN_HELP = [
  ['Marubozu', 'a full body with almost no shadows: one side was in control all day'],
  ['Doji', 'open ≈ close: indecision (dragonfly = long lower shadow, gravestone = long upper shadow)'],
  ['Hammer / Hanging Man', 'small body at the top, long lower shadow: after a fall = hammer, after a rise = hanging man'],
  ['Shooting Star / Inverted Hammer', 'small body at the bottom, long upper shadow: after a rise = shooting star, after a fall = inverted hammer'],
  ['Engulfing', "today's body covers all of yesterday's opposite-colour body"],
  ['Harami', "a small candle inside yesterday's big body: the move is slowing"],
  ['Morning / Evening Star', 'big candle, small candle, then a strong candle the other way: a three-day turn'],
]
function CandleScan({ res, rows, onPick, picked }) {
  const [side, setSide] = useSessionState('candle.side', 'all')
  const [pat, setPat] = useSessionState('candle.pat', '')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState({ key: 'symbol', dir: 'asc' })
  const d = res.data
  const topPass = useTopPass()
  const q = search.trim().toUpperCase()
  const names = useMemo(() => [...new Set(rows.flatMap(r => r.patterns.map(p => p.name)))].sort(), [rows])
  const base = rows.filter(r => (!q || r.symbol.includes(q) || (r.company || '').toUpperCase().includes(q))
    && r.patterns.some(p => (side === 'all' || p.side === side) && (!pat || p.name === pat)))
  const shown = topPass(sortRows(base, sort.key, sort.dir))
  const n = k => topPass(rows.filter(r => r.patterns.some(p => k === 'all' || p.side === k))).length
  const sp = { sort, setSort }
  return <>
    <div className="toolbar">
      <Seg value={side} onChange={setSide} options={CANDLE_SIDES.map(o => ({ ...o, label: <>{o.label} <span className="count">{d ? n(o.value) : ''}</span></> }))} />
      <CopyTv symbols={shown.map(r => r.symbol)} />
      <select className="search" value={pat} onChange={e => setPat(e.target.value)} aria-label="Pattern">
        <option value="">Every pattern</option>{names.map(x => <option key={x} value={x}>{x}</option>)}</select>
      <input className="search" placeholder="Search symbol" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    <p className="muted small qualify-line"><b>{shown.length}</b> of {d?.universe ?? '…'} F&amp;O stocks show a candlestick pattern on the {d?.session_date ? new Date(d.session_date + 'T12:00:00+05:30').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : 'latest'} daily candle{d?.loading ? ` (loading history for ${d.loading} more)` : ''}. Trend = close vs 5 sessions earlier.</p>
    {!d ? <Empty>{res.error || 'Loading candlestick patterns…'}</Empty> : <div className="tbl-wrap panel trend-wrap">
      <table className="tbl trend-tbl pickable">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="Sector" k="sector" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct" {...sp} num />
          <VolTh sp={sp} />
          <SortTh label="Pattern · read" k="read" {...sp} defaultDir="asc" />
          <SortTh label="Trend" k="trend" {...sp} defaultDir="asc" title="Close vs the close 5 sessions earlier: up / down (±2%) or flat" />
          <SortTh label="Confirms at" k="confirm" {...sp} num title="Bullish: a close above the pattern's high. Bearish: a close below its low. Patterns often fail the next day, so many traders wait for this." />
          <SortTh label="Fails at" k="fail" {...sp} num title="Bullish: a close below the pattern's low. Bearish: a close above its high. Beyond this level the pattern no longer holds." />
          <SortTh label="To fail" k="risk_pct" {...sp} num title="How far the fail level is from the close, in %: the move against you before the pattern is proven wrong" />
        <Y52Th sp={sp} /></tr></thead>
        <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => onPick(r)} className={picked === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
          <td className="muted">{r.sector}</td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct > 0 ? 'up' : r.pct < 0 ? 'down' : '')}>{isNum(r.pct) ? (r.pct > 0 ? '+' : '') + r.pct.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} />
          <td className="cp-cell">{r.patterns.map(p => <span key={p.name} className={'cp-pill ' + p.side} title={p.note}>{p.name}</span>)}
            <div className="cp-read" title={`Pattern candle(s): high ${fmtNum(r.pat_hi)}, low ${fmtNum(r.pat_lo)} · today O ${fmtNum(r.o)} H ${fmtNum(r.h)} L ${fmtNum(r.l)} C ${fmtNum(r.c)} · ${r.stretch > 0 ? '+' : ''}${r.stretch}% vs 20-day average`}>{r.read}</div></td>
          <td className={'muted ' + (r.trend === 'up' ? 'up' : r.trend === 'down' ? 'down' : '')}>{r.trend === 'up' ? '↑ up' : r.trend === 'down' ? '↓ down' : '→ flat'}</td>
          <td className={'num ' + (r.bias === 'bull' ? 'up' : r.bias === 'bear' ? 'down' : 'muted')}>{isNum(r.confirm) ? fmtNum(r.confirm) : '—'}</td>
          <td className="num muted">{isNum(r.fail) ? fmtNum(r.fail) : '—'}</td>
          <td className={'num ' + (r.risk_pct >= 5 ? 'amber' : 'muted')}>{isNum(r.risk_pct) ? r.risk_pct.toFixed(1) + '%' : '—'}</td>
        <Y52Td s={r} /></tr>)}</tbody>
      </table>
      {!shown.length && <Empty>{d.loading ? `Loading daily history… ${d.universe - d.loading} of ${d.universe} stocks` : 'No stock matches these filters.'}</Empty>}
    </div>}
    <details className="panel cp-help"><summary><b>What the patterns mean</b></summary><ul>
      {PATTERN_HELP.map(([k, v]) => <li key={k}><b>{k}</b>: {v}.</li>)}</ul>
      <p><b>Reading the levels:</b> <b>Confirms at</b> is where the pattern would be proven (a close above the pattern's high for a bullish one, below its low for a bearish one). <b>Fails at</b> is where it stops being valid. <b>To fail</b> is that distance in %: a wide one means a bigger move against the idea before it is proven wrong. <b>Stretched</b> means the price is already far from its 20-day average, where moves often pause.</p>
      <p className="muted small">Hover a pattern for a one-line explanation. A pattern is a chart shape, not a buy / sell signal: check volume, the trend and the levels before acting, and wait for the next candle to confirm.</p></details>
    <p className="muted small">Daily history: Yahoo Finance (last 3 months, refreshed twice a day). Today's candle: NSE live open / high / low / last price, so during the session a pattern can still change until the close.</p>
  </>
}

// EMA 9/21 + RSI tab: trend direction from the 9 / 21 EMA, strength from RSI(14).
// Bullish = 9 EMA above 21 EMA and RSI above 60; bearish = 9 EMA below 21 EMA and RSI below 40.
const EMA_TFS = [{ value: 'tf15', label: '15 Min' }, { value: 'tf60', label: '1 Hour' }, { value: 'daily', label: 'Daily' }]
export function emaRows(rows, tf) {
  return (rows || []).filter(r => r.fo).map(r => {
    const x = r[tf] || {}
    const { ema9: e9, ema21: e21, ema9_p: p9, ema21_p: p21, rsi } = x
    const up = gt(e9, e21), dn = lt(e9, e21)
    const side = up && gt(rsi, 60) ? 'bull' : dn && lt(rsi, 40) ? 'bear' : null
    const cross = isNum(p9) && isNum(p21) ? (up && p9 <= p21 ? 'up' : dn && p9 >= p21 ? 'down' : null) : null
    const gap = isNum(e9) && isNum(e21) && e21 ? (e9 - e21) / e21 * 100 : null
    return { ...r, e9, e21, rsi, side, cross, gap, close: x.close ?? r.ltp }
  })
}
function EmaRsi({ data, onPick, picked }) {
  const [tf, setTf] = useSessionState('ema.tf', 'tf15')
  const [side, setSide] = useSessionState('ema.side', 'bull')
  const [fresh, setFresh] = useSessionState('ema.fresh', false)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState({ key: 'rsi', dir: 'desc' })
  const topPass = useTopPass()
  const q = search.trim().toUpperCase()
  const all = useMemo(() => emaRows(data.rows, tf), [data, tf])
  const pick = all.filter(r => r.side === side && (!fresh || r.cross) && (!q || r.symbol.includes(q) || (r.company || '').toUpperCase().includes(q)))
  const shown = topPass(sortRows(pick, sort.key, side === 'bear' && sort.key === 'rsi' ? (sort.dir === 'desc' ? 'asc' : 'desc') : sort.dir))
  const n = k => topPass(all.filter(r => r.side === k && (!fresh || r.cross))).length
  const sp = { sort, setSort }
  const tfName = EMA_TFS.find(t => t.value === tf)?.label
  return <>
    <div className="toolbar">
      <Seg value={side} onChange={setSide} options={[{ value: 'bull', label: <>Bullish <span className="count">{n('bull')}</span></>, tone: 'up' },
        { value: 'bear', label: <>Bearish <span className="count">{n('bear')}</span></>, tone: 'down' }]} />
      <Seg value={tf} onChange={setTf} options={EMA_TFS} />
      <CopyTv symbols={shown.map(r => r.symbol)} />
      <label className="check-label" title="Only stocks whose 9 EMA crossed the 21 EMA on the latest candle"><input type="checkbox" checked={fresh} onChange={e => setFresh(e.target.checked)} />Fresh crossover only</label>
      <input className="search" placeholder="Search symbol" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    <p className="muted small qualify-line"><b className={side === 'bear' ? 'down' : 'up'}>{shown.length}</b> F&amp;O stocks on the <b>{tfName}</b> chart with {side === 'bull'
      ? <><b>9 EMA above the 21 EMA</b> and <b>RSI(14) above 60</b> (uptrend with strength)</>
      : <><b>9 EMA below the 21 EMA</b> and <b>RSI(14) below 40</b> (downtrend with weakness)</>}{fresh ? ', crossed on the latest candle' : ''}. The latest candle is still forming during market hours.</p>
    <div className="tbl-wrap panel trend-wrap">
      <table className="tbl trend-tbl pickable">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="Sector" k="sector" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct_prev" {...sp} num />
          <VolTh sp={sp} />
          <SortTh label="EMA 9" k="e9" {...sp} num />
          <SortTh label="EMA 21" k="e21" {...sp} num />
          <SortTh label="Gap %" k="gap" {...sp} num title="(EMA 9 − EMA 21) ÷ EMA 21: how far apart the two averages are" />
          <SortTh label="RSI 14" k="rsi" {...sp} num />
          <SortTh label="Crossover" k="cross" {...sp} defaultDir="asc" title="Did the 9 EMA cross the 21 EMA on the latest candle?" />
        <Y52Th sp={sp} /></tr></thead>
        <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => onPick(r)} className={picked === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
          <td className="muted">{r.sector}</td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} />
          <td className="num">{n2(r.e9)}</td>
          <td className="num muted">{n2(r.e21)}</td>
          <td className={'num ' + (r.gap > 0 ? 'up' : r.gap < 0 ? 'down' : '')}>{isNum(r.gap) ? (r.gap > 0 ? '+' : '') + r.gap.toFixed(2) + '%' : '—'}</td>
          <td className={'num strong ' + (side === 'bull' ? 'up' : 'down')}>{fmtNum(r.rsi, 1)}</td>
          <td>{r.cross ? <span className={'cp-pill ' + (r.cross === 'up' ? 'bull' : 'bear')}>{r.cross === 'up' ? 'Crossed up now' : 'Crossed down now'}</span> : <span className="muted small">earlier</span>}</td>
        <Y52Td s={r} /></tr>)}</tbody>
      </table>
      {!shown.length && <Empty>No F&amp;O stock meets these conditions on the {tfName} chart right now.</Empty>}
    </div>
    <p className="muted small">EMA 9 / 21 and RSI(14, Wilder) on Yahoo Finance candles (15-minute and 1-hour on NSE's 09:15 clock, daily with today's NSE candle). Condition screen: it shows where the averages and momentum line up, not when to buy or sell. A fresh crossover is the earliest and least proven; RSI far above 70 or below 30 means the move is already stretched.</p>
  </>
}

// F&O Stocks tab: every stock with futures & options on NSE (lot size, contract value), and the option
// chain analysis for the one you pick (PCR, max pain, OI walls, IV, expected move, OI change by strike).
function stockMarket(sym, lot) {
  return { ...INDIA, key: 'sopt.' + sym, symbols: [[sym, sym]], spotNote: 'NSE stock', ivBands: {},
    oiNote: 'Open interest in contracts for strikes within ±20% of the stock price.', expiryNote: 'NSE stock options are monthly contracts; each expires at 3:30 PM IST on the date shown.',
    lot: lot || null, pnl: lot ? { [sym]: lot } : null }
}
export const fnoSide = (s, t) => {
  if (!t || !isNum(s.pct_prev)) return null
  if (s.pct_prev > 0 && gt(t.close, t.vwap) && gt(t.ema9, t.ema21)) return 'bull'
  if (s.pct_prev < 0 && lt(t.close, t.vwap) && lt(t.ema9, t.ema21)) return 'bear'
  return null
}
// Market Bias -> side: Bullish / Bearish, and a Neutral reading that still leans (score +2 / -2) counts too.
const sideFromBias = b => b?.label === 'BULLISH' || (isNum(b?.score) && b.score >= 2) ? 'bull'
  : b?.label === 'BEARISH' || (isNum(b?.score) && b.score <= -2) ? 'bear' : 'all'
const biasNote = b => !b?.label ? '…' : b.label === 'NEUTRAL' && isNum(b.score) && Math.abs(b.score) >= 2
  ? `neutral, leaning ${b.score > 0 ? 'bullish' : 'bearish'} ${b.score > 0 ? '+' : ''}${b.score}` : b.label.toLowerCase()
function FnoStocks({ stocks, selected, bias, trendRows }) {
  const lots = usePoll(() => api('/api/fo-lots'), 3600000, [])
  const [manual, setManual] = useSessionState('fno.sideManual', null)  // follows Market Bias until the user picks a side
  const side = manual || sideFromBias(bias)
  const T = useMemo(() => Object.fromEntries((trendRows || []).map(r => [r.symbol, r.tf15])), [trendRows])
  const [sym, setSym] = useSessionState('fno.sym', '')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState({ key: 'turn', dir: 'desc' })
  const topPass = useTopPass()
  const L = lots.data?.lots || {}
  const q = search.trim().toUpperCase()
  const rows = useMemo(() => stocks.filter(s => s.fo).map(s => ({ ...s, lot: L[s.symbol] ?? null, value: L[s.symbol] && s.ltp ? L[s.symbol] * s.ltp : null, turn: (s.ltp || 0) * (s.volume || 0), side: fnoSide(s, T[s.symbol]) })), [stocks, L, T])
  const nSide = k => topPass(rows.filter(r => k === 'all' || r.side === k)).length
  const base = rows.filter(r => (side === 'all' || r.side === side) && (!selected.length || (r.sectors || []).some(x => selected.includes(x))) && (!q || r.symbol.includes(q) || (r.company || '').toUpperCase().includes(q)))
  const shown = topPass(sortRows(base, sort.key, sort.dir))
  const sp = { sort, setSort }
  const pick = rows.find(r => r.symbol === sym)
  return <>
    {pick && <div className="panel fno-chain">
      <div className="fno-chain-head"><b>{pick.symbol}</b> <span className="muted">{pick.company}</span>
        <span className="muted small"> · lot {pick.lot ?? '—'} · LTP {fmtNum(pick.ltp)} <span className={pick.pct_prev >= 0 ? 'up' : 'down'}>{isNum(pick.pct_prev) ? (pick.pct_prev > 0 ? '+' : '') + pick.pct_prev.toFixed(2) + '%' : ''}</span></span>
        <button className="btn ghost sm" onClick={() => setSym('')}>✕ Close option chain</button></div>
      <OptionsBoard key={pick.symbol} market={stockMarket(pick.symbol, pick.lot)} bias={bias} />
    </div>}
    <div className="toolbar">
      <Seg value={side} onChange={setManual} options={[{ value: 'all', label: <>All <span className="count">{nSide('all')}</span></> },
        { value: 'bull', label: <>Bullish <span className="count">{nSide('bull')}</span></>, tone: 'up' }, { value: 'bear', label: <>Bearish <span className="count">{nSide('bear')}</span></>, tone: 'down' }]} />
      {!manual && bias?.label && <span className="muted small" title="Opens on the side that matches Market Bias (a Neutral bias of +2 or more leans bullish, −2 or less bearish); pick another to override">follows Market Bias ({biasNote(bias)})</span>}
      <CopyTv symbols={shown.map(r => r.symbol)} />
      <input className="search" placeholder="Search F&O stock" value={search} onChange={e => setSearch(e.target.value)} />
      <span className="muted small">Tap a stock to open its option chain analysis.</span>
    </div>
    <p className="muted small qualify-line"><b>{shown.length}</b> of {rows.length} stocks with futures &amp; options on NSE{side === 'bull' ? ' that are bullish now (up on the day, above VWAP, 9 EMA above 21 EMA on 15-min candles)' : side === 'bear' ? ' that are bearish now (down on the day, below VWAP, 9 EMA below 21 EMA on 15-min candles)' : ''}{lots.data ? '' : ' (loading lot sizes…)'}. Contract value = lot size × price: roughly what one futures lot controls.</p>
    <div className="tbl-wrap panel trend-wrap">
      <table className="tbl trend-tbl pickable">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="Sector" k="sector" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct_prev" {...sp} num />
          <SortTh label="Vol vs 5D" k="vol_ratio" {...sp} num title="Today's volume ÷ the 5-day average" /><MomTh sp={sp} lot={false} />
          <SortTh label="Lot size" k="lot" {...sp} num title="Shares per F&O contract this month (NSE)" />
          <SortTh label="Contract value" k="value" {...sp} num title="Lot size × LTP, in ₹" />
          <SortTh label="Volume" k="volume" {...sp} num />
        <Y52Th sp={sp} /></tr></thead>
        <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => { setSym(r.symbol); window.scrollTo({ top: 0, behavior: 'smooth' }) }} className={sym === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
          <td className="muted">{r.sector}</td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
          <td className={'num ' + (r.vol_ratio >= 1.5 ? 'up strong' : 'muted')}>{isNum(r.vol_ratio) ? r.vol_ratio.toFixed(2) + '×' : '—'}</td><MomTd symbol={r.symbol} lot={false} />
          <td className="num">{r.lot ?? '—'}</td>
          <td className="num">{isNum(r.value) ? '₹' + Math.round(r.value).toLocaleString('en-IN') : '—'}</td>
          <td className="num muted">{fmtVol(r.volume)}</td>
        <Y52Td s={r} /></tr>)}</tbody>
      </table>
      {!shown.length && <Empty>No F&amp;O stock matches.</Empty>}
    </div>
  </>
}


// Trade Setup: an intraday checklist on 15-minute candles for the F&O stocks, with mechanical levels.
// Each stock is scored on 8 checks; for the ones that pass enough, the levels come from fixed rules:
// entry = a break of the last completed 15-min candle, stop = the 15-min Supertrend (or 1.5 × ATR),
// targets = 1R and 2R, trail = the Supertrend after T1. Rules, not advice: the trader decides.
const SETUP_CHECKS = {
  bull: [
    ['Market', 'Market Bias is Bullish', (r, m) => m.bias === 'BULLISH'],
    ['Strength', 'Stock up more than Nifty today (relative strength)', (r, m) => gt(r.pct_prev, m.nifty)],
    ['VWAP', 'Price above VWAP (buyers in control today)', r => gt(r.t.close, r.t.vwap)],
    ['EMA', '9 EMA above 21 EMA (short-term uptrend)', r => gt(r.t.ema9, r.t.ema21)],
    ['Supertrend', 'Supertrend (10, 3) is up', r => r.t.st_dir === 1],
    ['RSI', 'RSI(14) between 55 and 75: strong, not yet overbought', r => isNum(r.t.rsi) && r.t.rsi >= 55 && r.t.rsi <= 75],
    ['ADX', 'ADX(14) at least 20 with DI+ above DI−: a real trend', r => isNum(r.t.adx) && r.t.adx >= 20 && gt(r.t.dip, r.t.dim)],
    ['Volume', 'Volume at least 1.2× the 5-day average', r => isNum(r.vol_ratio) && r.vol_ratio >= 1.2],
  ],
  bear: [
    ['Market', 'Market Bias is Bearish', (r, m) => m.bias === 'BEARISH'],
    ['Weakness', 'Stock down more than Nifty today (relative weakness)', (r, m) => lt(r.pct_prev, m.nifty)],
    ['VWAP', 'Price below VWAP (sellers in control today)', r => lt(r.t.close, r.t.vwap)],
    ['EMA', '9 EMA below 21 EMA (short-term downtrend)', r => lt(r.t.ema9, r.t.ema21)],
    ['Supertrend', 'Supertrend (10, 3) is down', r => r.t.st_dir === -1],
    ['RSI', 'RSI(14) between 25 and 45: weak, not yet oversold', r => isNum(r.t.rsi) && r.t.rsi >= 25 && r.t.rsi <= 45],
    ['ADX', 'ADX(14) at least 20 with DI− above DI+: a real trend', r => isNum(r.t.adx) && r.t.adx >= 20 && gt(r.t.dim, r.t.dip)],
    ['Volume', 'Volume at least 1.2× the 5-day average', r => isNum(r.vol_ratio) && r.vol_ratio >= 1.2],
  ],
}
// Why each check matters, in plain words (shown under the Trade Setup table, same order as the dots).
const SETUP_WHY = {
  bull: [
    'Most stocks follow the market. Long trades work better on days when the whole market is rising.',
    'If the stock is rising more than Nifty, buyers prefer it today. Leaders keep leading more often than laggards catch up.',
    'VWAP is the average price everyone paid today. Above it, today’s buyers are in profit and tend to defend the price.',
    'The 9 EMA (fast average) above the 21 EMA (slow average) means recent prices are rising faster: a short-term uptrend.',
    'Supertrend is a trend line that flips when the trend changes. Up = the trend is still up, and the line doubles as a stop level.',
    'RSI measures momentum from 0 to 100. Above 55 = buyers are strong; above 75 the move is often stretched and may pause.',
    'ADX measures how strong a trend is, not its direction. 20+ = a real trend, not sideways noise; DI+ above DI− says the trend is up.',
    'Higher volume than usual means big players are active. Moves on high volume are more likely to continue.',
  ],
  bear: [
    'Most stocks follow the market. Short trades work better on days when the whole market is falling.',
    'If the stock is falling more than Nifty, sellers prefer it today. Laggards keep lagging more often than they recover.',
    'VWAP is the average price everyone paid today. Below it, today’s buyers are at a loss and often sell into rises.',
    'The 9 EMA (fast average) below the 21 EMA (slow average) means recent prices are falling faster: a short-term downtrend.',
    'Supertrend is a trend line that flips when the trend changes. Down = the trend is still down, and the line doubles as a stop level.',
    'RSI measures momentum from 0 to 100. Below 45 = sellers are strong; below 25 the fall is often stretched and may bounce.',
    'ADX measures how strong a trend is, not its direction. 20+ = a real trend, not sideways noise; DI− above DI+ says the trend is down.',
    'Higher volume than usual means big players are active. Moves on high volume are more likely to continue.',
  ],
}

// When did the stock's current run in the list begin? Replays today's 15-minute candles (r.steps:
// [time, [close, vwap, ema5, ema9, st_dir, rsi, adx, dip, dim, ema21], ...]) for the five candle checks;
// Market Bias, strength vs Nifty and volume use their current values (they are not kept per candle).
function setupSince(r, side, res, minScore) {
  const fixed = [0, 1, 7].filter(i => res[i]).length
  const long = side === 'bull'
  let since = null
  for (const [t, a] of r.steps || []) {
    if (!a) { since = null; continue }
    const [close, vwap, , e9, st, rsi, adx, dip, dim, e21] = a
    const ok = [long ? gt(close, vwap) : lt(close, vwap), long ? gt(e9, e21) : lt(e9, e21), st === (long ? 1 : -1),
      isNum(rsi) && (long ? rsi >= 55 && rsi <= 75 : rsi >= 25 && rsi <= 45), isNum(adx) && adx >= 20 && (long ? gt(dip, dim) : gt(dim, dip))]
    if (fixed + ok.filter(Boolean).length >= minScore) since = since || t
    else since = null
  }
  return since
}

function setupLevels(r, side, risk) {
  const t = r.t, ltp = r.ltp ?? t.close, atr = t.atr
  if (!isNum(ltp) || !isNum(atr) || atr <= 0) return null
  const long = side === 'bull'
  const trig = long ? t.prev_hi : t.prev_lo
  const already = isNum(trig) && (long ? ltp > trig : ltp < trig)
  const entry = isNum(trig) && !already ? trig : ltp
  const stOk = isNum(t.st) && (long ? t.st < entry : t.st > entry) && Math.abs(entry - t.st) >= 0.25 * atr && Math.abs(entry - t.st) <= 3 * atr
  const stop = stOk ? t.st : long ? entry - 1.5 * atr : entry + 1.5 * atr
  const R = Math.abs(entry - stop)
  if (!R) return null
  const qty = isNum(risk) && risk > 0 ? Math.floor(risk / R) : null
  return { entry, trig, already, stop, stopBy: stOk ? 'Supertrend' : '1.5 × ATR', R, t1: long ? entry + R : entry - R, t2: long ? entry + 2 * R : entry - 2 * R,
    riskPct: R / entry * 100, qty, capital: qty ? qty * entry : null, trail: t.st }
}
const isFresh = hhmm => {  // joined within the last 30 minutes (IST)
  const n = new Date(Date.now() + 330 * 60000), now = n.getUTCHours() * 60 + n.getUTCMinutes()
  const [h, mm] = hhmm.split(':').map(Number)
  return now - (h * 60 + mm) <= 30 && now - (h * 60 + mm) >= 0
}
// The indicator rows carry no volume ratio, and their price can lag: take price, change and volume
// ratio from the live NSE feed for each stock.
const withLive = (rows, live) => {
  const L = Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s]))
  return (rows || []).map(r => { const s = L[r.symbol]; return s ? { ...r, ltp: s.ltp ?? r.ltp, pct_prev: s.pct_prev ?? r.pct_prev, vol_ratio: s.vol_ratio } : r })
}
function TradeSetup({ data, live, onPick, picked }) {
  const [manual, setManual] = useSessionState('setup.sideManual', null)
  const side = manual || (sideFromBias(live?.bias) === 'bear' ? 'bear' : 'bull')
  const [minScore, setMinScore] = usePersistentState('setup.min', 6)
  const [risk, setRisk] = usePersistentState('setup.risk', 1000)
  const [sort, setSort] = useState({ key: 'score', dir: 'desc' })
  const [orbOnly, setOrbOnly] = useSessionState('setup.orbOnly', false)
  const orb = usePoll(() => api('/api/orb?tf=15&confirm=1&orm=15'), 60000, [])  // 15-min opening range (9:15–9:30) breakouts
  const O = useMemo(() => Object.fromEntries((orb.data?.rows || []).map(r => [r.symbol, r])), [orb.data])
  const topPass = useTopPass()
  const m = { bias: live?.bias?.label, nifty: live?.indices?.nifty50?.pct_prev }
  const scored = useMemo(() => withLive(data.rows, live).filter(r => r.fo && r.tf15).map(r => {
    const x = { ...r, t: r.tf15 }
    const res = SETUP_CHECKS[side].map(([, , f]) => !!f(x, m))
    const score = res.filter(Boolean).length
    return { ...x, res, score, lv: setupLevels(x, side, Number(risk)), since: score >= minScore ? setupSince(x, side, res, minScore) : null }
  }), [data, live, side, m.bias, m.nifty, risk, minScore])
  const orbHit = r => { const o = O[r.symbol]; return !!o && o.signal === (side === 'bull' ? 'BREAKOUT' : 'BREAKDOWN') }
  const pass = scored.filter(r => r.score >= minScore && r.lv && (!orbOnly || orbHit(r))).map(r => ({ ...r, orb: O[r.symbol], orbT: orbHit(r) ? O[r.symbol].break_time : '' }))
  const shown = topPass(sortRows(pass.map(r => ({ ...r, entry: r.lv.entry, riskPct: r.lv.riskPct })), sort.key, sort.dir))
  // Count on the side not shown, with the same filters
  const nOther = useMemo(() => {
    const o = side === 'bull' ? 'bear' : 'bull', sig = o === 'bull' ? 'BREAKOUT' : 'BREAKDOWN'
    return topPass(scored.filter(r => SETUP_CHECKS[o].filter(([, , f]) => !!f(r, m)).length >= minScore && setupLevels(r, o, Number(risk)) && (!orbOnly || O[r.symbol]?.signal === sig))).length
  }, [scored, orbOnly, O, topPass])
  const sideLabel = (k, word) => <>{word} <span className="count">{k === side ? shown.length : nOther}</span></>
  const sp = { sort, setSort }
  const checks = SETUP_CHECKS[side]
  const f2 = v => fmtNum(v, 2)
  return <>
    <div className="toolbar">
      <Seg value={side} onChange={setManual} options={[{ value: 'bull', label: sideLabel('bull', 'Long setups'), tone: 'up' }, { value: 'bear', label: sideLabel('bear', 'Short setups'), tone: 'down' }]} />
      {!manual && <span className="muted small">follows Market Bias ({biasNote(live?.bias)})</span>}
      <label className="check-label">Min score <select value={minScore} onChange={e => setMinScore(Number(e.target.value))}>{[5, 6, 7, 8].map(v => <option key={v} value={v}>{v} of 8</option>)}</select></label>
      <label className="check-label" title={`Only stocks whose price has closed ${side === 'bull' ? 'above' : 'below'} the 15-minute opening range (9:15–9:30) today, confirmed on 3-minute candles, as in the ORB Scanner`}><input type="checkbox" checked={orbOnly} onChange={e => setOrbOnly(e.target.checked)} />Only 15-min ORB {side === 'bull' ? 'breakouts' : 'breakdowns'}</label>
      <label className="check-label" title="How much you are willing to lose on one trade if the stop is hit (₹). Quantity = this ÷ the distance to the stop.">Risk per trade ₹<input className="search setup-risk" type="number" min="100" step="100" value={risk} onChange={e => setRisk(e.target.value)} /></label>
      <CopyTv symbols={shown.map(r => r.symbol)} />
    </div>
    <p className="muted small qualify-line"><b className={side === 'bull' ? 'up' : 'down'}>{shown.length}</b> F&amp;O stocks pass at least <b>{minScore} of 8</b> {side === 'bull' ? 'long' : 'short'} checks on 15-minute candles. Hover the dots to see which checks passed. Levels follow fixed rules (see “How the levels are worked out” below).</p>
    <div className="tbl-wrap panel trend-wrap">
      <table className="tbl trend-tbl pickable setup-tbl">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct_prev" {...sp} num />
          <VolTh sp={sp} />
          <SortTh label="Score" k="score" {...sp} num title="How many of the 8 checks pass" />
          <SortTh label="15m ORB" k="orbT" {...sp} title="15-minute opening range breakout (range 9:15–9:30, confirmed on 3-min candles, as in the ORB Scanner): ▲ broke above the range high, ▼ broke below the range low, with the time" />
          <SortTh label="In list since" k="since" {...sp} title="When the stock's current run in this list began (close time of the first 15-minute candle that qualified, IST). Market Bias, strength vs Nifty and volume use their current values." />
          <SortTh label="Entry" k="lv.entry" {...sp} num title="Entry trigger: a break of the last completed 15-minute candle's high (long) or low (short)" />
          <SortTh label="Entry type" k="lv.already" {...sp} title="On break = waiting for the price to cross the last 15-min candle; Chasing = the price is already past it, so the entry is the current price" />
          <SortTh label="Stop" k="lv.stop" {...sp} num title="Initial stop-loss: the 15-minute Supertrend line (ST), or 1.5 × ATR when Supertrend is too close or too far" />
          <SortTh label="T1" k="lv.t1" {...sp} num title="Target 1 = 1 × risk (R) from entry" />
          <SortTh label="T2" k="lv.t2" {...sp} num title="Target 2 = 2 × risk (R) from entry" />
          <SortTh label="Trail now" k="lv.trail" {...sp} title="Trailing stop now: the 15-minute Supertrend line. Raise (long) / lower (short) the stop to it as it moves; after T1, at least to the entry price" />
          <SortTh label="Risk %" k="riskPct" {...sp} num title="Distance from entry to stop, in % of the entry price" />
          <SortTh label="Qty" k="lv.qty" {...sp} num title="Shares so that hitting the stop loses about your risk per trade (before costs)" />
          <SortTh label="Value" k="lv.capital" {...sp} num title="Qty × entry: the money the position needs (intraday margin is usually lower)" />
        <Y52Th sp={sp} /></tr></thead>
        <tbody>{shown.map(r => { const v = r.lv; return <tr key={r.symbol} onClick={() => onPick(r)} className={picked === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} />
            <span className="setup-dots">{checks.map(([k, d], i) => <i key={k} className={r.res[i] ? 'ok' : ''} title={(r.res[i] ? '✓ ' : '✗ ') + d} />)}</span></td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} />
          <td className={'num strong ' + (r.score >= 7 ? (side === 'bull' ? 'up' : 'down') : '')}>{r.score}/8</td>
          <td>{r.orb && r.orb.signal ? <span className={'setup-tag ' + ((r.orb.signal === 'BREAKOUT') === (side === 'bull') ? 'orb-with' : 'orb-against')}
            title={`${r.orb.signal === 'BREAKOUT' ? 'Broke above' : 'Broke below'} the 9:15–9:30 range (${fmtNum(r.orb.or_low)} – ${fmtNum(r.orb.or_high)}) at ${hhmmTo12(r.orb.break_time)}${(r.orb.signal === 'BREAKOUT') === (side === 'bull') ? '' : ': against this setup'}`}>
            {r.orb.signal === 'BREAKOUT' ? '▲' : '▼'} {hhmmTo12(r.orb.break_time)}</span> : <span className="muted" title="No 15-min ORB break yet">—</span>}</td>
          <td className="num">{r.since ? <span className={'setup-since' + (isFresh(r.since) ? ' fresh' : '')} title={isFresh(r.since) ? 'Joined the list in the last 30 minutes' : undefined}>{hhmmTo12(r.since)}</span> : <span className="muted">—</span>}</td>
          <td className="num"><b>{f2(v.entry)}</b></td>
          <td>{v.already ? <span className="setup-tag amber" title={`Already ${side === 'bull' ? 'above' : 'below'} the last 15-min ${side === 'bull' ? 'high' : 'low'} (${f2(v.trig)})`}>Chasing</span>
            : <span className="setup-tag" title={`Waiting for a ${side === 'bull' ? 'break above' : 'break below'} ${f2(v.trig)}`}>On break</span>}</td>
          <td className="num down"><b>{f2(v.stop)}</b> <span className="muted small">{v.stopBy === 'Supertrend' ? 'ST' : '1.5 ATR'}</span></td>
          <td className={'num ' + (side === 'bull' ? 'up' : 'down')}>{f2(v.t1)}</td>
          <td className={'num ' + (side === 'bull' ? 'up' : 'down')}>{f2(v.t2)}</td>
          <td className="num">{f2(v.trail)}</td>
          <td className={'num ' + (v.riskPct > 2 ? 'amber' : 'muted')}>{v.riskPct.toFixed(2)}%</td>
          <td className="num"><b>{v.qty ?? '—'}</b></td>
          <td className="num muted">{v.capital ? '₹' + Math.round(v.capital).toLocaleString('en-IN') : '—'}</td>
        <Y52Td s={r} /></tr> })}</tbody>
      </table>
      {!shown.length && <Empty>No F&amp;O stock passes {minScore} of 8 {side === 'bull' ? 'long' : 'short'} checks right now. That is information too: on a mixed day, fewer clean setups is normal.</Empty>}
    </div>
    <details className="panel cp-help setup-checks" open><summary><b>The 8 checks behind the score</b> <span className="muted small">(the dots next to each stock, left to right · green = passed)</span></summary>
      <ol>{checks.map(([k, d], i) => <li key={k}><span className="setup-ck"><i className="ok" />{i + 1}. {k}</span> <b>{d}.</b> <span className="muted">{SETUP_WHY[side][i]}</span></li>)}</ol>
      <p className="muted small"><b>15m ORB</b> = whether the stock broke out of its first 15 minutes (9:15–9:30) today, and when: ▲ above the range high, ▼ below the range low (green when it agrees with this side, red when it is against it). A setup that also has a 15-min ORB break in the same direction has one more independent sign; tick “Only 15-min ORB breakouts” to see just those.</p>
      <p className="muted small"><b>In list since</b> = when the stock’s current run in this list began: the close time of the first 15-minute candle today from which it has qualified without a break (green when it joined in the last 30 minutes). An early time means the setup has held for a while; a fresh one is new and less proven. Score = how many of the 8 pass. 8/8 = everything lines up; 6/8 = most do. No single check is enough on its own: the idea is that several independent signs agree. Change the minimum with “Min score”.</p>
    </details>
    <details className="panel cp-help" open><summary><b>How the levels are worked out</b></summary><ul>
      <li><b>Entry:</b> a break of the last completed 15-minute candle’s {side === 'bull' ? 'high' : 'low'}. If the price is already beyond it, the entry shown is the current price, which means chasing: the risk to the stop is bigger.</li>
      <li><b>Stop:</b> the 15-minute Supertrend (10, 3) line, the level where the short-term trend would turn. If that line is very close (under ¼ ATR) or very far (over 3 ATR), 1.5 × ATR(14) from the entry instead.</li>
      <li><b>Targets:</b> R = entry − stop. T1 = 1R, T2 = 2R from the entry. A common way to manage it: book part at T1, then move the stop on the rest to the entry (no-loss trade).</li>
      <li><b>Trailing exit:</b> follow the 15-minute Supertrend (“Trail now”): {side === 'bull' ? 'raise' : 'lower'} the stop to it as it moves and exit when a 15-minute candle closes {side === 'bull' ? 'below' : 'above'} it. Exit everything by 3:15 PM in an intraday trade.</li>
      <li><b>Quantity:</b> risk per trade ÷ R, so a stop-out costs about the amount you set (plus brokerage, taxes and slippage).</li>
    </ul></details>
    <details className="panel cp-help"><summary><b>Rules most consistently profitable traders follow</b></summary><ul>
      <li><b>Risk small:</b> 0.5–1% of your trading capital per trade. With ₹1,00,000, that is ₹500–1,000 a trade.</li>
      <li><b>Stop for the day:</b> after 2–3 losing trades or a loss of 2–3% of capital, stop trading that day.</li>
      <li><b>Trade with the market:</b> long setups on bullish days, short setups on bearish days (this screen follows Market Bias for that reason).</li>
      <li><b>Only take trades where T2 makes sense:</b> if a resistance (or support) sits before T2, the trade has little room.</li>
      <li><b>Don’t chase:</b> when the entry says “already above”, waiting for a pull-back often gives a smaller stop.</li>
      <li><b>Avoid the first 15 minutes</b> and news hours (results, RBI policy): spreads and swings are widest then.</li>
      <li><b>Keep a trading journal</b> (a notebook or a spreadsheet): write the reason, entry, stop and result of every trade. Your own numbers show what works for you.</li>
      <li><b>Win rate is not everything:</b> with 2R targets, being right 40% of the time is already profitable before costs; cutting losses at the stop is what makes that true.</li>
    </ul></details>
    <p className="muted small">Indicators on Yahoo Finance 15-minute candles (the latest one is still forming); prices and volume from NSE. Levels are rule-based calculations to help you plan, not a recommendation to buy or sell. Trading involves risk of loss.</p>
  </>
}

const wdTone = v => !isNum(v) ? 'muted' : v >= 70 ? 'up strong' : v >= 40 ? 'amber' : 'muted'
function OptionSelling({ data, live }) {
  const lots = usePoll(() => api('/api/fo-lots'), 3600000, [])
  const b = live?.bias?.label
  const [manual, setManual] = useSessionState('os.kindManual', null)
  const lean = sideFromBias(live?.bias)
  const kind = manual || (lean === 'bull' ? 'bull' : lean === 'bear' ? 'bear' : 'range')
  const [open, setOpen] = useSessionState('os.open', '')
  const [minScore, setMinScore] = usePersistentState('os.min', 5)
  const [sort, setSort] = useState({ key: 'score', dir: 'desc' })
  const topPass = useTopPass()
  const L = lots.data?.lots || {}
  // Corporate events (results / dividend / bonus / split ...) up to the monthly expiry, from NSE
  const ev = usePoll(() => api('/api/fo-events'), 3600000, [])
  const E = useMemo(() => { const m = {}; for (const e of ev.data?.events || []) (m[e.symbol] = m[e.symbol] || []).push(e); return m }, [ev.data])
  const expTxt = ev.data?.expiry ? new Date(ev.data.expiry + 'T12:00:00+05:30').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : null
  const evTxt = es => es.map(e => `${new Date(e.date + 'T12:00:00+05:30').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}: ${e.what}`).join(' · ')
  // Sector chips (on top of the shared Sector filter)
  const [sector, setSector] = useSessionState('os.sector', '')
  const all = useMemo(() => withLive(data.rows, live).filter(r => r.fo && r.daily && r.tf60).map(r => {
    const k = osRegime(r), res = OS_CHECKS.map(([, , f]) => !!f(r, k)), near = k ? null : osNear(r)
    const side = k || near?.side
    return { ...r, kind: k, near, res, score: res.filter(Boolean).length, lot: L[r.symbol] ?? null, drsi: r.daily?.rsi, hadx: r.tf60?.adx,
      ws: osScore(r, side, 'w'), ds: osScore(r, side, 'd') }
  }), [data, live, L])
  const sectors = useMemo(() => [...new Set(all.map(r => r.sector).filter(Boolean))].sort(), [all])
  const inSector = r => !sector || r.sector === sector
  const isWait = kind === 'wait'
  const fits = (r, k) => k === 'wait' ? !!r.near : r.kind === k && r.score >= minScore
  const n = k => topPass(all.filter(r => inSector(r) && fits(r, k))).length
  const shown = topPass(sortRows(all.filter(r => inSector(r) && fits(r, kind)), sort.key, sort.dir, { needs: r => r.near && r.near.side + ' ' + r.near.missing[0] }))
  const sp = { sort, setSort }
  const K = isWait ? { label: 'Waiting', strat: 'Wait for confirmation', tone: 'amber', what: 'watch them, do not sell yet.' } : OS_KIND[kind]
  const evIn = shown.filter(r => E[r.symbol])
  // Bookmark: ☆ adds the stock to My Watchlist (same list, saved in this browser)
  const [watchText, setWatchText] = usePersistentState('watch.list', '')
  const watched = useMemo(() => new Set(watchText.toUpperCase().split(/[\s,;]+/).map(t => t.split(':').pop()).filter(Boolean)), [watchText])
  const toggleWatch = sym => setWatchText(t => watched.has(sym)
    ? t.split(/[\s,;]+/).filter(x => x && x.toUpperCase().split(':').pop() !== sym).join(', ')
    : (t.trim() ? t.trim().replace(/[,\s]+$/, '') + ', ' : '') + 'NSE:' + sym)
  // Sector summary: each sector's move today and its option-selling signals (same filters as the list)
  const secPct = useMemo(() => Object.fromEntries((live?.sectors || []).map(x => [x.label, x.quote?.pct_prev])), [live])
  const summary = useMemo(() => {
    const m = {}
    for (const r of topPass(all)) {
      if (!r.sector) continue
      const k = r.kind && r.score >= minScore ? r.kind : r.near ? 'wait' : null
      if (!k) continue
      ;(m[r.sector] = m[r.sector] || { range: [], bull: [], bear: [], wait: [] })[k].push(r.symbol)
    }
    return Object.entries(m).map(([sec, g]) => ({ sec, pct: secPct[sec], ...g, n: g.range.length + g.bull.length + g.bear.length + g.wait.length }))
      .sort((a, c) => Math.abs(c.pct ?? 0) - Math.abs(a.pct ?? 0))
  }, [all, minScore, secPct, topPass])
  return <>
    <div className="toolbar">
      <Seg value={kind} onChange={setManual} options={[...['range', 'bull', 'bear'].map(k => ({ value: k, tone: OS_KIND[k].tone === 'neutral' ? undefined : OS_KIND[k].tone,
        label: <>{OS_KIND[k].strat} <span className="count">{n(k)}</span></> })), { value: 'wait', tone: 'amber', label: <>Wait for confirmation <span className="count">{n('wait')}</span></> }]} />
      {!manual ? <span className="muted small">follows Market Bias ({biasNote(live?.bias)})</span>
        : <button className="btn sm" onClick={() => setManual(null)} title="Go back to the structure that matches Market Bias">↺ Follow Market Bias ({biasNote(live?.bias)})</button>}
      {!isWait && <label className="check-label">Min score <select value={minScore} onChange={e => setMinScore(Number(e.target.value))}>{[4, 5, 6].map(v => <option key={v} value={v}>{v} of 6</option>)}</select></label>}
      <CopyTv symbols={shown.map(r => r.symbol)} />
    </div>
    {sector && <div className="os-chips"><span className="small">Showing <b>{sector}</b> only</span>
      <button className="btn sm" onClick={() => setSector('')} title="Show every sector again">↺ Reset (all sectors)</button></div>}
    {summary.length > 0 && <details className="panel os-summary" open><summary><b>Sector summary</b> <span className="muted small">today's sector move and its option-selling signals · tap a sector to filter</span></summary>
      <div className="os-sum-grid">{summary.map(x => <button key={x.sec} className={'os-sum' + (sector === x.sec ? ' on' : '')} onClick={() => setSector(sector === x.sec ? '' : x.sec)}>
        <div><b>{x.sec}</b> {isNum(x.pct) && <span className={x.pct > 0 ? 'up' : x.pct < 0 ? 'down' : ''}>{x.pct > 0 ? '+' : ''}{x.pct.toFixed(2)}%</span>}</div>
        {x.bull.length > 0 && <div className="small"><span className="up">● Bull Put:</span> {x.bull.join(', ')}</div>}
        {x.bear.length > 0 && <div className="small"><span className="down">● Bear Call:</span> {x.bear.join(', ')}</div>}
        {x.range.length > 0 && <div className="small"><span className="accent">● Iron Condor:</span> {x.range.join(', ')}</div>}
        {x.wait.length > 0 && <div className="small"><span className="amber">● Waiting:</span> {x.wait.join(', ')}</div>}
      </button>)}</div>
      <p className="muted small">Built from this page's own data. It does not say why a sector moved: check the news yourself.</p>
    </details>}
    {ev.data && <div className={'os-events ' + (evIn.length ? 'warn' : 'ok')}>
      {evIn.length ? <>⚠️ <b>{evIn.length} stock{evIn.length > 1 ? 's' : ''} in this list {evIn.length > 1 ? 'have' : 'has'} a corporate event before the {expTxt} expiry</b> (marked ⚠️ below): {evIn.slice(0, 4).map(r => r.symbol).join(', ')}{evIn.length > 4 ? '…' : ''}. A results day or dividend can gap the stock through your strikes.</>
        : <>✅ No corporate events (results / board meeting / dividend / bonus / split) for the stocks in this list before the {expTxt} expiry · from NSE, checked every few hours</>}
    </div>}
    {isWait ? <p className="muted small qualify-line"><b>{shown.length}</b> F&amp;O stocks{sector ? ` in ${sector}` : ''} are <b>one condition short</b> of a clean regime: {K.what} The Needs column says what would confirm it.</p>
      : <p className="muted small qualify-line"><b>{shown.length}</b> F&amp;O stocks{sector ? ` in ${sector}` : ''} look <b>{K.label.toLowerCase()}</b> and pass at least {minScore} of 6 option-selling checks → <b>{K.strat}</b>: {K.what} Click a stock for its strike plan.</p>}
    <div className="tbl-wrap panel trend-wrap">
      <table className="tbl trend-tbl pickable setup-tbl">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="Sector" k="sector" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct_prev" {...sp} num />
          <VolTh sp={sp} lot={false} />
          <SortTh label="Score" k="score" {...sp} num title="How many of the 6 option-selling checks pass" />
          <SortTh label="W / D" k="ds" {...sp} num title="Trend-fit scores out of 100: W = weekly candles, D = daily candles. Higher = the stock's trend fits this structure better on that timeframe. Sorts by D." />
          <SortTh label="Daily RSI" k="drsi" {...sp} num />
          <SortTh label="1H ADX" k="hadx" {...sp} num title="Hourly trend strength: under 20 = sideways" />
          <SortTh label="Lot" k="lot" {...sp} num />
          {isWait ? <SortTh label="Needs" k="needs" {...sp} defaultDir="asc" /> : <th>Structure</th>}
          <th />
        <Y52Th sp={sp} /></tr></thead>
        <tbody>{shown.map(r => [<tr key={r.symbol} onClick={() => !isWait && setOpen(open === r.symbol ? '' : r.symbol)} className={open === r.symbol ? 'active' : undefined}>
          <td><button className={'os-star' + (watched.has(r.symbol) ? ' on' : '')} onClick={e => { e.stopPropagation(); toggleWatch(r.symbol) }}
              title={watched.has(r.symbol) ? 'In My Watchlist: tap to remove' : 'Add to My Watchlist'} aria-label="Bookmark">{watched.has(r.symbol) ? '★' : '☆'}</button>
            <StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} />
            {E[r.symbol] && <span className="os-ev" title={'Corporate event before expiry: ' + evTxt(E[r.symbol])}>⚠️ {E[r.symbol][0].what.replace(/^Ex-date: /, '').split(/[/(]/)[0].trim()}</span>}
            <span className="setup-dots">{OS_CHECKS.map(([k, d], i) => <i key={k} className={r.res[i] ? 'ok' : ''} title={(r.res[i] ? '✓ ' : '✗ ') + d} />)}</span></td>
          <td><button className="link-btn muted" title={`Show only ${r.sector}`} onClick={e => { e.stopPropagation(); setSector(r.sector) }}>{r.sector || '—'}</button></td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} lot={false} />
          <td className="num strong">{r.score}/6</td>
          <td className="num os-wd" title={`Weekly ${r.ws ?? '—'} / 100 · Daily ${r.ds ?? '—'} / 100: how well the trend fits ${isWait && r.near ? OS_KIND[r.near.side].strat : K.strat}`}>
            <span className={wdTone(r.ws)}>W:{r.ws ?? '—'}</span> <span className={wdTone(r.ds)}>D:{r.ds ?? '—'}</span></td>
          <td className="num">{fmtNum(r.drsi, 1)}</td>
          <td className="num">{fmtNum(r.hadx, 1)}</td>
          <td className="num">{r.lot ?? '—'}</td>
          <td>{isWait ? <span className="small">{OS_KIND[r.near.side].strat}: needs <b>{r.near.missing[0]}</b></span>
            : <span className={'cp-pill ' + (K.tone === 'up' ? 'bull' : K.tone === 'down' ? 'bear' : '')}>{K.strat}</span>}</td>
          <td className="muted small">{isWait ? '' : open === r.symbol ? '▲ hide plan' : '▼ strike plan'}</td>
        <Y52Td s={r} /></tr>, !isWait && open === r.symbol && <tr key={r.symbol + '-plan'} className="os-plan-row"><td colSpan={15}><OsPlan r={r} kind={kind} lot={r.lot} /></td></tr>])}</tbody>
      </table>
      {!shown.length && <Empty>{isWait ? 'No F&O stock is one condition away right now.' : `No F&O stock fits a ${K.strat.toLowerCase()} with ${minScore}+ checks${sector ? ' in ' + sector : ''} right now.`}</Empty>}
    </div>
    <details className="panel cp-help os-wd-help"><summary><b>What is W / D?</b> <span className="muted small">(the trend-fit scores next to each stock)</span></summary>
      <p>Two scores out of 100 showing how well the stock's trend fits the suggested structure: <b>W = Weekly</b> (weekly candles, the bigger picture over the last few months) and <b>D = Daily</b> (daily candles, the last few weeks).</p>
      <table className="tbl compact"><thead><tr><th>Bull Put Spread check</th><th className="num">Points</th></tr></thead><tbody>
        <tr><td>Price above its average (D: 20-day · W: 10-week)</td><td className="num">30</td></tr>
        <tr><td>Fast average above slow (D: 9 over 21 EMA · W: 5 over 10-week EMA)</td><td className="num">25</td></tr>
        <tr><td>RSI between 50 and 70: strong, not overheated</td><td className="num">25</td></tr>
        <tr><td>Price near the top of its recent range (D: 20 days · W: 26 weeks)</td><td className="num">20</td></tr>
      </tbody></table>
      <p><b>Bear Call Spread</b> is the mirror image (below the averages, RSI 30–50, near the bottom of the range). <b>Iron Condor</b> rewards a calm stock: RSI near 50 (35), price in the middle of its range (35) and a small recent move (30).</p>
      <ul>
        <li><span className="up strong">Green 70+</span> = strong fit · <span className="amber strong">Amber 40–69</span> = partial · <span className="muted strong">Grey under 40</span> = weak.</li>
        <li><b>Both high</b> (e.g. W:100 D:100): the trend backs the trade on both timeframes.</li>
        <li><b>Low W, decent D</b> (e.g. W:10 D:75 on a Bear Call): only a short-term move against a different weekly trend, so riskier.</li>
      </ul>
      <p className="muted small">The site's own transparent formula (not another app's), a guide only and not a buy or sell signal. Hover a W / D cell for both numbers.</p>
    </details>
    <details className="panel cp-help setup-checks" open><summary><b>The 6 checks</b> <span className="muted small">(dots next to each stock, left to right)</span></summary>
      <ol>{OS_CHECKS.map(([k, d], i) => <li key={k}><span className="setup-ck"><i className="ok" />{i + 1}. {k}</span> {d}.</li>)}</ol>
      <p className="muted small"><b>Regime:</b> Range-bound = hourly ADX under 20, daily RSI 40–60, less than 1.5% move today. Bullish = daily close above its 20-day average, hourly 9 EMA above 21 EMA, daily RSI 50–70. Bearish = the mirror. Anything else: no clear regime, so no trade.</p>
    </details>
    <details className="panel cp-help" open><summary><b>How the strikes are chosen</b></summary><ul>
      <li><b>Expiry:</b> the nearest monthly expiry with at least 5 days left (time decay works for the seller, but the last days carry sharp swings).</li>
      <li><b>Short strike:</b> beyond <b>both</b> the expected move to expiry (from option prices) <b>and</b> the biggest open-interest wall (where option writers defend): above for calls, below for puts.</li>
      <li><b>Protection:</b> a strike further out is bought, so the worst case is capped: max loss = (spread width − credit) × lot. Stocks use the next strike; indices use a wider spread (Nifty 200 points, Bank Nifty and Sensex 500) so the credit is worth the risk.</li>
      <li><b>Credit check:</b> under 15% of the strike gap is flagged as too little reward; a short strike with no bid or no OI is flagged as thin.</li>
    </ul></details>
    <details className="panel cp-help"><summary><b>Option-selling checklist (read before every trade)</b></summary><ul>
      <li><b>Defined risk only:</b> naked (unhedged) selling has unlimited loss and needs ₹1–2 lakh+ margin per lot. Spreads cap the loss and need far less margin.</li>
      <li><b>No events inside the expiry:</b> check results dates, AGMs, dividends and big news before selling. A results gap can blow through any strike. (The banner above checks NSE's corporate calendar up to the monthly expiry; still glance at the news.)</li>
      <li><b>Size by max loss:</b> keep the max loss of one trade under 1–2% of your capital, and total open risk under 5–6%.</li>
      <li><b>Sell when premiums are rich:</b> higher implied volatility (IV) = more credit for the same distance. Compare the stock's ATM IV with its usual level and with India VIX.</li>
      <li><b>Take profit early:</b> booking 50–70% of the credit and moving on is how sellers keep a high win rate.</li>
      <li><b>Respect the stop:</b> if the stock closes beyond the short strike or the spread doubles, exit. One unmanaged loss can wipe out many small wins.</li>
      <li><b>Mind costs:</b> four legs mean four sets of brokerage, STT and slippage. Small credits can disappear in costs.</li>
      <li><b>Learn on paper first:</b> run the plan for a few expiries without money to see how it behaves.</li>
    </ul></details>
    <p className="muted small">Regime from Yahoo Finance daily and hourly candles; option chain, lot sizes and quotes from NSE. Strikes and P&amp;L are rule-based estimates from mid prices before costs, not a recommendation to trade. Options can lose more than expected if the stock gaps.</p>
  </>
}

// 15 Min Trend: every 15-minute indicator in one table. Bullish = price above VWAP, EMA 5, 9 and 21,
// Supertrend up, DI+ above DI−, RSI above 60 and ADX above 25 (bearish = the mirror, RSI below 40).
const T15_COLS = [['VWAP', 'vwap'], ['EMA 5', 'ema5'], ['EMA 9', 'ema9'], ['EMA 21', 'ema21']]
function t15Checks(t, bull) {
  const c = t.close, side = (v) => isNum(v) && (bull ? c > v : c < v)
  return [...T15_COLS.map(([, k]) => side(t[k])), t.st_dir === (bull ? 1 : -1), bull ? gt(t.dip, t.dim) : gt(t.dim, t.dip),
    isNum(t.rsi) && (bull ? t.rsi > 60 : t.rsi < 40), isNum(t.adx) && t.adx > 25]
}
function t15Since(steps, bull, need) {  // steps: [time, [close, vwap, ema5, ema9, st_dir, rsi, adx, dip, dim, ema21]]
  let since = null
  for (const [t, a] of steps || []) {
    if (!a) { since = null; continue }
    const [close, vwap, ema5, ema9, st_dir, rsi, adx, dip, dim, ema21] = a
    const n = t15Checks({ close, vwap, ema5, ema9, ema21, st_dir, rsi, adx, dip, dim }, bull).filter(Boolean).length
    since = n >= need ? since || t : null
  }
  return since
}
function Trend15({ data, live, onPick, picked }) {
  const [manual, setManual] = useSessionState('t15.sideManual', null)
  const side = manual || (sideFromBias(live?.bias) === 'bear' ? 'bear' : 'bull')
  const [need, setNeed] = usePersistentState('t15.need8', 8)  // 8 checks (DI+ vs DI− is one check, shown in two columns)
  const [sort, setSort] = useState({ key: 'score', dir: 'desc' })
  const topPass = useTopPass()
  const bull = side === 'bull'
  const rows = useMemo(() => withLive(data.rows, live).filter(r => r.fo && r.tf15).map(r => {
    const res = t15Checks(r.tf15, bull), score = res.filter(Boolean).length
    return { ...r, t: r.tf15, res, score, since: score >= need ? t15Since(r.steps, bull, need) : null, rsi: r.tf15.rsi, adx: r.tf15.adx }
  }), [data, live, bull, need])
  const n = b => topPass(withLive(data.rows, live).filter(r => r.fo && r.tf15 && t15Checks(r.tf15, b).filter(Boolean).length >= need)).length
  const shown = topPass(sortRows(rows.filter(r => r.score >= need), sort.key, sort.dir))
  const sp = { sort, setSort }
  const cell = (ok, v, d = 2) => <td className={'num ind ' + (ok ? 'pass' : 'fail')}>{fmtNum(v, d)}</td>
  return <>
    <div className="toolbar">
      <Seg value={side} onChange={setManual} options={[{ value: 'bull', label: <>Bullish <span className="count">{n(true)}</span></>, tone: 'up' }, { value: 'bear', label: <>Bearish <span className="count">{n(false)}</span></>, tone: 'down' }]} />
      {!manual && <span className="muted small">follows Market Bias ({biasNote(live?.bias)})</span>}
      <label className="check-label">Show <select value={need} onChange={e => setNeed(Number(e.target.value))}>{[8, 7, 6].map(v => <option key={v} value={v}>{v === 8 ? 'all 8 checks' : `${v}+ of 8`}</option>)}</select></label>
      <CopyTv symbols={shown.map(r => r.symbol)} />
    </div>
    <p className="muted small qualify-line"><b className={bull ? 'up' : 'down'}>{shown.length}</b> F&amp;O stocks on <b>15-minute candles</b> with price {bull ? 'above' : 'below'} VWAP, EMA 5, EMA 9 and EMA 21, Supertrend {bull ? 'up' : 'down'}, {bull ? 'DI+ above DI−' : 'DI− above DI+'}, RSI {bull ? 'above 60' : 'below 40'} and ADX above 25{need < 8 ? ` (at least ${need} of the 8)` : ''}. Green = passed.</p>
    <div className="tbl-wrap panel trend-wrap">
      <table className="tbl trend-tbl pickable setup-tbl">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct_prev" {...sp} num />
          <VolTh sp={sp} />
          <SortTh label="Score" k="score" {...sp} num />
          <SortTh label="Since" k="since" {...sp} title="When the stock's current run of passing began (close time of the first 15-minute candle today)" />
          {T15_COLS.map(([l, k]) => <SortTh key={l} label={l} k={'t.' + k} {...sp} num />)}
          <SortTh label="ST" k="t.st" {...sp} num title="Supertrend" /><SortTh label="DI+" k="t.dip" {...sp} num /><SortTh label="DI−" k="t.dim" {...sp} num /><SortTh label="RSI" k="rsi" {...sp} num /><SortTh label="ADX" k="adx" {...sp} num /><Y52Th sp={sp} />
        </tr></thead>
        <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => onPick(r)} className={picked === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} />
          <td className={'num strong ' + (r.score === 8 ? (bull ? 'up' : 'down') : '')}>{r.score}/8</td>
          <td className="num">{r.since ? hhmmTo12(r.since) : '—'}</td>
          {T15_COLS.map(([, k], i) => <React.Fragment key={k}>{cell(r.res[i], r.t[k])}</React.Fragment>)}
          <td className={'num ind ' + (r.res[4] ? 'pass' : 'fail')}>{r.t.st_dir === 1 ? '▲' : r.t.st_dir === -1 ? '▼' : '—'} {fmtNum(r.t.st)}</td>
          {cell(r.res[5], r.t.dip, 1)}{cell(r.res[5], r.t.dim, 1)}{cell(r.res[6], r.t.rsi, 1)}{cell(r.res[7], r.t.adx, 1)}<Y52Td s={r} />
        </tr>)}</tbody>
      </table>
      {!shown.length && <Empty>No F&amp;O stock passes {need === 8 ? 'all 8' : `${need}+ of the 8`} {bull ? 'bullish' : 'bearish'} 15-minute checks right now.</Empty>}
    </div>
    <p className="muted small">15-minute candles from Yahoo Finance (the latest is still forming); VWAP from today’s candles; Supertrend (10, 3); RSI, ADX, DI+ / DI− (14, Wilder). Condition screen, not a buy / sell signal.</p>
  </>
}

// High Momentum (Chartink "High Momentum Stocks", F&O only): daily RSI above 50 and above each of the
// last 3 days, MACD line above its signal, CCI(20) above 0, close above SMA 200 and EMA 200, MFI(14) above 60.
// Chartink's "dividend > 0" needs company fundamentals the dashboard doesn't have, so it is left out.
// The user's version adds 15-minute candle conditions: the previous 15-min candle red, the current one green
// (high ≥ open, close ≥ open) and closing more than 1% above the previous 15-min close. Their screen also had
// "current close < current open", which contradicts "close ≥ open" (no stock could pass), so it is left out.
const MOM_CHECKS = [
  ['RSI', 'Daily RSI(14) above 50', d => gt(d.rsi, 50)],
  ['RSI rising', 'Daily RSI above each of the last 3 days', d => gt(d.rsi, d.rsi_max3)],
  ['MACD', 'MACD line (12, 26) above its 9-day signal', d => gt(d.macd, d.macd_sig)],
  ['CCI', 'CCI(20) above 0', d => gt(d.cci20, 0)],
  ['SMA 200', 'Close above its 200-day simple average', d => gt(d.close, d.sma200)],
  ['EMA 200', 'Close above its 200-day exponential average', d => gt(d.close, d.ema200)],
  ['MFI', 'Money Flow Index(14) above 60', d => gt(d.mfi14, 60)],
  ['15m high', 'Latest 15-min candle: high at or above its open', (d, t) => isNum(t?.high) && isNum(t?.open) && t.high >= t.open],
  ['15m green', 'Latest 15-min candle is green (close at or above its open)', (d, t) => isNum(t?.close) && isNum(t?.open) && t.close >= t.open],
  ['15m +1%', 'Latest 15-min close more than 1% above the previous 15-min close', (d, t) => isNum(t?.prev_close) && gt(t?.close, t.prev_close * 1.01)],
  ['Prev red', 'Previous 15-min candle was red (close below its open)', (d, t) => lt(t?.prev_close, t?.prev_open)],
]
const MOM_N = MOM_CHECKS.length

// Volume > 5 Days (Chartink): F&O stocks whose daily volume today is higher than each of the 5 sessions before.
// Today's volume is the NSE running total, so during market hours it is still growing.
// Momentum tab: members of NSE's Nifty200 Momentum 30 / Nifty500 Momentum 50 indices with today's move,
// as a heatmap (as on NSE's index heatmap) and a sortable table. Index members are the stocks NSE ranks
// highest on 6- and 12-month momentum; they change twice a year.
const MOM_IDX = [{ value: 'm30', label: 'Nifty200 Momentum 30' }, { value: 'm50', label: 'Nifty500 Momentum 50' }]
// NSE > Change in OI: NSE's own contract lists from its Change in OI page (top 25 contracts each, ranked by
// change in OI), keeping only stock options and stock futures - index contracts are left out.
const OI_LISTS = [
  { key: 'Rise-in-OI-Rise', label: 'Rise in OI and Rise in Price', tone: 'up', dir: 'desc', title: 'New positions opened and the contract price went up' },
  { key: 'Slide-in-OI-Rise', label: 'Slide in OI and Rise in Price', tone: 'up', dir: 'asc', title: 'Positions closed and the contract price went up' },
  { key: 'Rise-in-OI-Slide', label: 'Rise in OI and Slide in Price', tone: 'down', dir: 'desc', title: 'New positions opened and the contract price went down' },
  { key: 'Slide-in-OI-Slide', label: 'Slide in OI and Slide in Price', tone: 'down', dir: 'asc', title: 'Positions closed and the contract price went down' },
]
// Plain reading of one contract for its stock. Futures and calls move with the stock; a put's price
// (premium) moves against it, so a put reads the other way round. Rising OI = new money (strong),
// falling OI = people leaving (weak).
function oiReading(r) {
  if (!isNum(r.chg_oi) || !isNum(r.pct) || !r.chg_oi || !r.pct) return null
  const newMoney = r.chg_oi > 0, priceUp = r.pct > 0, put = r.opt === 'Put'
  const up = put ? !priceUp : priceUp
  const bet = put ? 'goes down' : 'goes up'  // what a put / call buyer is betting on
  const why = r.inst === 'OPTSTK'
    ? (newMoney ? (priceUp ? `more people betting it ${bet}` : `more people betting it will not ${bet.replace('goes', 'go')}`)
      : (priceUp ? `people betting it will not ${bet.replace('goes', 'go')} are giving up` : `people betting it ${bet} are giving up`))
    : (newMoney ? (priceUp ? 'new buyers joining' : 'new sellers joining') : (priceUp ? 'sellers giving up' : 'buyers giving up'))
  return { up, text: (up ? '▲ ' : '▼ ') + (newMoney ? 'Strong ' : 'Weak ') + (up ? 'up' : 'down'), why }
}
const INST = { OPTSTK: 'Stock Options', FUTSTK: 'Stock Futures' }
function OiChange({ topN, live, selected, bias, head }) {
  const topPass = topRows(useContext(TopMoversCtx).map, topN)  // own switch next to Clear filters, off at first
  const [listRaw, setListRaw] = useSessionState('oic.nselist', null)
  const [sortRaw, setSort] = useState(null)  // null = by % change in OI, the list's own direction
  const setList = k => { setListRaw(k); setSort(null) }
  const [search, setSearch] = useState('')
  const res = usePoll(() => api('/api/oi-change'), 60000, [])
  const d = res.data
  const sec = useMemo(() => Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s])), [live])
  const stockRows = k => (d?.contracts?.[k] || []).filter(r => INST[r.inst] && (!selected?.length || (sec[r.symbol]?.sectors || []).some(x => selected.includes(x))))
  // Auto pick (until one is picked by hand): the Market Bias side first (bearish: fresh selling, then buyers
  // leaving; bullish / neutral: fresh buying, then short covering), skipping any list with no stocks right now.
  const order = bias === 'BEARISH' ? ['Rise-in-OI-Slide', 'Slide-in-OI-Slide', 'Rise-in-OI-Rise', 'Slide-in-OI-Rise'] : ['Rise-in-OI-Rise', 'Slide-in-OI-Rise', 'Rise-in-OI-Slide', 'Slide-in-OI-Slide']
  const auto = order.find(k => topPass(stockRows(k)).length) || order[0]
  const L = OI_LISTS.find(l => l.key === listRaw) || OI_LISTS.find(l => l.key === auto)
  const sort = sortRaw || { key: 'pct_oi', dir: L.dir }
  const q = search.trim().toUpperCase()
  const shown = sortRows(topPass(stockRows(L.key)).filter(r => !q || r.symbol.includes(q)), sort.key, sort.dir, { strike: r => r.inst === 'OPTSTK' ? r.strike : null, read: r => { const x = oiReading(r); return x && (x.up ? 1 : -1) * (/Strong/.test(x.text) ? 2 : 1) } })
  const sp = { sort, setSort }
  const sg = v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—'
  return <>
    <div className="toolbar">
      {head}
      <Seg value={L.key} onChange={setList} options={OI_LISTS.map(l => ({ value: l.key, tone: l.tone, title: l.title, label: <>{l.label} <span className="count">{d ? topPass(stockRows(l.key)).length : ''}</span></> }))} />
      <CopyTv symbols={[...new Set(shown.map(r => r.symbol))]} />
      <input className="search" placeholder="Search symbol" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    {d && <p className="muted small qualify-line"><b>{shown.length}</b> stock contracts · {L.label} · NSE's list (top 25 contracts by change in OI), index contracts left out · open interest {d.date} vs {d.prev_date} · as of {d.timestamp}</p>}
    {!d ? <Empty>{res.error || 'Loading change in OI…'}</Empty> : <div className="tbl-wrap panel trend-wrap"><table className="tbl trend-tbl">
      <thead><tr>
        <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
        <SortTh label="Reading" k="read" {...sp} title="What this contract says about the stock: ▲ up or ▼ down; Strong = new money coming in, Weak = people leaving" />
        <SortTh label="Instrument" k="inst" {...sp} defaultDir="asc" />
        <SortTh label="Expiry" k="expiry" {...sp} defaultDir="asc" />
        <SortTh label="Strike" k="strike" {...sp} num />
        <SortTh label="Option type" k="opt" {...sp} defaultDir="asc" />
        <SortTh label={`OI (${d.date})`} k="oi" {...sp} num />
        <SortTh label={`OI (${d.prev_date})`} k="prev_oi" {...sp} num />
        <SortTh label="Chg in OI" k="chg_oi" {...sp} num />
        <SortTh label="% Chg in OI" k="pct_oi" {...sp} num />
        <MomTh sp={sp} />
        <SortTh label="LTP" k="ltp" {...sp} num />
        <SortTh label="Prev close" k="prev" {...sp} num />
        <SortTh label="Chg %" k="pct" {...sp} num />
          <VolTh sp={sp} mom={false} />
      <Y52Th sp={sp} note=" · of the stock itself (its live price), not of the option or future in the row" /></tr></thead>
      <tbody>{shown.map((r, i) => <tr key={r.symbol + r.inst + r.expiry + r.strike + r.opt + i}>
        <td>{sec[r.symbol] ? <StockLink symbol={r.symbol} company={sec[r.symbol].company} className="strong" /> : <b>{r.symbol}</b>}</td>
        <td>{(rd => rd ? <span className={'nse-read ' + (rd.up ? 'up' : 'down')}><b>{rd.text}</b> <span className="muted">· {rd.why}</span></span> : <span className="muted">—</span>)(oiReading(r))}</td>
        <td className="muted">{INST[r.inst]}</td>
        <td className="muted">{r.expiry}</td>
        <td className="num">{r.inst === 'OPTSTK' ? fmtNum(r.strike) : '—'}</td>
        <td>{r.opt === 'Call' || r.opt === 'Put' ? r.opt : '—'}</td>
        <td className="num">{isNum(r.oi) ? r.oi.toLocaleString('en-IN') : '—'}</td>
        <td className="num muted">{isNum(r.prev_oi) ? r.prev_oi.toLocaleString('en-IN') : '—'}</td>
        <td className={'num ' + (r.chg_oi > 0 ? 'up' : r.chg_oi < 0 ? 'down' : '')}>{isNum(r.chg_oi) ? (r.chg_oi > 0 ? '+' : '') + r.chg_oi.toLocaleString('en-IN') : '—'}</td>
        <td className={'num strong ' + (r.pct_oi > 0 ? 'up' : r.pct_oi < 0 ? 'down' : '')}>{sg(r.pct_oi)}</td>
        <MomTd symbol={r.symbol} />
        <td className="num strong">{fmtNum(r.ltp)}</td>
        <td className="num muted">{fmtNum(r.prev)}</td>
        <td className={'num ' + (r.pct > 0 ? 'up' : r.pct < 0 ? 'down' : '')}>{sg(r.pct)}</td>
          <VolTd symbol={r.symbol} mom={false} />
      <Y52Td s={sec[r.symbol] || { symbol: r.symbol }} ltp={sec[r.symbol]?.ltp} /></tr>)}</tbody></table>
      {!shown.length && <Empty>No stock option or stock future in NSE's top 25 for this list right now (the rest are index contracts).</Empty>}</div>}
    <p className="muted small">Exactly NSE's Change in OI list, stock contracts only. Each row is one contract. Reading = what it says about the stock: ▲ up or ▼ down; Strong = new money coming in (OI rising), Weak = people leaving (OI falling). For a put the price is the premium, which rises when the stock falls, so puts read the other way round. Rise in OI = new positions opened; Slide in OI = positions closed. Not a buy/sell signal.</p>
  </>
}

// NSE > Volume Gainers: NSE's volume gainers / spurts list (top 25 stocks whose volume today is many times
// their 1-week and 2-week average), with a plain reading from price + volume.
function volReading(r) {
  if (!isNum(r.pct) || !isNum(r.x1w)) return null
  const big = r.x1w >= 5 ? 'Huge' : r.x1w >= 2 ? 'Big' : 'More'
  if (r.x1w < 1) return { tone: 'muted', text: '◆ Not busy yet', why: 'less than one normal day of volume so far' }  // F&O only list
  if (Math.abs(r.pct) < 0.5) return { tone: 'amber', text: '◆ Busy but flat', why: `${big.toLowerCase()} trading, price hardly moved` }
  return r.pct > 0 ? { tone: 'up', text: `▲ ${big} buying`, why: 'lots of trading and the price went up' }
    : { tone: 'down', text: `▼ ${big} selling`, why: 'lots of trading and the price went down' }
}
function VolumeGainers({ topN, live, selected, bias, head, onPick, picked }) {
  // Own Top 10 / 20 switch (next to Clear filters), off at first: most volume gainers are not F&O stocks.
  const topPass = topRows(useContext(TopMoversCtx).map, topN)
  const [sort, setSort] = useState({ key: 'x1w', dir: 'desc' })
  const [search, setSearch] = useState('')
  const [dnR, setDnR] = useSessionState('volg.dnRange', ['', ''])  // between min and max %: size of today's move, up or down; Huge buying / selling picks the side
  const dr = rng(dnR)
  const [huge, setHuge] = useSessionState('volg.huge', 'all')  // all | up (Huge buying) | down (Huge selling), as in the Reading column
  const [foOnly, setFoOnly] = useSessionState('volg.fo', false)  // F&O only: ranks every F&O stock itself, as NSE's top 25 rarely has one
  // Huge = 5× or more; F&O stocks seldom get there, so with F&O only any stock past one normal day of volume counts
  const isHuge = (r, side) => (foOnly || r.x1w >= 5) && volReading(r)?.tone === side
  const res = usePoll(() => api('/api/volume-gainers'), 60000, [])
  const d = res.data
  const px = useMemo(() => Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s])), [live])
  const foAvg = usePoll(() => foOnly ? api('/api/fo-volume-avg') : Promise.resolve(null), 60000, [foOnly])
  const foRows = useMemo(() => Object.entries(foAvg.data || {}).flatMap(([symbol, [a1, a2]]) => {
    const s = px[symbol]
    return s && s.volume > 0 && a1 ? [{ symbol, company: s.company, volume: s.volume, avg1w: a1, x1w: s.volume / a1, avg2w: a2, x2w: a2 ? s.volume / a2 : null, ltp: s.ltp, pct: s.pct_prev, turnover: s.volume * s.ltp }] : []
  }).sort((a, b) => b.x1w - a.x1w), [foAvg.data, px])
  const rows = topPass((foOnly ? foRows : d?.rows || []).filter(r => !selected?.length || (px[r.symbol]?.sectors || []).some(x => selected.includes(x))))
  const q = search.trim().toUpperCase()
  const base = rows.filter(r => (!dr.on || (isNum(r.pct) && inR(Math.abs(r.pct), dr))) && (!q || r.symbol.includes(q) || (r.company || '').toUpperCase().includes(q))).slice(0, 25)  // NSE's list is 25 at most; F&O rows come busiest first
  const shown = sortRows(base.filter(r => huge === 'all' || isHuge(r, huge)), sort.key, sort.dir, { read: r => { const x = volReading(r); return x && (x.tone === 'up' ? r.x1w : x.tone === 'down' ? -r.x1w : 0) } })
  const nHuge = side => base.filter(r => isHuge(r, side)).length
  const sp = { sort, setSort }
  const sg = v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—'
  const xx = v => isNum(v) ? v.toFixed(2) + '×' : '—'
  return <>
    <div className="toolbar">
      {head}
      <Seg value={huge} onChange={setHuge} options={[{ value: 'all', label: `All ${base.length}` }, { value: 'up', label: `▲ ${foOnly ? 'Buying' : 'Huge buying'} ${nHuge('up')}`, tone: 'up' }, { value: 'down', label: `▼ ${foOnly ? 'Selling' : 'Huge selling'} ${nHuge('down')}`, tone: 'down' }]} />
      <label className="check-label" title="Rank only F&O stocks: the 25 busiest compared with their own 1-week average"><input type="checkbox" checked={foOnly} onChange={e => setFoOnly(e.target.checked)} /> F&amp;O only</label>
      <PctBox r={dnR} set={setDnR} label={huge === 'up' ? 'Up' : huge === 'down' ? 'Down' : 'Up or down'} title="Show only stocks whose Chg % is between these two numbers (either box empty = no limit on that side)" />
      <CopyTv symbols={shown.map(r => r.symbol)} />
      <input className="search" placeholder="Search symbol" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    {d && foOnly && <p className="muted small qualify-line"><b>{shown.length}</b> F&amp;O stocks, from the 25 busiest (today's volume so far vs the full-day 1-week and 2-week average){live?.source_ts ? ' · as of ' + istTime(live.source_ts) : ''}</p>}
    {d && !foOnly && <p className="muted small qualify-line"><b>{shown.length}</b> stocks from NSE's top 25 volume gainers (ETFs and funds left out; today's volume vs the 1-week and 2-week average) · as of {d.timestamp}</p>}
    {!d || (foOnly && !foRows.length) ? <Empty>{(foOnly ? foAvg.error : res.error) || 'Loading volume gainers…'}</Empty> : <div className="tbl-wrap panel trend-wrap"><table className="tbl trend-tbl pickable">
      <thead><tr>
        <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
        <SortTh label="Reading" k="read" {...sp} title="What the volume and price say: ▲ buying (price up), ▼ selling (price down); Huge = 5× normal or more, Big = 2× or more" />
        <SortTh label="Volume" k="volume" {...sp} num title="Shares traded today" />
        <SortTh label="1W avg vol" k="avg1w" {...sp} num />
        <SortTh label="Vol vs 5D" k="x1w" {...sp} num title="Today's volume ÷ the 1-week (5-day) average, from NSE" /><MomTh sp={sp} />
        <SortTh label="2W avg vol" k="avg2w" {...sp} num />
        <SortTh label="× 2W" k="x2w" {...sp} num title="Today's volume ÷ the 2-week average" />
        <SortTh label="LTP" k="ltp" {...sp} num />
        <SortTh label="Chg %" k="pct" {...sp} num />
        <SortTh label="Turnover ₹ Cr" k="turnover" {...sp} num />
      <Y52Th sp={sp} /></tr></thead>
      <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => onPick(px[r.symbol] || r)} className={picked === r.symbol ? 'active' : undefined}>
        <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
        <td>{(rd => rd ? <span className={'nse-read ' + rd.tone}><b>{rd.text}</b> <span className="muted">· {rd.why}</span></span> : <span className="muted">—</span>)(volReading(r))}</td>
        <td className="num strong">{fmtVol(r.volume)}</td>
        <td className="num muted">{fmtVol(r.avg1w)}</td>
        <td className="num strong up">{xx(r.x1w)}</td><MomTd symbol={r.symbol} />
        <td className="num muted">{fmtVol(r.avg2w)}</td>
        <td className="num">{xx(r.x2w)}</td>
        <td className="num">{fmtNum(r.ltp)}</td>
        <td className={'num ' + (r.pct > 0 ? 'up' : r.pct < 0 ? 'down' : '')}>{sg(r.pct)}</td>
        <td className="num muted">{isNum(r.turnover) ? (r.turnover / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—'}</td>
      <Y52Td s={r} /></tr>)}</tbody></table>
      {!shown.length && <Empty>No stock matches these filters.</Empty>}</div>}
    <p className="muted small">Same list as NSE's Volume Gainers / Spurts page: stocks only (any NSE stock, not only F&amp;O; ETFs and funds left out) trading many times their normal volume. Big volume means big players are active; the price move shows which side won today. A screen, not a buy/sell signal.</p>
  </>
}

// NSE > Gainers / Losers: NSE's top gainers and losers page, one list per group (Nifty 50, Bank Nifty, Nifty
// Next 50, securities above / below Rs 20, F&O, all), with a plain reading of where the price sits.
function glReading(r) {
  if (!isNum(r.pct)) return null
  const up = r.pct > 0, a = Math.abs(r.pct)
  const size = a >= 5 ? 'Big' : a >= 2 ? 'Good' : 'Small'
  const where = isNum(r.off_high) && r.off_high <= 3 ? 'close to its 1-year high' : isNum(r.off_low) && Math.abs(r.off_low) <= 3 ? 'close to its 1-year low'
    : r.high > r.low && isNum(r.ltp) ? (r.ltp >= r.high - (r.high - r.low) * 0.25 ? 'trading near the day high' : r.ltp <= r.low + (r.high - r.low) * 0.25 ? 'trading near the day low' : 'in the middle of the day range') : ''
  return { up, text: `${up ? '▲' : '▼'} ${size} ${up ? 'rise' : 'fall'}`, why: where }
}
function GainersLosers({ live, selected, bias, head, onPick, picked }) {
  const topPass = useTopPass()
  const [manual, setManual] = useSessionState('gl.sideManual', null)
  const side = manual || (bias === 'BEARISH' ? 'losers' : 'gainers')
  const [grp, setGrp] = useSessionState('gl.group', 'FOSec')
  const [sort, setSort] = useState(null)
  const [search, setSearch] = useState('')
  const res = usePoll(() => api('/api/gainers-losers'), 60000, [])
  const d = res.data
  const px = useMemo(() => Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s])), [live])
  const list = k => topPass((d?.[side]?.[k] || []).filter(r => !selected?.length || (px[r.symbol]?.sectors || []).some(x => selected.includes(x))))
  const q = search.trim().toUpperCase()
  const srt = sort || { key: 'volume', dir: 'desc' }  // most traded first
  const shown = sortRows(list(grp).filter(r => !q || r.symbol.includes(q)), srt.key, srt.dir, { read: r => r.pct, off_high: r => isNum(r.off_high) ? -r.off_high : null })  // shown with a minus sign
  const sp = { sort: srt, setSort }
  const sg = v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—'
  return <>
    <div className="toolbar">
      {head}
      <Seg value={side} onChange={v => { setManual(v); setSort(null) }} options={[{ value: 'gainers', label: 'Gainers', tone: 'up' }, { value: 'losers', label: 'Losers', tone: 'down' }]} />
      <select className="search" value={grp} onChange={e => setGrp(e.target.value)} aria-label="Group">
        {(d?.groups || [['FOSec', 'F&O Securities']]).map(([k, l]) => <option key={k} value={k}>{l.replace('Rs', '₹')}{d ? ` (${list(k).length})` : ''}</option>)}</select>
      <CopyTv symbols={shown.map(r => r.symbol)} />
      <input className="search" placeholder="Search symbol" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    {d && <p className="muted small qualify-line"><b>{shown.length}</b> top {side} · {((d.groups || []).find(([k]) => k === grp) || [, grp])[1].replace('Rs', '₹')} · NSE, as of {d.timestamp}</p>}
    {!d ? <Empty>{res.error || 'Loading gainers and losers…'}</Empty> : <div className="tbl-wrap panel trend-wrap"><table className="tbl trend-tbl pickable">
      <thead><tr>
        <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
        <SortTh label="Reading" k="read" {...sp} title="How big the move is (Big = 5% or more, Good = 2% or more) and where the price sits" />
        <SortTh label="Open" k="open" {...sp} num />
        <SortTh label="High" k="high" {...sp} num />
        <SortTh label="Low" k="low" {...sp} num />
        <SortTh label="Prev close" k="prev" {...sp} num />
        <SortTh label="LTP" k="ltp" {...sp} num />
        <SortTh label="Chg %" k="pct" {...sp} num />
          <VolTh sp={sp} />
        <SortTh label="Volume" k="volume" {...sp} num />
        <SortTh label="Turnover ₹ Cr" k="turnover" {...sp} num />
        <SortTh label="From 1Y high" k="off_high" {...sp} num title="How far the price is below its 52-week high" />
      <Y52Th sp={sp} /></tr></thead>
      <tbody>{shown.map(r => <tr key={r.symbol + r.series} onClick={() => onPick(px[r.symbol] || r)} className={picked === r.symbol ? 'active' : undefined}>
        <td><StockLink symbol={r.symbol} company={px[r.symbol]?.company} className="strong" /><TopTag symbol={r.symbol} /></td>
        <td>{(rd => rd ? <span className={'nse-read ' + (rd.up ? 'up' : 'down')}><b>{rd.text}</b>{rd.why && <span className="muted"> · {rd.why}</span>}</span> : <span className="muted">—</span>)(glReading(r))}</td>
        <td className="num muted">{fmtNum(r.open)}</td>
        <td className="num muted">{fmtNum(r.high)}</td>
        <td className="num muted">{fmtNum(r.low)}</td>
        <td className="num muted">{fmtNum(r.prev)}</td>
        <td className="num strong">{fmtNum(r.ltp)}</td>
        <td className={'num strong ' + (r.pct > 0 ? 'up' : r.pct < 0 ? 'down' : '')}>{sg(r.pct)}</td>
          <VolTd symbol={r.symbol} />
        <td className="num">{fmtVol(r.volume)}</td>
        <td className="num muted">{isNum(r.turnover) ? (r.turnover / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—'}</td>
        <td className="num muted">{isNum(r.off_high) ? '−' + Math.abs(r.off_high).toFixed(1) + '%' : '—'}</td>
      <Y52Td s={r} /></tr>)}</tbody></table>
      {!shown.length && <Empty>No stock matches these filters.</Empty>}</div>}
    <p className="muted small">Same lists as NSE's Top Gainers / Losers page. Pick the group in the drop-down (F&amp;O Securities first). A list of today's biggest moves, not a buy/sell signal.</p>
  </>
}

// NSE > IPO: NSE's IPO tracker - IPOs listed this year (mainboard and SME) with listing-day move and the
// gain / loss from the issue price now, plus a plain reading.
function ipoReading(r) {
  if (!isNum(r.gain_pct)) return null
  const up = r.gain_pct >= 0, a = Math.abs(r.gain_pct)
  const size = a >= 50 ? 'Huge' : a >= 20 ? 'Big' : a >= 5 ? 'Some' : 'Small'
  const listing = isNum(r.list_pct) ? (r.list_pct > 0 ? `opened ${r.list_pct.toFixed(0)}% up on day one` : r.list_pct < 0 ? `fell ${Math.abs(r.list_pct).toFixed(0)}% on day one` : 'flat on day one') : 'just listed'
  return { up, text: `${up ? '▲' : '▼'} ${size} ${up ? 'gain' : 'loss'} for IPO buyers`, why: listing }
}
const IPO_BOARDS = [{ value: 'MAINBOARD', label: 'Mainboard' }, { value: 'SME', label: 'SME' }, { value: 'all', label: 'All' }]
function IpoTracker({ live, selected, head, onPick, picked }) {
  const [board, setBoard] = useSessionState('ipot.board', 'MAINBOARD')
  const [pl, setPl] = useSessionState('ipot.pl', 'gain')  // opens on IPOs trading above their issue price (as NSE's IPO in Gain)
  const [sort, setSort] = useState({ key: 'gain_pct', dir: 'desc' })
  const [search, setSearch] = useState('')
  const res = usePoll(() => api('/api/ipo-tracker'), 300000, [])
  const d = res.data
  const px = useMemo(() => Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s])), [live])
  const rows = ((d?.rows || []).filter(r => (board === 'all' || r.board === board) && (!selected?.length || (px[r.symbol]?.sectors || []).some(x => selected.includes(x)))))
  const q = search.trim().toUpperCase()
  const inPl = (r, k) => k === 'all' || (k === 'gain' ? r.gain_pct >= 0 : r.gain_pct < 0)
  const shown = sortRows(rows.filter(r => inPl(r, pl) && (!q || r.symbol.includes(q) || (r.company || '').toUpperCase().includes(q))), sort.key, sort.dir, { read: r => r.gain_pct })
  const sp = { sort, setSort }
  const sg = v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—'
  const dt = v => v ? new Date(v + 'T12:00:00+05:30').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
  return <>
    <div className="toolbar">
      {head}
      <Seg value={board} onChange={setBoard} options={IPO_BOARDS} />
      <Seg value={pl} onChange={setPl} options={[{ value: 'all', label: <>All <span className="count">{d ? rows.length : ''}</span></> },
        { value: 'gain', label: <>Above issue price <span className="count">{d ? rows.filter(r => inPl(r, 'gain')).length : ''}</span></>, tone: 'up' },
        { value: 'loss', label: <>Below issue price <span className="count">{d ? rows.filter(r => inPl(r, 'loss')).length : ''}</span></>, tone: 'down' }]} />
      <CopyTv symbols={shown.map(r => r.symbol)} />
      <input className="search" placeholder="Search symbol or company" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    {d && <p className="muted small qualify-line"><b>{shown.length}</b> IPOs from about the last year{pl === 'gain' ? ' trading above their issue price' : pl === 'loss' ? ' trading below their issue price' : ''} · biggest gain first · NSE IPO tracker</p>}
    {!d ? <Empty>{res.error || 'Loading IPO tracker…'}</Empty> : <div className="tbl-wrap panel trend-wrap"><table className="tbl trend-tbl pickable">
      <thead><tr>
        <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
        <SortTh label="Reading" k="read" {...sp} title="Is someone who bought in the IPO up or down now? Huge = 50% or more, Big = 20%+, Some = 5%+" />
        <SortTh label="Listed on" k="listed" {...sp} />
        <SortTh label="Board" k="board" {...sp} defaultDir="asc" />
        <SortTh label="Issue price" k="issue" {...sp} num />
        <SortTh label="Listing day close" k="list_close" {...sp} num />
        <SortTh label="Listing day %" k="list_pct" {...sp} num title="Listing-day close vs the issue price" />
        <SortTh label="LTP" k="ltp" {...sp} num />
        <VolTh sp={sp} mom={false} />
        <SortTh label="Gain / loss" k="gain" {...sp} num title="LTP minus the issue price, per share" />
        <SortTh label="% vs issue" k="gain_pct" {...sp} num />
      <Y52Th sp={sp} note=" · for a stock listed less than a year ago: the high / low since listing" /></tr></thead>
      <tbody>{shown.map(r => <tr key={r.symbol + r.listed} onClick={() => onPick(px[r.symbol] || r)} className={picked === r.symbol ? 'active' : undefined}>
        <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
        <td>{(rd => rd ? <span className={'nse-read ' + (rd.up ? 'up' : 'down')}><b>{rd.text}</b> <span className="muted">· {rd.why}</span></span> : <span className="muted">—</span>)(ipoReading(r))}</td>
        <td className="muted">{dt(r.listed)}</td>
        <td className="muted">{r.board === 'MAINBOARD' ? 'Mainboard' : r.board}</td>
        <td className="num">{fmtNum(r.issue)}</td>
        <td className="num muted">{fmtNum(r.list_close)}</td>
        <td className={'num ' + (r.list_pct > 0 ? 'up' : r.list_pct < 0 ? 'down' : '')}>{sg(r.list_pct)}</td>
        <td className="num strong">{fmtNum(r.ltp)}</td>
        <VolTd symbol={r.symbol} mom={false} />
        <td className={'num ' + (r.gain > 0 ? 'up' : r.gain < 0 ? 'down' : '')}>{isNum(r.gain) ? (r.gain > 0 ? '+' : '') + fmtNum(r.gain) : '—'}</td>
        <td className={'num strong ' + (r.gain_pct > 0 ? 'up' : r.gain_pct < 0 ? 'down' : '')}>{sg(r.gain_pct)}</td>
      <Y52Td s={px[r.symbol] || r} ltp={r.ltp} /></tr>)}</tbody></table>
      {!shown.length && <Empty>No IPO matches these filters.</Empty>}</div>}
    <p className="muted small">Same data as NSE's IPO tracker (gain from issue price). SME IPOs are small companies with thin trading. Past listing gains, not a buy/sell signal.</p>
  </>
}

// My Watchlist: the user pastes symbols (NSE:SWIGGY,NSE:TVSMOTOR or SWIGGY, TVSMOTOR) and sees EMA 5 / 9 / 21
// crossovers for just those stocks. The list is kept in this browser.
const WATCH_TF = [{ value: '5m', label: '5 Min' }, { value: '15m', label: '15 Min' }, { value: '30m', label: '30 Min' }, { value: '45m', label: '45 Min' }, { value: '1h', label: '1 Hour' }, { value: '1d', label: 'Daily' }]
const FRESH = 3  // a cross in the last 3 candles counts as fresh
function watchRead(r) {
  if (!r || r.error) return null
  const pb = r.pullback
  if (pb && pb.state === 'bounced' && pb.ago < FRESH) return pb.dir === 'up'
    ? { tone: 'up', text: '↩️▲ Pullback bounce', why: `crossed up, dipped back to ${pb.touch_ema}, now bouncing up` }
    : { tone: 'down', text: '↩️▼ Pullback bounce', why: `crossed down, rose back to ${pb.touch_ema}, now falling again` }
  if (pb && pb.state === 'pullback' && pb.ago < FRESH) return pb.dir === 'up'
    ? { tone: 'up', text: '↩️ Pulling back', why: `crossed up, now dipping to ${pb.touch_ema}: watch for a bounce` }
    : { tone: 'down', text: '↩️ Pulling back', why: `crossed down, now rising to ${pb.touch_ema}: watch for a turn down` }
  const fresh = [r.x59, r.x921, r.x521].filter(x => x && x.ago < FRESH)
  const ups = fresh.filter(x => x.dir === 'up').length, downs = fresh.filter(x => x.dir === 'down').length
  if (ups && r.stack === 'bull') return { tone: 'up', text: '▲ Fresh bullish crossover', why: 'just crossed up and all three averages now point up (5 > 9 > 21)' }
  if (downs && r.stack === 'bear') return { tone: 'down', text: '▼ Fresh bearish crossover', why: 'just crossed down and all three averages now point down (5 < 9 < 21)' }
  if (ups) return { tone: 'up', text: '▲ Crossing up', why: 'a short average just crossed above a longer one; not all three agree yet' }
  if (downs) return { tone: 'down', text: '▼ Crossing down', why: 'a short average just crossed below a longer one; not all three agree yet' }
  if (r.stack === 'bull') return { tone: 'up', text: '▲ Uptrend', why: '5 > 9 > 21, no new cross' }
  if (r.stack === 'bear') return { tone: 'down', text: '▼ Downtrend', why: '5 < 9 < 21, no new cross' }
  return { tone: 'amber', text: '◆ Mixed', why: 'the averages are tangled: no clear direction' }
}
function XCell({ x }) {
  if (!x) return <td className="muted">—</td>
  return <td className={x.dir === 'up' ? 'up' : 'down'} title={`Crossed ${x.dir} on the candle of ${x.time} (${x.ago} candles ago)`}>
    <b>{x.dir === 'up' ? '▲ Up' : '▼ Down'}</b> {x.time}<div className={'small ' + (x.ago < FRESH ? 'strong' : 'muted')}>{x.ago === 0 ? 'this candle' : x.ago + ' candles ago'}</div></td>
}
const crossAt = k => r => r[k]?.ago  // newest cross first
const PB_WORD = { waiting: 'No pullback yet', pullback: 'Pulling back', bounced: 'Bounced', failed: 'Failed' }
function PbCell({ p }) {
  if (!p) return <td className="muted">—</td>
  const tone = p.state === 'failed' ? 'muted' : p.dir === 'up' ? 'up' : 'down'
  const detail = p.state === 'bounced' ? `touched ${p.touch_ema} ${p.touch}, bounced ${p.bounce}` : p.state === 'pullback' ? `touching ${p.touch_ema} ${p.touch}`
    : p.state === 'failed' ? `closed beyond EMA 21 ${p.failed}` : `since the ${p.dir === 'up' ? 'up' : 'down'} cross ${p.cross}`
  return <td className={tone} title={`EMA 9/21 crossed ${p.dir} ${p.cross}. ${detail}`}><b>{p.dir === 'up' ? '▲' : '▼'} {PB_WORD[p.state]}</b>
    <div className={'small ' + ((p.state === 'bounced' || p.state === 'pullback') && p.ago < FRESH ? 'strong' : 'muted')}>{detail}</div></td>
}
function MyWatchlist({ topN, live, onPick, picked }) {
  const [text, setText] = usePersistentState('watch.list', '')
  const [draft, setDraft] = useState(text)
  const [tf, setTf] = usePersistentState('watch.tf', '15m')
  const [freshOnly, setFreshOnly] = useSessionState('watch.fresh', false)
  const [pbOnly, setPbOnly] = useSessionState('watch.pb', false)  // crossover + pullback only
  // Bullish / Bearish follows Market Bias (All when Neutral) until picked by hand
  const [sideManual, setSide] = useSessionState('watch.sideManual', null)
  const bias = live?.bias?.label
  const side = sideManual || (bias === 'BULLISH' ? 'up' : bias === 'BEARISH' ? 'down' : 'all')
  const [sort, setSort] = useState({ key: 'order', dir: 'asc' })
  const topPass = topRows(useContext(TopMoversCtx).map, topN)
  const res = usePoll(() => (text.trim() ? api(`/api/ema-watch?tf=${tf}&symbols=${encodeURIComponent(text)}`) : Promise.resolve({ rows: [] })).then(x => ({ ...x, _for: tf + '|' + text })), 60000, [text, tf])
  const d = res.data?._for === tf + '|' + text ? res.data : null  // ignore the previous list's data while the new one loads
  const px = useMemo(() => Object.fromEntries((live?.stocks || []).map(s => [s.nse || s.symbol, s])), [live])
  const rows = (d?.rows || []).map((r, i) => ({ ...r, order: i, read: watchRead(r), symbol: r.nse || r.symbol, pct: px[r.nse || r.symbol]?.pct_prev,
    fresh: [r.x59, r.x921, r.x521].some(x => x && x.ago < FRESH),
    pb: !!r.pullback && (r.pullback.state === 'bounced' || r.pullback.state === 'pullback') && r.pullback.ago < FRESH }))
  const shown = sortRows(topPass(rows.filter(r => (!freshOnly || r.fresh) && (!pbOnly || r.pb) && (side === 'all' || r.read?.tone === side))), sort.key, sort.dir, { read: r => r.read && ({ up: 1, down: -1 }[r.read.tone] ?? 0), x59: crossAt('x59'), x921: crossAt('x921'), x521: crossAt('x521'), pull: r => r.pullback && PB_WORD[r.pullback.state] })
  const sp = { sort, setSort }
  const n = k => rows.filter(r => r.read?.tone === k).length
  return <>
    <div className="watch-input panel">
      <label className="small strong" htmlFor="watch-ta">Paste your stocks (TradingView list or names, separated by commas or spaces)</label>
      <textarea id="watch-ta" className="search" rows={2} value={draft} onChange={e => setDraft(e.target.value)} placeholder="NSE:SWIGGY,NSE:CROMPTON,NSE:TVSMOTOR  or  ONGC, INFY, CDSL" />
      <div className="toolbar">
        <button className="btn sm" onClick={() => setText(draft)} disabled={draft === text}>Check these stocks</button>
        {text && <button className="btn sm" onClick={() => { setDraft(''); setText('') }}>Clear list</button>}
        <Seg value={side} onChange={setSide} options={[{ value: 'all', label: <>All <span className="count">{d ? rows.length : ''}</span></> },
          { value: 'up', label: <>Bullish <span className="count">{d ? rows.filter(r => r.read?.tone === 'up').length : ''}</span></>, tone: 'up' },
          { value: 'down', label: <>Bearish <span className="count">{d ? rows.filter(r => r.read?.tone === 'down').length : ''}</span></>, tone: 'down' }]} />
        <Seg value={tf} onChange={setTf} options={WATCH_TF} />
        <label className="check-label"><input type="checkbox" checked={freshOnly} onChange={e => setFreshOnly(e.target.checked)} />Only fresh crossovers (last {FRESH} candles)</label>
        <label className="check-label" title="After the EMA 9 / 21 cross, price came back to EMA 9 or 21 and is bouncing (or touching it now), in the last 3 candles"><input type="checkbox" checked={pbOnly} onChange={e => setPbOnly(e.target.checked)} />Only crossover + pullback</label>
        <CopyTv symbols={shown.filter(r => !r.error).map(r => r.symbol)} />
      </div>
    </div>
    {!text.trim() ? <Empty>Paste your stock list above and press “Check these stocks”. It is saved in this browser.</Empty>
      : !d ? <Empty>{res.error || 'Loading candles…'}</Empty> : <>
      <p className="muted small qualify-line"><b>{shown.length}</b> of {rows.length} stocks · EMA 5 / 9 / 21 on {WATCH_TF.find(x => x.value === d.tf)?.label} candles (Yahoo) · <b className="up">{n('up')}</b> up · <b className="down">{n('down')}</b> down · <b className="amber">{n('amber')}</b> mixed · refreshes every minute</p>
      <div className="tbl-wrap panel trend-wrap"><table className="tbl trend-tbl pickable">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="Reading" k="read" {...sp} />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct" {...sp} num />
          <VolTh sp={sp} />
          <SortTh label="EMA 5" k="ema5" {...sp} num />
          <SortTh label="EMA 9" k="ema9" {...sp} num />
          <SortTh label="EMA 21" k="ema21" {...sp} num />
          <SortTh label="5 × 9 cross" k="x59" {...sp} defaultDir="asc" title="Latest cross of EMA 5 and EMA 9" />
          <SortTh label="9 × 21 cross" k="x921" {...sp} defaultDir="asc" title="Latest cross of EMA 9 and EMA 21" />
          <SortTh label="5 × 21 cross" k="x521" {...sp} defaultDir="asc" title="Latest cross of EMA 5 and EMA 21" />
          <SortTh label="Pullback" k="pull" {...sp} defaultDir="asc" title="After the latest EMA 9 / 21 cross: did price come back to EMA 9 or 21 and bounce?" />
        <Y52Th sp={sp} /></tr></thead>
        <tbody>{shown.map(r => r.error ? <tr key={r.symbol}><td className="strong">{r.symbol}</td><td colSpan={15} className="muted">Not found on NSE (check the spelling)</td></tr>
          : <tr key={r.symbol} onClick={() => px[r.symbol] && onPick(px[r.symbol])} className={picked === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={px[r.symbol]?.company} className="strong" /><TopTag symbol={r.symbol} /></td>
          <td>{r.read && <span className={'nse-read ' + r.read.tone}><b>{r.read.text}</b> <span className="muted">· {r.read.why}</span></span>}</td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct > 0 ? 'up' : r.pct < 0 ? 'down' : '')}>{isNum(r.pct) ? (r.pct > 0 ? '+' : '') + r.pct.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} />
          <td className="num">{fmtNum(r.ema5)}</td><td className="num">{fmtNum(r.ema9)}</td><td className="num">{fmtNum(r.ema21)}</td>
          <XCell x={r.x59} /><XCell x={r.x921} /><XCell x={r.x521} /><PbCell p={r.pullback} />
        <Y52Td s={r} /></tr>)}</tbody></table>
        {!shown.length && <Empty>No stock in your list matches this view right now.</Empty>}</div></>}
    <p className="muted small">EMA 5 crossing above EMA 9 is the earliest sign of a turn up; EMA 9 above EMA 21 confirms it; all three stacked (5 &gt; 9 &gt; 21) = uptrend (the reverse for down). The latest candle is still forming in market hours. Not a buy/sell signal.</p>
  </>
}

// Premium Breakout: the "options premium breakout (GTT)" rules tracked on Nifty / Bank Nifty. Snapshots at 09:20,
// 09:30 and every 15 minutes pick a CE and a PE (premium Rs 50-100, highest OI), set trigger = premium x 2 (+100%),
// targets +10 / +20 and a reference stop -10, then follow the live premium.
const PBO_ST = {
  waiting: ['Waiting for trigger', 'muted'], triggered: ['Triggered: rule entry', 'up strong'], t1: ['Target 1 hit', 'up strong'],
  t2: ['Target 2 hit', 'up strong'], stopped: ['Back to reference stop', 'down strong'], cancelled: ['Cancel: other side triggered first', 'muted'],
}
// BTST (overnight) rules on Nifty: 09:20 mark a CE and a PE nearest Rs 62.50 (Rs 50-75), first to +50% is the entry,
// stop = half, no target, exit 09:25 next trading day. Shows today's setup and the past days' results.
const BTST_ST = {
  waiting: ['Waiting for +50%', 'muted'], holding: ['Holding overnight', 'up strong'], exited: ['Exited 09:25', 'strong'],
  stopped: ['Stopped (half)', 'down strong'], no_trade: ['No trade: neither side reached +50%', 'muted'], skipped: ['Skipped: no option in ₹50–75', 'muted'],
}
const fmtDay = d => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
function Btst() {
  const res = usePoll(() => api('/api/btst'), 30000, [])
  const d = res.data, sp = useSort('day')
  const today = d?.rows.find(r => r.day === d.today)
  const st = d?.stats
  const leg = (r, k) => {
    const x = r[k]
    if (!x) return <tr key={k}><td className={k === 'ce' ? 'up' : 'down'}>{k.toUpperCase()}</td><td colSpan={7} className="muted">No option priced ₹50–75 at 09:20: side skipped</td></tr>
    return <tr key={k} className={r.side === k ? 'pbo-first' : undefined}>
      <td className={k === 'ce' ? 'up' : 'down'}><b>{fmtNum(x.strike, 0)} {k.toUpperCase()}</b></td>
      <td className="num">{fmtNum(x.mark)}</td><td className="num strong">{fmtNum(x.alert)}</td>
      <td className="num">{fmtNum(x.mark * 2)}{x.high >= x.mark * 2 && <div className="up small">✓ reached</div>}</td>
      <td className="num">{r.side === k ? fmtNum(r.stop) : '—'}</td>
      <td className="num">{fmtNum(x.last)}<div className="muted small">high {fmtNum(x.high)}</div></td>
      <td className="num">{isNum(x.last) && isNum(x.alert) ? (r.side === k ? <Pct v={(x.last - r.entry) / r.entry * 100} /> : <span className="muted">{((x.last / x.mark - 1) * 100).toFixed(1)}% of +50%</span>) : '—'}</td>
      <td className={x.status === 'entered' ? 'up strong' : 'muted'}>{x.status === 'entered' ? `Entered ${r.entry_at}` : x.status === 'dropped' ? 'Dropped: other side first' : 'Waiting'}</td>
    </tr>
  }
  return <>
    <div className="pbo-rules panel">
      <b>BTST rules tracked (Nifty)</b>: at <b>09:20</b> mark one Call and one Put priced nearest <b>₹62.50</b> (between ₹50 and ₹75; on expiry day, next week's expiry).
      Alert = marked price × 1.5 (+50%). <b>Whichever side reaches +50% first is the rule's entry</b>; the other side is dropped, one entry a day.
      Stop = half of the entry price, no target. <b>Exit at 09:25 the next trading day</b>, profit or loss. Turn on 🔔 Alerts → Premium Breakout for the mark, entry, stop and exit on your phone.
      <div className="muted small">An overnight gap can open below the stop (then the exit is at the open price). Many small losses are part of these rules; a few big nights carry them. A rule tracker, not a recommendation: paper-trade first.</div>
    </div>
    {!d ? <Empty>{res.error || 'Loading…'}</Empty> : <>
      {st.trades > 0 && <p className="muted small qualify-line">Tracked so far: <b>{st.trades}</b> trades · <b className="up">{st.wins}</b> up / <b className="down">{st.trades - st.wins}</b> down · average <Pct v={st.avg_pct} /> · best <Pct v={st.best} /> · worst <Pct v={st.worst} /> · {st.no_trade} days with no trade</p>}
      {today ? <div className="tbl-wrap panel trend-wrap pbo-snap">
        <div className="pbo-head"><b>Today · marked {today.marked_at}</b> <span className="muted small">{today.expiry.slice(0, 6)} expiry · spot {fmtNum(today.spot, 0)}</span>{' '}
          <span className={(BTST_ST[today.status] || [])[1]}>· {(BTST_ST[today.status] || [today.status])[0]}{today.entry_at ? ` (entry ₹${fmtNum(today.entry)} at ${today.entry_at})` : ''}</span></div>
        <table className="tbl trend-tbl">
          <thead><tr><th>Option</th><th className="num">09:20 price</th><th className="num" title="Marked price × 1.5">Alert (+50%)</th><th className="num" title="Marked price × 2: the premium doubled. For reference only; the rule's entry stays at +50%">+100%</th><th className="num" title="Half the entry price">Stop</th><th className="num">Now</th><th className="num">Move</th><th>Status</th></tr></thead>
          <tbody>{leg(today, 'ce')}{leg(today, 'pe')}</tbody>
        </table></div> : <Empty>Today's options are marked at 09:20 during market hours.</Empty>}
      {d.rows.filter(r => r.day !== d.today).length > 0 && <div className="tbl-wrap panel trend-wrap">
        <div className="pbo-head"><b>Past days</b></div>
        <table className="tbl trend-tbl">
          <thead><tr><SortTh label="Day" k="day" {...sp} /><SortTh label="Option entered" k="opt" {...sp} /><SortTh label="Entry" k="entry" {...sp} num /><SortTh label="Stop" k="stop" {...sp} num /><SortTh label="Exit" k="exit" {...sp} num /><SortTh label="Exit time" k="exit_at" {...sp} /><SortTh label="Result" k="pnl_pct" {...sp} num /><SortTh label="Status" k="state" {...sp} defaultDir="asc" /></tr></thead>
          <tbody>{sortRows(d.rows.filter(r => r.day !== d.today), sp.sort.key, sp.sort.dir, { opt: r => r.side && r[r.side]?.strike, state: r => (BTST_ST[r.status] || [r.status])[0] }).map(r => { const x = r.side && r[r.side], [txt, tone] = BTST_ST[r.status] || [r.status, '']
            return <tr key={r.day}><td className="strong">{fmtDay(r.day)}</td>
              <td>{x ? <span className={r.side === 'ce' ? 'up' : 'down'}><b>{fmtNum(x.strike, 0)} {r.side.toUpperCase()}</b> <span className="muted small">{r.expiry.slice(0, 6)} · {r.entry_at}</span></span> : '—'}</td>
              <td className="num">{fmtNum(r.entry)}</td><td className="num muted">{fmtNum(r.stop)}</td><td className="num">{fmtNum(r.exit)}</td>
              <td className="muted small">{r.exit_at || '—'}{r.gap ? ' · gap' : ''}</td>
              <td className="num">{isNum(r.pnl_pct) ? <Pct v={r.pnl_pct} /> : '—'}</td><td className={tone}>{txt}</td></tr> })}</tbody>
        </table></div>}
    </>}
  </>
}

// 9:45 Break (selling) on Nifty: 9:15-9:45 range, 3-minute close outside, then that candle's high / low breaks: the rule
// sells the ATM put (up) or call (down) with a hedge 200 points out. Target 30, stop 50 premium points, or 15:15.
const B945_ST = { open: ['Open', 'strong'], target: ['Target hit (30 points)', 'up strong'], stop: ['Stop hit (50 points)', 'down strong'], time: ['Closed at 3:15', 'strong'] }
const signed = v => !isNum(v) ? '—' : <span className={v > 0 ? 'up' : v < 0 ? 'down' : ''}>{(v > 0 ? '+' : '') + v.toFixed(1)}</span>
function Break945() {
  const res = usePoll(() => api('/api/break945'), 30000, [])
  const sp = useSort('day'), d = res.data, t = d?.now, st = d?.stats, x = t?.leg
  const up = t?.side === 'up'
  const step = !t || t.state === 'before' ? ['Waiting for the market to open', 'muted']
    : t.state === 'forming' ? ['Marking the range until 9:45', 'amber']
    : t.state === 'inside' ? ['Inside the range: no 3-minute close outside yet', 'muted']
    : t.state === 'signal' ? [`A candle closed ${up ? 'above' : 'below'} the range at ${t.signal_at}. Waiting for Nifty to cross ${fmtNum(t.trigger)}`, 'amber']
    : t.state === 'none' ? ['No trade: no break by 3:15', 'muted']
    : [`Broke ${up ? 'up' : 'down'} at ${t.entry_at}`, up ? 'up strong' : 'down strong']
  const rupees = v => isNum(v) && d.lot ? ` (${v < 0 ? '−' : '+'}₹${Math.abs(Math.round(v * d.lot)).toLocaleString('en-IN')} a lot)` : ''
  return <>
    <div className="pbo-rules panel">
      <b>9:45 Break rules tracked (Nifty)</b>: mark the <b>9:15 to 9:45</b> high and low. Wait for a <b>3-minute candle to close</b> outside, then for that candle's high (or low) to break.
      Break up: the rule sells the at-the-money <b>Put</b>. Break down: the at-the-money <b>Call</b>. Hedge: buy the same type 200 points further out. Exit at <b>30 points</b> profit, <b>50 points</b> loss, or <b>3:15 PM</b>. One trade a day. Turn on 🔔 Alerts → Premium Breakout for the break and the exit on your phone.
      <div className="muted small">The stop is bigger than the target: one loss can eat almost two wins. In the author's own test of 136 days, 65% of trades won but the total was close to zero, before hedge and costs. Rules by CA Kaushal Somani (KpsoClub). A rule tracker, not a recommendation: paper-trade first.</div>
    </div>
    {!d ? <Empty>{res.error || 'Loading…'}</Empty> : <>
      <div className="tbl-wrap panel trend-wrap pbo-snap">
        <div className="pbo-head"><b>Today</b>{isNum(t?.high) && <span className="muted small"> · range {fmtNum(t.low)} to {fmtNum(t.high)} ({(t.high - t.low).toFixed(0)} points)</span>} <span className={step[1]}>· {step[0]}</span></div>
        {x ? <table className="tbl trend-tbl">
          <thead><tr><th>Option</th><th className="num">Entry</th><th className="num">Target</th><th className="num">Stop</th><th className="num">{x.exit_at ? 'Exit' : 'Now'}</th><th className="num">Points</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td className={x.type === 'CE' ? 'up' : 'down'}><b>{fmtNum(x.strike, 0)} {x.type}</b> <span className="muted small">sold · {x.expiry.slice(0, 6)}</span></td>
              <td className="num">{fmtNum(x.entry)}</td><td className="num">{x.target > 0 ? fmtNum(x.target) : '—'}</td><td className="num">{fmtNum(x.stop)}</td><td className="num strong">{fmtNum(x.exit ?? x.last)}</td>
              <td className="num">{signed(x.pts)}</td><td className={B945_ST[x.status][1]}>{B945_ST[x.status][0]}{x.exit_at ? ` · ${x.exit_at}` : ''}</td></tr>
            <tr><td><b>{fmtNum(x.hedge, 0)} {x.type}</b> <span className="muted small">hedge, bought</span></td>
              <td className="num">{fmtNum(x.hedge_entry)}</td><td className="num muted">—</td><td className="num muted">—</td><td className="num">{fmtNum(x.hedge_last)}</td>
              <td className="num">{signed(x.hedge_last - x.hedge_entry)}</td><td>Net {signed(x.net)}<span className="muted small">{rupees(x.net)}</span></td></tr>
          </tbody></table>
          : t?.state === 'entry' && <p className="muted small" style={{ padding: '0 12px 10px', margin: 0 }}>The rule's side was: sell {fmtNum(Math.round(t.trigger / 50) * 50, 0)} {up ? 'PE' : 'CE'}. Option prices were not recorded at the break{isNum(t.move) ? <>; Nifty moved {signed(t.move)} points the way of the break by 3:15</> : ''}.</p>}
      </div>
      {st.trades > 0 && <p className="muted small qualify-line">Tracked so far: <b>{st.trades}</b> trades · <b className="up">{st.wins}</b> won / <b className="down">{st.trades - st.wins}</b> lost · total {signed(st.net)} points after the hedge, before charges</p>}
      {d.rows.length > 0 && <div className="tbl-wrap panel trend-wrap">
        <div className="pbo-head"><b>Past days</b></div>
        <table className="tbl trend-tbl">
          <thead><tr><SortTh label="Day" k="day" {...sp} /><SortTh label="Break" k="brk" {...sp} /><SortTh label="Range" k="range" {...sp} num /><SortTh label="Nifty move" k="move" {...sp} num title="Nifty points from the break to 3:15. Plus = it kept going the way of the break" /><SortTh label="Option sold" k="leg.strike" {...sp} /><SortTh label="Entry" k="leg.entry" {...sp} num /><SortTh label="Exit" k="leg.exit" {...sp} num /><SortTh label="Points" k="leg.pts" {...sp} num /><SortTh label="Net" k="leg.net" {...sp} num title="With the hedge, before charges" /><SortTh label="Result" k="res" {...sp} /></tr></thead>
          <tbody>{sortRows(d.rows, sp.sort.key, sp.sort.dir, { brk: r => r.state === 'entry' ? r.side : null, range: r => r.high - r.low, res: r => r.leg?.status }).map(r => { const l = r.leg, b = r.state === 'entry'
            return <tr key={r.day}><td className="strong">{fmtDay(r.day)}</td>
              <td>{b ? <span className={r.side === 'up' ? 'up' : 'down'}><b>{r.side === 'up' ? '▲ Up' : '▼ Down'}</b> <span className="muted small">{r.entry_at} · {fmtNum(r.trigger)}</span></span> : <span className="muted">No break</span>}</td>
              <td className="num">{isNum(r.high) ? (r.high - r.low).toFixed(0) : '—'}</td><td className="num">{signed(r.move)}</td>
              <td>{l ? <b>{fmtNum(l.strike, 0)} {l.type}</b> : '—'}</td><td className="num">{l ? fmtNum(l.entry) : '—'}</td><td className="num">{l ? fmtNum(l.exit) : '—'}</td><td className="num">{signed(l?.pts)}</td><td className="num">{signed(l?.net)}</td>
              <td className={l ? B945_ST[l.status][1] : 'muted small'}>{l ? (l.status === 'open' ? 'Exit not recorded' : B945_ST[l.status][0] + ' · ' + l.exit_at) : b ? 'Option price not recorded' : 'No trade'}</td></tr> })}</tbody>
        </table></div>}
    </>}
  </>
}

function PremiumBreakout() {
  const [mode, setMode] = useSessionState('pbo.mode', 'intra')
  const sw = <div className="toolbar"><Seg value={mode} onChange={setMode} options={[{ value: 'intra', label: 'Intraday (GTT)' }, { value: 'btst', label: 'BTST (overnight)' }, { value: 'b945', label: '9:45 Break (selling)' }]} /></div>
  return <>{sw}{mode === 'btst' ? <Btst /> : mode === 'b945' ? <Break945 /> : <PremiumIntraday />}</>
}

function PremiumIntraday() {
  const res = usePoll(() => api('/api/premium-breakout'), 30000, [])
  const d = res.data
  // Only the newest snapshot is open; older ones collapse to a one-line header (click to open / close).
  const [opened, setOpened] = useState({})
  const toggle = t => setOpened(o => ({ ...o, [t]: !o[t] }))
  const leg = (r, k) => {
    const x = r[k]
    if (!x) return <tr key={r.index + k}><td className="strong">{r.index}</td><td>{k.toUpperCase()}</td><td colSpan={9} className="muted">No liquid strike with a ₹50–100 premium</td></tr>
    const [txt, tone] = PBO_ST[x.status] || [x.status, '']
    const when = x.status === 'triggered' ? x.hit_at : x.status === 't1' ? x.t1_at : x.status === 't2' ? x.t2_at : x.status === 'stopped' ? x.stop_at : null
    return <tr key={r.index + k} className={r.first === k ? 'pbo-first' : undefined}>
      <td className="strong">{r.index} <span className="muted small">{r.expiry.slice(0, 6)}</span></td>
      <td className={k === 'ce' ? 'up' : 'down'}><b>{fmtNum(x.strike, 0)} {k.toUpperCase()}</b></td>
      <td className="num">{fmtNum(x.premium)}</td>
      <td className="num strong">{fmtNum(x.trigger, 1)}</td>
      <td className="num">{fmtNum(x.t1, 1)}</td><td className="num">{fmtNum(x.t2, 1)}</td>
      <td className="num muted">{fmtNum(x.stop, 1)}</td>
      <td className="num">{fmtNum(x.last)}<div className="muted small">high {fmtNum(x.high)}</div></td>
      <td className="num muted">{fmtVol(x.oi)}</td>
      <td className={tone}>{txt}{when ? ` ${when}` : ''}{x.hit_at && x.status !== 'triggered' ? <div className="muted small">triggered {x.hit_at}</div> : null}</td>
    </tr>
  }
  return <>
    <div className="pbo-rules panel">
      <b>Rules tracked</b>: at 09:20, 09:30 and every 15 minutes, pick a Call and a Put with a premium of ₹50–100 (the strike with the most open interest, liquid).
      GTT buy trigger = premium × 2 (+100%) · Target 1 = trigger + 10 · Target 2 = trigger + 20 · reference stop = trigger − 10.
      <b> Whichever side hits its trigger first is the rule's entry; cancel the other order.</b> Turn on 🔔 Alerts → Premium Breakout for each snapshot and every trigger / target on your phone.
      <div className="muted small">Two separate GTT orders can both trigger in a fast market unless your broker links them (OCO). A 100% jump (premium doubling) is a big move; most snapshots never trigger. A rule tracker, not a recommendation: backtest before using real money.</div>
    </div>
    {!d ? <Empty>{res.error || 'Loading…'}</Empty> : !d.snaps.length ? <Empty>No snapshot yet today. The first is taken at 09:20 during market hours{d.next ? ` (next: ${d.next})` : ''}.</Empty> : <>
      <p className="muted small qualify-line"><b>{d.snaps.length}</b> snapshots today{d.next ? ` · next at ${d.next}` : ''} · premiums from the NSE option chain (mid of bid / ask), checked every minute · newest first</p>
      {d.snaps.map((sn, i) => { const open = i === 0 || opened[sn.time]
        return <div key={sn.time} className={'tbl-wrap panel trend-wrap pbo-snap' + (open ? '' : ' pbo-closed')}>
        <div className={'pbo-head' + (i ? ' pbo-toggle' : '')} onClick={i ? () => toggle(sn.time) : undefined} role={i ? 'button' : undefined} aria-expanded={i ? !!open : undefined}
          title={i ? (open ? 'Collapse this snapshot' : 'Show this snapshot') : undefined}>{i > 0 && <span className="pbo-caret">{open ? '▾' : '▸'}</span>}<b>{sn.time} snapshot</b>{sn.rows.map(r => r.first ? <span key={r.index} className="small up"> · {r.index}: {r[r.first].strike} {r.first.toUpperCase()} triggered first</span> : null)}</div>
        {open && <table className="tbl trend-tbl">
          <thead><tr><th>Index</th><th>Option</th><th className="num">Premium</th><th className="num" title="GTT buy trigger = premium × 2 (+100%)">Trigger</th><th className="num">T1</th><th className="num">T2</th>
            <th className="num" title="Reference stop = trigger − 10 (the strategy leaves the stop to you)">Ref stop</th><th className="num">Now</th><th className="num">OI</th><th>Status</th></tr></thead>
          <tbody>{sn.rows.flatMap(r => [leg(r, 'ce'), leg(r, 'pe')])}</tbody>
        </table>}</div> })}</>}
  </>
}

// Intraday Scanner > NSE: index views straight from NSE, one sub-tab per view (Momentum for now).
const NSE_TABS = [['mom', 'Momentum'], ['oic', 'Change in OI'], ['volg', 'Volume Gainers'], ['gl', 'Gainers / Losers'], ['ipo', 'IPO in Gain']]
const nseSub = v => NSE_TABS.some(([k]) => k === v) ? v : 'mom'
function NseTab({ live, selected, bias, onPick, picked, sub, setSub, volgTop, oicTop }) {
  const head = <Seg value={sub} onChange={setSub} options={NSE_TABS.map(([value, label]) => ({ value, label }))} />  // shown first in each view's toolbar
  return <>
    {sub === 'mom' && <Momentum live={live} selected={selected} bias={bias} head={head} onPick={onPick} picked={picked} />}
    {sub === 'oic' && <OiChange topN={oicTop} live={live} selected={selected} bias={bias} head={head} />}
    {sub === 'ipo' && <IpoTracker live={live} selected={selected} head={head} onPick={onPick} picked={picked} />}
    {sub === 'gl' && <GainersLosers live={live} selected={selected} bias={bias} head={head} onPick={onPick} picked={picked} />}
    {sub === 'volg' && <VolumeGainers topN={volgTop} live={live} selected={selected} bias={bias} head={head} onPick={onPick} picked={picked} />}
  </>
}

function Momentum({ live, selected, bias, head, onPick, picked }) {
  const topPass = useTopPass()
  const secOf = useMemo(() => Object.fromEntries((live?.stocks || []).map(s => [s.symbol, s.sectors || []])), [live])
  const [idx, setIdx] = useSessionState('mom.idx', 'm30')
  const [view, setView] = useSessionState('mom.view', 'heat')
  // Opens on the side that matches Market Bias (Neutral = All) until a side is picked by hand.
  const [manual, setManual] = useSessionState('mom.sideManual', null)
  const side = manual || (bias === 'BULLISH' ? 'bull' : bias === 'BEARISH' ? 'bear' : 'all')
  const setSide = setManual
  const [sort, setSort] = useState({ key: 'pct', dir: 'desc' })
  const res = usePoll(() => api('/api/momentum?idx=' + idx), 60000, [idx])
  const d = res.data?.idx === idx ? res.data : null
  const rows = useMemo(() => (d?.rows || []).filter(r => !selected?.length || (secOf[r.symbol] || []).some(x => selected.includes(x))), [d, selected, secOf])
  const all = topPass(rows), up = all.filter(r => r.pct > 0).length, dn = all.filter(r => r.pct < 0).length
  const shown = sortRows(all.filter(r => side === 'all' || (side === 'bull' ? r.pct > 0 : r.pct < 0)), sort.key, sort.dir)
  const sp = { sort, setSort }
  const sg = v => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—'
  return <>
    <div className="toolbar">
      {head}
      <Seg value={idx} onChange={setIdx} options={MOM_IDX} />
      <Seg value={side} onChange={setSide} options={[{ value: 'all', label: <>All <span className="count">{d ? all.length : ''}</span></> },
        { value: 'bull', label: <>Bullish <span className="count">{d ? up : ''}</span></>, tone: 'up' }, { value: 'bear', label: <>Bearish <span className="count">{d ? dn : ''}</span></>, tone: 'down' }]} />
      <Seg value={view} onChange={setView} options={[{ value: 'heat', label: 'Heatmap' }, { value: 'table', label: 'Table' }]} />
      <CopyTv symbols={shown.map(r => r.symbol)} />
    </div>
    {d && <p className="muted small qualify-line"><b>{d.name}</b> {isNum(d.last) ? fmtNum(d.last) : '—'} <b className={d.pct > 0 ? 'up' : d.pct < 0 ? 'down' : ''}>{sg(d.pct)}</b>
      {' '}· <b className="up">{up} up</b> · <b className="down">{dn} down</b> of {all.length} stocks{selected?.length ? ` in ${selected.length} selected sector${selected.length > 1 ? 's' : ''}` : ''} · NSE, updated {istTime(d.at * 1000)} IST</p>}
    {!d ? <Empty>{res.error || 'Loading momentum index…'}</Empty>
      : view === 'heat' ? <div className="mom-grid">{shown.map(r => <button key={r.symbol} className={'mom-tile ' + heatClass(r.pct) + (picked === r.symbol ? ' selected' : '')}
          onClick={() => onPick(r)} title={`${r.company} · LTP ${fmtNum(r.ltp)} · weight ${r.weight}%`}>
          <b>{r.symbol}<IxTag symbol={r.symbol} /></b><span>{sg(r.pct)}</span><small>{fmtNum(r.ltp)}</small></button>)}</div>
      : <div className="tbl-wrap panel trend-wrap"><table className="tbl trend-tbl pickable">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg" k="chg" {...sp} num />
          <SortTh label="Chg %" k="pct" {...sp} num />
          <VolTh sp={sp} />
          <SortTh label="High" k="high" {...sp} num />
          <SortTh label="Low" k="low" {...sp} num />
          <SortTh label="Volume" k="volume" {...sp} num />
          <SortTh label="Weight" k="weight" {...sp} num title="Share of the index by free-float market cap (approximate; NSE also caps each stock's weight)" />
        <Y52Th sp={sp} /></tr></thead>
        <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => onPick(r)} className={picked === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.chg > 0 ? 'up' : r.chg < 0 ? 'down' : '')}>{isNum(r.chg) ? (r.chg > 0 ? '+' : '') + fmtNum(r.chg) : '—'}</td>
          <td className={'num strong ' + (r.pct > 0 ? 'up' : r.pct < 0 ? 'down' : '')}>{sg(r.pct)}</td>
          <VolTd symbol={r.symbol} />
          <td className="num muted">{fmtNum(r.high)}</td>
          <td className="num muted">{fmtNum(r.low)}</td>
          <td className="num">{fmtVol(r.volume)}</td>
          <td className="num muted">{isNum(r.weight) ? r.weight.toFixed(1) + '%' : '—'}</td>
        <Y52Td s={r} /></tr>)}</tbody></table></div>}
    <p className="muted small">Members of NSE's momentum indices: the stocks with the strongest 6- and 12-month price momentum (risk-adjusted), reviewed every June and December. Today's move from NSE. A list of strong past performers, not a buy/sell signal.</p>
  </>
}
function VolumeUp5({ data, live, onPick, picked }) {
  // Price up / Price down follows Market Bias (All when Neutral) until a side is picked by hand.
  const [manual, setDir] = useSessionState('vol5.dirManual', null)
  const bias = live?.bias?.label
  const dir = manual || (bias === 'BULLISH' ? 'up' : bias === 'BEARISH' ? 'down' : 'all')
  const [sort, setSort] = useState({ key: 'x', dir: 'desc' })
  const topPass = useTopPass()
  const rows = useMemo(() => withLive(data.rows, live).filter(r => r.fo && r.daily?.vol_prev5?.length === 5).map(r => {
    const p5 = r.daily.vol_prev5, mx = Math.max(...p5), v = r.daily.vol
    return { ...r, vol: v, max5: mx, avg5: p5.reduce((a, b) => a + b, 0) / 5, x: mx ? v / mx : null, p5, hit: isNum(v) && p5.every(p => v > p) }
  }), [data, live])
  const side = r => dir === 'all' || (dir === 'up' ? r.pct_prev > 0 : r.pct_prev < 0)
  const hits = rows.filter(r => r.hit)
  const n = k => topPass(hits.filter(r => k === 'all' || (k === 'up' ? r.pct_prev > 0 : r.pct_prev < 0))).length
  const shown = topPass(sortRows(hits.filter(side), sort.key, sort.dir))
  const sp = { sort, setSort }
  return <>
    <div className="toolbar">
      <Seg value={dir} onChange={setDir} options={[{ value: 'all', label: <>All <span className="count">{n('all')}</span></> },
        { value: 'up', label: <>Price up <span className="count">{n('up')}</span></>, tone: 'up' }, { value: 'down', label: <>Price down <span className="count">{n('down')}</span></>, tone: 'down' }]} />
      <CopyTv symbols={shown.map(r => r.symbol)} />
    </div>
    <p className="muted small qualify-line"><b className="up">{shown.length}</b> F&amp;O stocks with <b>today’s volume higher than each of the last 5 days</b> (Daily Volume &gt; 1, 2, 3, 4 and 5 days ago). During market hours today’s volume is still growing, so more stocks join as the day goes on. Price up / down = change vs yesterday’s close.</p>
    <div className="tbl-wrap panel trend-wrap">
      <table className="tbl trend-tbl pickable setup-tbl">
        <thead><tr>
          <SortTh label="Symbol" k="symbol" {...sp} defaultDir="asc" />
          <SortTh label="Sector" k="sector" {...sp} defaultDir="asc" />
          <SortTh label="LTP" k="ltp" {...sp} num />
          <SortTh label="Chg %" k="pct_prev" {...sp} num />
          <VolTh sp={sp} />
          <SortTh label="Today’s volume" k="vol" {...sp} num />
          <SortTh label="Highest of last 5" k="max5" {...sp} num title="The biggest daily volume of the 5 sessions before today" />
          <SortTh label="× that" k="x" {...sp} num title="Today’s volume ÷ the highest of the last 5 days" />
          <SortTh label="Last 5 days" k="p5.4" {...sp} num title="Volumes of the 5 sessions before today, oldest first. Sorts by the last of them" />
          <Y52Th sp={sp} />
        </tr></thead>
        <tbody>{shown.map(r => <tr key={r.symbol} onClick={() => onPick(r)} className={picked === r.symbol ? 'active' : undefined}>
          <td><StockLink symbol={r.symbol} company={r.company} className="strong" /><TopTag symbol={r.symbol} /></td>
          <td className="muted">{r.sector}</td>
          <td className="num">{fmtNum(r.ltp)}</td>
          <td className={'num ' + (r.pct_prev > 0 ? 'up' : r.pct_prev < 0 ? 'down' : '')}>{isNum(r.pct_prev) ? (r.pct_prev > 0 ? '+' : '') + r.pct_prev.toFixed(2) + '%' : '—'}</td>
          <VolTd symbol={r.symbol} />
          <td className="num strong">{fmtVol(r.vol)}</td>
          <td className="num muted">{fmtVol(r.max5)}</td>
          <td className="num strong up">{isNum(r.x) ? r.x.toFixed(2) + '×' : '—'}</td>
          <td className="num muted small">{r.p5.map(v => fmtVol(v)).join(' · ')}</td>
          <Y52Td s={r} />
        </tr>)}</tbody>
      </table>
      {!shown.length && <Empty>No F&amp;O stock has more volume today than on each of the last 5 days{dir !== 'all' ? (dir === 'up' ? ' with price up' : ' with price down') : ''} right now.</Empty>}
    </div>
    <p className="muted small">Daily volumes: Yahoo Finance history with today’s NSE volume. Rising volume shows big players are active; price up or down tells which way. Condition screen, not a buy / sell signal.</p>
  </>
}

