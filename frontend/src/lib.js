import { useEffect, useRef, useState } from 'react'

const API_BASE = import.meta.env.VITE_API_BASE_URL || ''
// Only set for the Netlify build; must match backend/.access_key.
const DASHBOARD_KEY = import.meta.env.VITE_DASHBOARD_KEY || ''

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status }
}

// Several panels poll the same endpoint (e.g. the Nifty option chain): identical GETs made at the
// same moment share one request, and a result is reused for 2 s instead of being fetched again.
const _inflight = new Map()
export function api(path, options) {
  if (options) return _api(path, options)
  const hit = _inflight.get(path)
  if (hit && (hit.pending || Date.now() - hit.at < 2000)) return hit.p
  const entry = { pending: true, at: 0 }
  entry.p = _api(path).then(d => { entry.pending = false; entry.at = Date.now(); return d },
    e => { _inflight.delete(path); throw e })
  _inflight.set(path, entry)
  return entry.p
}

// Replayed candles arrive as [code, RSI, ADX] (backend trend.py pack_step): each base-4 digit of `code` says how two values
// compare (0 no value, 1 below, 2 equal, 3 above). Rebuilt here as [close, vwap, ema5, ema9, st_dir, rsi, adx, dip, dim, ema21]
// with stand-in prices around close = 0 that compare the same way; only ever compare them, never show them.
export function unpackStep(a) {
  if (!a) return null
  const [code, rsi, adx] = a
  const d = i => { const v = (code >> (2 * i)) & 3; return v ? v - 2 : null }
  const under = s => s === null ? null : -2 * s
  let e9 = under(d(2))
  const e21 = under(d(3)), order = d(4), di = d(5)
  if (e9 !== null && e9 === e21) e9 += order
  return [0, under(d(0)), under(d(1)), e9, d(6), rsi, adx, di, di === null ? null : 0, e21]
}
const unpackSteps = data => {
  for (const r of data?.rows || data?.coins || []) if (r.steps) r.steps = r.steps.map(([t, ...tfs]) => [t, ...tfs.map(unpackStep)])
  return data
}

// The big lists come as columns (backend compact.py): rebuilt here as the same rows
const unpackRows = c => {
  if (Array.isArray(c)) return c
  const rows = Array.from({ length: c.l }, () => ({})), none = new Set(c.n)
  c.k.forEach((k, j) => {
    const col = unpackRows(c.v[j]), miss = new Set(c.m?.[j])
    for (let i = 0; i < c.l; i++) if (!miss.has(i)) rows[i][k] = col[i]
  })
  return none.size ? rows.map((r, i) => none.has(i) ? null : r) : rows
}
const undelta = list => { let v = 0; return list.map(d => d === null ? null : (v += d) / 10) }
function stepsOf([t, ...cols], times) {
  const tfs = []
  for (let i = 0; i < cols.length; i += 3) {
    let last = null
    const rsi = undelta(cols[i + 1]), adx = undelta(cols[i + 2])
    tfs.push(cols[i].map((c, n) => { last = c === -1 ? last : c; return last === null ? 0 : [last, rsi[n], adx[n]] }))
  }
  return times[t].map((time, n) => [time, ...tfs.map(tf => tf[n])])
}
export function unpack(data) {
  for (const k of ['rows', 'stocks']) if (data?.[k]?.k) data[k] = unpackRows(data[k])
  if (data?.times) for (const r of data.rows) if (r.steps?.length) r.steps = stepsOf(r.steps, data.times)
  return data
}
const PACKED = /^\/api\/(trend$|live$|orb\?)/

async function _api(path, options) {
  let response
  try {
    response = await fetch(API_BASE + path + (!options && PACKED.test(path) ? (path.includes('?') ? '&' : '?') + 'p=1' : ''), {
      ...options,
      headers: { ...(DASHBOARD_KEY ? { 'X-Dashboard-Key': DASHBOARD_KEY } : {}), ...(options?.headers || {}) },
    })
  } catch {
    throw new ApiError('Cannot reach the backend.', 0)
  }
  let data
  try { data = await response.json() } catch { throw new ApiError('Backend returned a non-JSON response (HTTP ' + response.status + ').', response.status) }
  if (!response.ok) throw new ApiError(data.detail || 'Request failed.', response.status)
  return path === '/api/trend' || path === '/api/crypto' ? unpackSteps(unpack(data)) : unpack(data)
}

// ---- TradingView ------------------------------------------------------------------

// Explicit mapping — TradingView index tickers don't follow the NSE display names
// (e.g. NIFTY IT -> CNXIT, NIFTY PVT BANK -> NIFTYPVTBANK). Each was checked
// against TradingView's symbol search.
export const TV_INDEX = {
  'NIFTY 50': 'NSE:NIFTY',
  'NIFTY BANK': 'NSE:BANKNIFTY',
  'SENSEX': 'BSE:SENSEX',
  'INDIA VIX': 'NSE:INDIAVIX',
  'NIFTY IT': 'NSE:CNXIT',
  'NIFTY AUTO': 'NSE:CNXAUTO',
  'NIFTY PHARMA': 'NSE:CNXPHARMA',
  'NIFTY METAL': 'NSE:CNXMETAL',
  'NIFTY REALTY': 'NSE:CNXREALTY',
  'NIFTY FMCG': 'NSE:CNXFMCG',
  'NIFTY MEDIA': 'NSE:CNXMEDIA',
  'NIFTY CEMENT': 'NSE:NIFTY_CEMENT',
  'NIFTY PSU BANK': 'NSE:CNXPSUBANK',
  'NIFTY PVT BANK': 'NSE:NIFTYPVTBANK',
  'NIFTY CAPITAL MKT': 'NSE:NIFTY_CAPITAL_MKT',
  'NIFTY FIN SERVICE': 'NSE:CNXFINANCE',
  'NIFTY CONSR DURBL': 'NSE:NIFTY_CONSR_DURBL',
  'NIFTY CHEMICALS': 'NSE:NIFTY_CHEMICALS',
  'NIFTY OIL AND GAS': 'NSE:NIFTY_OIL_AND_GAS',
  'NIFTY HEALTHCARE': 'NSE:NIFTY_HEALTHCARE',
  'NIFTY IND DEFENCE': 'NSE:NIFTY_IND_DEFENCE',
  'NIFTY ENERGY': 'NSE:CNXENERGY',
  'NIFTY IND DIGITAL': 'NSE:NIFTY_IND_DIGITAL',
  'NIFTY INFRA': 'NSE:CNXINFRA',
  'NIFTY CONSUMPTION': 'NSE:CNXCONSUMPTION',
  'NIFTY COMMODITIES': 'NSE:CNXCOMMODITIES',
  'NIFTY PSE': 'NSE:CNXPSE',
  'NIFTY CPSE': 'NSE:CPSE',
  'NIFTY MNC': 'NSE:CNXMNC',
  'NIFTY SERV SECTOR': 'NSE:CNXSERVICE',
}

const tvUrl = sym => 'https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(sym)
// TradingView writes NSE symbols with '_' for '-' and '&' (BAJAJ-AUTO -> NSE:BAJAJ_AUTO, M&M -> NSE:M_M).
export const tvSymbol = symbol => 'NSE:' + String(symbol).replace(/[-&]/g, '_')
export const tvStock = symbol => tvUrl(tvSymbol(symbol))
export const tvCrypto = coin => tvUrl('OKX:' + coin + 'USDT')
export const tvIndex = name => TV_INDEX[name] ? tvUrl(TV_INDEX[name]) : null

// ---- formatting ---------------------------------------------------------------------

const NA = 'N/A'
export const isNum = v => typeof v === 'number' && Number.isFinite(v)
export const fmtNum = (v, d = 2) => isNum(v) ? v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }) : NA
export const fmtPrice = v => isNum(v) ? '₹' + fmtNum(v) : NA
export const fmtSigned = (v, d = 2) => isNum(v) ? (v > 0 ? '+' : '') + fmtNum(v, d) : NA
export const fmtPct = (v, d = 2) => isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(d) + '%' : NA
export const fmtRatio = v => isNum(v) ? v.toFixed(2) + 'x' : NA
export const tone = v => !isNum(v) ? '' : v > 0 ? 'up' : v < 0 ? 'down' : 'flat'

export function fmtVol(v) {
  if (!isNum(v)) return NA
  if (v >= 1e7) return (v / 1e7).toFixed(2) + ' Cr'
  if (v >= 1e5) return (v / 1e5).toFixed(2) + ' L'
  if (v >= 1e3) return (v / 1e3).toFixed(1) + ' K'
  return String(v)
}

export function fmtCr(v) {
  return isNum(v) ? '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + ' Cr' : NA
}

const IST_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const IST_DATE = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })
export const istTime = d => d ? IST_TIME.format(new Date(d)) : NA
export const istDate = d => d ? IST_DATE.format(new Date(d)).replace('Sept', 'Sep') : NA  // en-GB writes "Sept"

// NSE timestamps arrive as naive IST ("2026-09-25T16:00:28"); pin them to +05:30.
export const nseTs = s => s ? (/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : s + '+05:30') : null

export function hhmmTo12(hhmm) {
  if (!hhmm) return NA
  const [h, m] = hhmm.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

export function sessionLabel(isoDate) {
  if (!isoDate) return NA
  return istDate(isoDate + 'T12:00:00+05:30')
}

// ---- heat colour ----------------------------------------------------------------------

// Stepped intensity: near-zero grey, then light / medium / dark by magnitude.
export function heatClass(pct) {
  if (!isNum(pct)) return 'heat-na'
  const a = Math.abs(pct)
  if (a < 0.1) return 'heat-0'
  const step = a < 0.5 ? 1 : a < 1 ? 2 : a < 2 ? 3 : 4
  return (pct > 0 ? 'heat-up-' : 'heat-dn-') + step
}

// ---- state persistence ---------------------------------------------------------------

export function usePersistentState(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem('nseid:' + key)
      return raw == null ? initial : JSON.parse(raw)
    } catch { return initial }
  })
  useEffect(() => {
    try { localStorage.setItem('nseid:' + key, JSON.stringify(value)) } catch { /* private mode */ }
  }, [key, value])
  return [value, setValue]
}

// Like useState, but kept in memory across page switches within one visit.
// A page reload clears it, so every reload starts from the default filters.
const sessionValues = new Map()
export const setSessionValue = (key, value) => sessionValues.set(key, value)
export function useSessionState(key, initial) {
  const [value, setValue] = useState(() => sessionValues.has(key) ? sessionValues.get(key) : initial)
  useEffect(() => { sessionValues.set(key, value) }, [key, value])
  return [value, setValue]
}

// Poll `fn` every `ms`, keeping the last good data when a refresh fails.
export function usePoll(fn, ms, deps = [], onAuthError) {
  const [state, setState] = useState({ data: null, error: null, lastOk: null, loading: true })
  const fnRef = useRef(fn)
  fnRef.current = fn
  useEffect(() => {
    let alive = true, timer = null, inflight = false
    async function tick() {
      if (inflight) return
      inflight = true
      try {
        const data = await fnRef.current()
        if (alive) setState({ data, error: null, lastOk: new Date(), loading: false })
      } catch (err) {
        if (err.status === 401 && onAuthError) onAuthError()
        if (alive) setState(s => ({ ...s, error: err.message || 'Refresh failed', loading: false }))
      } finally {
        inflight = false
      }
    }
    setState(s => ({ ...s, loading: true }))
    tick()
    timer = setInterval(tick, ms)
    return () => { alive = false; clearInterval(timer) }
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return state
}

export function useClock(ms = 1000) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), ms); return () => clearInterval(t) }, [ms])
  return now
}

// Generic sort with empty values always last. key: a field, a path ('tf15.vwap'), one of the shared columns ('~vol',
// '~mom', '~ph', '~pl': added to SORT_COLS by components.jsx) or a column of the table itself, worked out in `own`.
export const SORT_COLS = {}
export function sortRows(rows, key, dir, own) {
  if (!key) return rows
  const mul = dir === 'asc' ? 1 : -1
  const f = own?.[key] || SORT_COLS[key] || (key.includes('.') ? r => key.split('.').reduce((o, k) => o?.[k], r) : r => r[key])
  const none = v => v == null || v === '' || Number.isNaN(v)
  return rows.map(r => [f(r), r]).sort(([x], [y]) => none(x) || none(y) ? none(x) - none(y)
    : (typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : x - y) * mul).map(p => p[1])
}
