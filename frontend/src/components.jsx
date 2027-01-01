import React, { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { api, fmtNum, fmtPct, isNum, tone, tvIndex, tvStock, tvSymbol, SORT_COLS } from './lib.js'

// Every chart link opens a new tab and stops propagation, so clicking it never
// selects a card, opens a drawer or touches any dashboard state.
const stop = e => e.stopPropagation()

// Opens a stock in Intraday Scanner -> Live Chart (provided by the app shell).
export const StockChartCtx = createContext(null)
// Nifty 50 / Nifty 100 members (set in main.jsx): symbol -> 50 | 100. The tag beside a stock's name also
// colours its whole row (styles.css, tr:has(.ix)): violet = Nifty 50, teal = in Nifty 100 but not in Nifty 50.
export const IndexCtx = createContext({})
export function IxTag({ symbol }) {
  const n = useContext(IndexCtx)[symbol]
  return n ? <i className={'ix ix' + n} title={n === 50 ? 'In the Nifty 50 index' : 'In the Nifty 100 index (not in the Nifty 50)'}>N{n}</i> : null
}
// Today's Top 20 F&O gainers / losers (set in main.jsx): map = symbol -> ['up' | 'down', rank];
// only = '' | 'up' | 'down', the scanner filter shared by every scanner table.
export const TopMoversCtx = createContext({ map: {}, only: '', topOn: false, setTopOn: () => {}, topN: 20, setTopN: () => {} })

// Scanner rows with the Top 10 / Top 20 filter applied; when it is on, ordered by rank (#1 first).
export function useTopPass() {
  const { map, only, topN = 10, momCat } = useContext(TopMoversCtx), mom = momPass(momCat)
  const inTop = r => map[r.symbol] && map[r.symbol][1] <= topN
  if (only === 'both') return rows => mom(rows.filter(inTop))  // either list, scan order kept
  return rows => mom(only ? rows.filter(r => inTop(r) && map[r.symbol][0] === only).sort((a, b) => map[a.symbol][1] - map[b.symbol][1]) : rows)
}
// Same filter for a tab that keeps its own switch (n = 0 off, 10 or 20). The momentum category is shared by all tabs.
export function topRows(map, n) {
  return rows => momPass(LIVE.momCat)(n ? rows.filter(r => map[r.symbol] && map[r.symbol][1] <= n) : rows)
}
// Momentum categories ticked in the filter bar ('' = all, else e.g. 'sbull,bull'): keeps the rows whose score is in one of them
export const momHas = (cat, score) => !cat || cat.split(',').includes(momCatOf(score))
export const momPass = cat => rows => cat ? rows.filter(r => momHas(cat, LIVE.map[r.symbol]?.mom)) : rows
export function MomFilter() {
  const { momCat = '', setMomCat } = useContext(TopMoversCtx), [open, setOpen] = useState(false), box = useRef(null), pop = useRef(null)
  const on = momCat ? momCat.split(',') : [], names = MOM_CATS.filter(c => on.includes(c[0])).map(c => c[1])
  const toggle = id => setMomCat(MOM_CATS.map(c => c[0]).filter(c => on.includes(c) !== (c === id)).join(','))
  useEffect(() => {
    if (!open) return
    const out = e => { if (!box.current?.contains(e.target)) setOpen(false) }, esc = e => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', out); document.addEventListener('keydown', esc)
    const over = pop.current.getBoundingClientRect().right - document.documentElement.clientWidth + 8  // keep the list on the screen
    if (over > 0) pop.current.style.left = -over + 'px'
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc) }
  }, [open])
  return <div className="mom-filter" ref={box} title={open ? undefined : MOM_TIP}>Momentum
    <button type="button" className={'mom-btn' + (momCat ? ' on' : '')} aria-expanded={open} onClick={() => setOpen(o => !o)}><span>{!names.length ? 'All' : names.length < 3 ? names.join(', ') : names.length + ' selected'}</span><svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M1 1l4 4 4-4" /></svg></button>
    {open && <div className="mom-pop" ref={pop} role="group" aria-label="Momentum">
      <label><input type="checkbox" checked={!momCat} onChange={() => setMomCat('')} />All</label>
      {MOM_CATS.map(([id, label, range]) => <label key={id}><input type="checkbox" checked={on.includes(id)} onChange={() => toggle(id)} />{label} ({range})</label>)}</div>}</div>
}

// Two switches: Top 10 and Top 20 gainers + losers (one at a time; tap the ticked one to show all stocks).
// value / setValue: a tab that keeps its own switch (e.g. NSE > IPO in Gain, off by default) instead of the shared one.
export function TopFilter({ value, setValue }) {
  const ctx = useContext(TopMoversCtx)
  const cur = value ?? (ctx.topOn ? (ctx.topN || 10) : 0)
  const set = setValue ?? (v => { if (v) { ctx.setTopN?.(v); ctx.setTopOn(true) } else ctx.setTopOn(false) })
  return <>{[10, 20].map(n => <button key={n} className={'top-toggle' + (cur === n ? ' on' : '')} aria-pressed={cur === n} onClick={() => set(cur === n ? 0 : n)}
    title={cur === n ? `Showing only today’s Top ${n} F&O gainers and losers. Tap to show all stocks` : `Show only today’s Top ${n} F&O gainers and losers`}>
    <i>{cur === n ? '✓' : ''}</i>Top {n} gainers + losers</button>)}</>
}

// Tag shown beside a symbol in the scanners when it is in today's Top 20 gainers or losers.
export function TopTag({ symbol }) {
  const t = useContext(TopMoversCtx).map[symbol]
  if (!t) return null
  const [dir, rank] = t
  return <span className={'top-tag ' + dir} title={`Top 20 F&O ${dir === 'up' ? 'gainer' : 'loser'} today: #${rank} by % change vs previous close`}>{dir === 'up' ? '▲' : '▼'} #{rank}</span>
}

export const CandleIcon = () => <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
  <path d="M3 2v10M7 4v8M11 1v9" stroke="currentColor" strokeWidth="1" /><rect x="1.8" y="5" width="2.4" height="4" fill="currentColor" />
  <rect x="5.8" y="6" width="2.4" height="3.5" fill="currentColor" /><rect x="9.8" y="3" width="2.4" height="4" fill="currentColor" /></svg>

// Tick boxes beside stock names: tick a few and the list's Copy button copies only those.
// One shared store. A box shows only in a table row whose symbol is in a Copy list on screen,
// and a list's ticks are dropped when that list leaves the screen.
const Picks = { sel: new Set(), lists: new Map(), subs: new Set(), v: 0 }
const picksSub = f => { Picks.subs.add(f); return () => Picks.subs.delete(f) }
const picksChanged = () => { Picks.v++; Picks.subs.forEach(f => f()) }
export function PickBox({ symbol }) {
  const st = useSyncExternalStore(picksSub, () => [...Picks.lists.values()].some(l => l.now.has(symbol)) ? (Picks.sel.has(symbol) ? 2 : 1) : 0)
  if (!st) return null
  return <label className="pick-box" onClick={stop} title={`Tick to copy only the stocks you choose: ${symbol}`}>
    <input type="checkbox" checked={st === 2} aria-label={`Select ${symbol} to copy`}
      onChange={() => { Picks.sel.has(symbol) ? Picks.sel.delete(symbol) : Picks.sel.add(symbol); picksChanged() }} /></label>
}
function usePicks(symbols) {
  const id = useRef({}).current
  const key = symbols.join(',')
  useSyncExternalStore(picksSub, () => Picks.v)
  useEffect(() => {
    const now = new Set(symbols), was = Picks.lists.get(id)
    Picks.lists.set(id, { now, seen: new Set([...(was?.seen || []), ...now]) }); picksChanged()
  }, [key])
  useEffect(() => () => {
    const seen = Picks.lists.get(id)?.seen || []; Picks.lists.delete(id)
    seen.forEach(s => { if (![...Picks.lists.values()].some(l => l.seen.has(s))) Picks.sel.delete(s) }); picksChanged()
  }, [])
  const picked = symbols.filter(s => Picks.sel.has(s))
  return [picked, () => { symbols.forEach(s => Picks.sel.delete(s)); picksChanged() }]
}

export function StockLink({ symbol, company, children, className = '' }) {
  const openChart = useContext(StockChartCtx)
  const link = <a className={'tv-link ' + className} href={tvStock(symbol)} target="_blank" rel="noopener noreferrer"
    onClick={stop} title={(company ? company + ' · ' : '') + `Open ${tvSymbol(symbol)} on TradingView`}>{children ?? symbol}<span className="ext">↗</span></a>
  if (!openChart) return <><PickBox symbol={symbol} />{link}<IxTag symbol={symbol} /></>
  return <span className="stock-link"><PickBox symbol={symbol} />{link}<button className="chart-btn" title={`Open ${symbol} in the Live Chart`} aria-label={`Live chart ${symbol}`}
    onClick={e => { e.preventDefault(); e.stopPropagation(); openChart(symbol) }}><CandleIcon /></button><IxTag symbol={symbol} /></span>
}

export function IndexLink({ name, label, className = '' }) {
  const url = tvIndex(name)
  if (!url) return <span className={className}>{label ?? name}</span>
  return <a className={'tv-link ' + className} href={url} target="_blank" rel="noopener noreferrer" onClick={stop}
    title={`Open ${name} on TradingView`}>{label ?? name}<span className="ext">↗</span></a>
}

export function ChartIcon({ name }) {
  const url = tvIndex(name)
  if (!url) return null
  return <a className="chart-icon" href={url} target="_blank" rel="noopener noreferrer"
    onClick={stop} onKeyDown={stop} aria-label={`Open ${name} chart on TradingView`} title="Open chart on TradingView">↗</a>
}

export const Pct = ({ v, d }) => <span className={'num ' + tone(v)}>{fmtPct(v, d)}</span>

export function SortTh({ label, k, sort, setSort, num, title, defaultDir = 'desc', hideM, hide = '' }) {
  const active = sort.key === k
  const next = () => setSort(active ? { key: k, dir: sort.dir === 'desc' ? 'asc' : 'desc' } : { key: k, dir: defaultDir })
  return <th className={(num ? 'num ' : '') + (hideM ? 'hide-m ' : '') + (hide ? hide + ' ' : '') + 'sortable' + (active ? ' sorted' : '')} onClick={next} title={title || 'Sort'}
    aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
    {label}<span className="arrow">{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
  </th>
}

// Sort state for a table: spread it into SortTh and pass sp.sort to sortRows. Without a key the list keeps its own order.
export function useSort(key = null, dir = 'desc') {
  const [sort, setSort] = useState({ key, dir })
  return { sort, setSort }
}

export function Section({ title, subtitle, right, children, className = '' }) {
  return <section className={'section ' + className}>
    <div className="section-head">
      <div><h2>{title}</h2>{subtitle && <p className="sub">{subtitle}</p>}</div>
      {right && <div className="section-right">{right}</div>}
    </div>
    {children}
  </section>
}

export function Drawer({ open, onClose, title, children, wide }) {
  useEffect(() => {
    if (!open) return
    const onKey = e => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  useEffect(() => {  // stop the page behind from scrolling while the panel is open (phones)
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [open])
  if (!open) return null
  // Rendered at the top of the page (portal): a panel opened from inside a scrolling table would
  // otherwise be trapped in that box on iPhone Safari instead of opening full screen.
  return createPortal(<>
    <div className="drawer-scrim" onClick={onClose} />
    <aside className={'drawer' + (wide ? ' wide' : '')} role="dialog" aria-label={typeof title === 'string' ? title : 'Details'}>
      <div className="drawer-head"><div className="drawer-title">{title}</div><button className="icon-btn" onClick={onClose} aria-label="Close">✕</button></div>
      <div className="drawer-body">{children}</div>
    </aside>
  </>, document.body)
}

export function BreadthBar({ up, down, unchanged }) {
  const total = up + down + unchanged
  if (!total) return <div className="bbar empty" />
  const w = n => (n / total * 100) + '%'
  return <div className="bbar" role="img" aria-label={`${up} advancing, ${down} declining, ${unchanged} unchanged`}>
    <span className="bb-up" style={{ width: w(up) }} />
    <span className="bb-flat" style={{ width: w(unchanged) }} />
    <span className="bb-down" style={{ width: w(down) }} />
  </div>
}

export function Seg({ options, value, onChange, className = '' }) {
  return <div className={'seg ' + className} role="group">
    {options.map(o => <button key={o.value} className={(value === o.value ? 'on ' : '') + (o.tone || '')} onClick={() => onChange(o.value)}
      title={o.title}>{o.label}</button>)}
  </div>
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>
}

// Ribbon pill: advancing / declining and A/D ratio for a breadth bucket (tone by A/D vs 1).
// Advances / declines / unchanged as small coloured chips: ↑ green, ↓ red, — grey (same look everywhere).
export function AdChips({ up, down, unch, className = '' }) {
  return <span className={'ad-chips ' + className}
    title={`Advances ${up ?? '—'} · Declines ${down ?? '—'}${unch != null ? ` · Unchanged ${unch}` : ''}`}>
    <span className="up">↑{up ?? '—'}</span><span className="down">↓{down ?? '—'}</span>
    {unch != null && <span>— {unch}</span>}</span>
}

// A "29 up / 21 down" reading (Market Bias table) shown as chips; any other text unchanged.
export function AdText({ text }) {
  const m = /^(\d+) up \/ (\d+) down$/.exec(text || '')
  return m ? <AdChips up={m[1]} down={m[2]} /> : text
}

export function BreadthPill({ label, b }) {
  if (!b) return null
  const tone = !isNum(b.ad_ratio) ? 'neutral' : b.ad_ratio > 1 ? 'bull' : b.ad_ratio < 1 ? 'bear' : 'neutral'
  return <span className={'bias-pill ' + tone} title={`${label} breadth vs previous close: ${b.up} advancing, ${b.down} declining, ${b.unchanged} unchanged`}>
    {label}<span className="hide-m"> Breadth</span>: {b.up}↑ {b.down}↓ · A/D {isNum(b.ad_ratio) ? b.ad_ratio.toFixed(2) : 'N/A'}</span>
}

export function BiasPill({ bias }) {
  const label = bias?.label
  const tone = label === 'BULLISH' ? 'bull' : label === 'BEARISH' ? 'bear' : 'neutral'
  return <span className={'bias-pill ' + tone} title={bias?.components ? bias.components.map(c => `${c.label} ${c.points > 0 ? '+1' : c.points < 0 ? '−1' : '0'}`).join(' · ') : undefined}>
    Market Bias: {label || 'N/A'}{isNum(bias?.score) ? ` (${bias.score > 0 ? '+' : ''}${bias.score})` : ''}</span>
}

// Copies symbols as "NSE:A,NSE:B,…": paste into TradingView's watchlist "Add symbol" box to add them all at once.
// Phones: TradingView's app adds one symbol at a time, so on a phone the button opens a sheet where
// each stock is a tap-to-copy chip (ticked once copied); desktop copies the whole list in one go.
const isPhone = () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 760px), (pointer: coarse) and (max-width: 1024px)').matches
async function copyText(text) {
  try { await navigator.clipboard.writeText(text) } catch {
    const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select()
    try { document.execCommand('copy') } catch { /* nothing else to try */ } t.remove()
  }
}
export function CopyTv({ symbols, label = 'Copy for TradingView', tv = tvSymbol }) {
  const [done, setDone] = useState(null)
  const [sheet, setSheet] = useState(false)
  const [copied, setCopied] = useState({})
  const all = [...new Set(symbols)]
  const [picked, clear] = usePicks(all)
  const list = (picked.length ? picked : all).map(tv)
  const copyAll = async () => { await copyText(list.join(',')); setDone(list.length); setTimeout(() => setDone(null), 2500) }
  const copyOne = async s => { await copyText(s); setCopied(c => ({ ...c, [s]: true })) }
  const n = Object.keys(copied).filter(s => list.includes(s)).length
  return <>
    <button className="btn sm copy-tv" onClick={() => isPhone() ? (setCopied({}), setSheet(true)) : copyAll()} disabled={!list.length}
      title="Copies the ticked stocks, or every symbol shown when none is ticked (NSE:SYMBOL, comma-separated). In TradingView open the watchlist, click + (Add symbol), paste and press Enter. On a phone: tap each stock to copy it, then paste it in TradingView.">
      {done != null ? `✓ Copied ${done}` : picked.length ? `📋 Copy ${picked.length} selected` : `📋 ${label}${list.length ? ` (${list.length})` : ''}`}</button>
    {picked.length > 0 && <button className="btn sm pick-clear" onClick={clear} title="Untick all" aria-label="Untick all selected stocks">✕</button>}
    {sheet && createPortal(<div className="tv-sheet-bg" onClick={() => setSheet(false)}>
      <div className="tv-sheet" role="dialog" aria-label="Copy stocks for TradingView" onClick={e => e.stopPropagation()}>
        <div className="tv-sheet-h"><b>Tap a stock to copy it</b><button className="btn sm" onClick={() => setSheet(false)}>Done</button></div>
        <p className="muted small">Then open TradingView, tap + in your watchlist, paste, and come back for the next one. {n} of {list.length} copied.</p>
        <div className="tv-chips">{list.map(s => <button key={s} className={'tv-chip' + (copied[s] ? ' on' : '')} onClick={() => copyOne(s)}>
          {copied[s] ? '✓ ' : ''}{s.replace(/^NSE:/, '').replace(/^OKX:(.*)USDT$/, '$1')}</button>)}</div>
        <button className="btn sm tv-all" onClick={async () => { await copyText(list.join(',')); setCopied(Object.fromEntries(list.map(s => [s, true]))) }}>Copy all as one line (desktop TradingView)</button>
      </div></div>, document.body)}
  </>
}

// 52-week high / low for every stock table: one shared store, symbols batched into /api/y52 requests.
// Missing symbols (history still loading on the server) are asked again after 20 s; all refresh every 30 min.
const Y52 = { map: {}, asked: {}, want: new Set(), subs: new Set(), timer: null }
function y52Flush() {
  Y52.timer = null
  const syms = [...Y52.want].slice(0, 400); syms.forEach(x => Y52.want.delete(x))
  if (!syms.length) return
  api('/api/y52?symbols=' + encodeURIComponent(syms.join(','))).then(d => {
    Object.assign(Y52.map, d)
    const now = Date.now(); syms.forEach(x => { if (!d[x]) Y52.asked[x] = now - 30 * 60000 + 20000 })
    Y52.subs.forEach(f => f(n => n + 1))
  }).catch(() => { const now = Date.now(); syms.forEach(x => { Y52.asked[x] = now - 30 * 60000 + 20000 }) })
  if (Y52.want.size) Y52.timer = setTimeout(y52Flush, 50)
}
function useY52(symbol) {
  const [, tick] = useState(0)
  useEffect(() => { Y52.subs.add(tick); return () => { Y52.subs.delete(tick) } }, [])
  useEffect(() => {
    if (!symbol) return
    const ask = () => { if (Date.now() - (Y52.asked[symbol] || 0) > 30 * 60000) { Y52.asked[symbol] = Date.now(); Y52.want.add(symbol); if (!Y52.timer) Y52.timer = setTimeout(y52Flush, 30) } }
    ask(); const t = setInterval(ask, 20000); return () => clearInterval(t)
  }, [symbol])
  return Y52.map[symbol]
}
// Vol vs 5D: today's volume vs the 5-day average. Live stocks: the server's ratio (compared up to the same time of
// day in market hours); other stocks: NSE's last full day, marked * with its date in the tooltip.
export const VolCtx = createContext({})
export const VOL5_TIP = "Today's volume ÷ the 5-day average: 1× = normal, 1.5× or more (green) = busy. In market hours it compares up to the same time of day. * = last full trading day"
// The live stock list, for sorting by the shared columns (main.jsx fills it on every price update)
export const LIVE = { map: {} }
// Momentum score 0-100 (backend/trend.py momentum_score): comes with every Vol vs 5D column unless mom={false}
export const MOM_TIP = 'Momentum score, 0 to 100, from daily candles: price above its 9, 21 and 200-day averages (30), RSI (25), place in the 20-day range (20), 1-week move (15), MACD above its signal (10). Green = bullish (55 or more, bold from 70), red = bearish (45 or less, bold from 30), 46 to 54 = no clear push. Only for the stocks the dashboard follows live. Not a buy or sell signal'
export const MOM_CATS = [['sbull', 'Strong bullish', '70 to 100'], ['bull', 'Bullish', '55 to 69'], ['flat', 'Neutral', '46 to 54'], ['bear', 'Bearish', '31 to 45'], ['sbear', 'Strong bearish', '0 to 30']]
export const momCatOf = v => !isNum(v) ? null : v >= 70 ? 'sbull' : v >= 55 ? 'bull' : v > 45 ? 'flat' : v > 30 ? 'bear' : 'sbear'
export const momWord = v => MOM_CATS.find(c => c[0] === momCatOf(v))?.[1]
export const LotTh = ({ sp }) => <SortTh label="Lot Size" k="~lot" {...sp} num title="Shares in one F&O lot this month (NSE). — = the stock has no futures and options" />
export function LotTd({ symbol }) {
  useContext(VolCtx)  // redraw with the live list
  return <td className="num">{LIVE.map[symbol]?.lot?.toLocaleString('en-IN') ?? <span className="muted">—</span>}</td>
}
// Lot size (shares in one F&O contract, from NSE) comes right after Momentum in every stock list unless lot={false}
export const MomTh = ({ sp, lot = true }) => <><SortTh label="Momentum" k="~mom" {...sp} num title={MOM_TIP} />
  {lot && <LotTh sp={sp} />}</>
export function MomTd({ symbol, score, lot = true }) {  // score: a list that brings its own (Recent IPOs)
  useContext(VolCtx)  // redraw with the live list
  const v = score !== undefined ? score : LIVE.map[symbol]?.mom
  return <>{isNum(v) ? <td className={'num mom ' + (v >= 55 ? 'up' : v <= 45 ? 'down' : '') + (v >= 70 || v <= 30 ? ' strong' : '')} title={momWord(v) + ': ' + v + ' out of 100'}>{v}<small>{momWord(v)}</small></td> : <td className="num muted">—</td>}
    {lot && <LotTd symbol={symbol} />}</>
}
export function VolTh({ sp, mom = true, lot }) {
  return <><SortTh label="Vol vs 5D" k="~vol" {...sp} num title={VOL5_TIP} />{mom && <MomTh sp={sp} lot={lot} />}</>
}
export function VolTd({ symbol, mom = true, lot }) {
  return <><Vol5 symbol={symbol} />{mom && <MomTd symbol={symbol} lot={lot} />}</>
}
function Vol5({ symbol }) {
  const live = useContext(VolCtx)[symbol], y = useY52(isNum(live) ? null : symbol)
  const v = isNum(live) ? live : y?.[2]
  if (!isNum(v)) return <td className="num muted">{y ? '—' : '…'}</td>
  return <td className={'num ' + (v >= 1.5 ? 'up strong' : 'muted')} title={isNum(live) ? undefined : 'Full day of ' + y[3] + ' vs the 5 sessions before it (NSE)'}>{v.toFixed(2)}×{isNum(live) ? '' : '*'}</td>
}
// 52-week high / low columns sort by how far the price is from them
const far52 = (r, i) => {
  if (isNum(r.from_high_1y) && isNum(r.from_low_1y)) return i ? r.from_low_1y : r.from_high_1y  // crypto rows carry their own
  const s = LIVE.map[r.symbol] || r, y = Y52.map[r.symbol], p = s.ltp
  if (!y || !isNum(p)) return null
  const hi = Math.max(y[0], s.high || s.day_high || 0, p), lo = Math.min(y[1], ...[s.low || s.day_low, p].filter(v => v > 0))
  return i ? (p - lo) / lo * 100 : (p - hi) / hi * 100
}
Object.assign(SORT_COLS, { '~vol': r => LIVE.map[r.symbol]?.vol_ratio ?? Y52.map[r.symbol]?.[2], '~mom': r => LIVE.map[r.symbol]?.mom, '~lot': r => LIVE.map[r.symbol]?.lot, '~ph': r => far52(r, 0), '~pl': r => far52(r, 1) })
export function Y52Th({ note = '', sp }) {
  return <><SortTh label="52W High" k="~ph" {...sp} num title={'52-week high (today included) and how far below it the price is: (LTP − 52W high) ÷ 52W high × 100. Sorts by that distance' + note} />
    <SortTh label="52W Low" k="~pl" {...sp} num defaultDir="asc" title={'52-week low (today included) and how far above it the price is: (LTP − 52W low) ÷ 52W low × 100. Sorts by that distance' + note} /></>
}
// Two facts for a stock drawer: ['52W High', '1,234 (−2.00%)'], ['52W Low', ...]
export function useY52Facts(s) {
  const y = useY52(s?.symbol), ltp = s?.ltp
  const mom = LIVE.map[s?.symbol]?.mom, m = isNum(mom) ? [['Momentum', <span title={MOM_TIP}><span className={mom >= 55 ? 'up' : mom <= 45 ? 'down' : ''}>{mom}/100</span> <span className="muted">({momWord(mom)})</span></span>]] : []
  if (!y || !isNum(ltp)) return [['52W High', '…'], ['52W Low', '…'], ...m]
  const hi = Math.max(y[0], s.high || s.day_high || 0, ltp), lo = Math.min(y[1], ...[s.low || s.day_low, ltp].filter(v => v > 0))
  const ph = (ltp - hi) / hi * 100, pl = (ltp - lo) / lo * 100
  return [['52W High', <span title="(LTP − 52W high) ÷ 52W high × 100">{fmtNum(hi)} <span className={tone(ph)}>({fmtPct(ph)})</span></span>],
    ['52W Low', <span title="(LTP − 52W low) ÷ 52W low × 100">{fmtNum(lo)} <span className={tone(pl)}>({fmtPct(pl)})</span></span>], ...m]
}
// s: a stock row with symbol and ltp (today's high / low folded in when the row has them)
// y: [high, low] given by the caller (crypto: from its own 1-year candles, no stock lookup); fmt: level format
export function Y52Td({ s, ltp = s?.ltp, y: given, own = false, fmt = v => Math.round(v).toLocaleString('en-IN') }) {
  const fetched = useY52(own ? null : s?.symbol), y = own ? given : fetched
  if (!isNum(ltp)) return <><td className="num muted">—</td><td className="num muted">—</td></>
  if (!y) return <><td className="num muted">…</td><td className="num muted">…</td></>
  const hi = Math.max(y[0], s.high || s.day_high || 0, ltp), lo = Math.min(y[1], ...[s.low || s.day_low, ltp].filter(v => v > 0))
  const ph = (ltp - hi) / hi * 100, pl = (ltp - lo) / lo * 100
  return <><td className="num y52" title={'52-week high ' + fmt(hi)}>{fmt(hi)} <span className={'num ' + tone(ph)}>{fmtPct(ph)}</span></td>
    <td className="num y52" title={'52-week low ' + fmt(lo)}>{fmt(lo)} <span className={'num ' + tone(pl)}>{fmtPct(pl)}</span></td></>
}

// ORB signal vs the 52-week range (stock and crypto ORB tables). fromHigh ≤ 0, fromLow ≥ 0 (in %).
export const NEAR52_HIGH = 3, NEAR52_LOW = 5
export function orb52(signal, fromHigh, fromLow) {
  const nh = isNum(fromHigh) && fromHigh >= -NEAR52_HIGH, nl = isNum(fromLow) && fromLow <= NEAR52_LOW
  if (signal === 'BREAKOUT' && nh) return { k: 'hi', rank: 1, tone: 'up', text: '▲ Breakout near 52W high', tip: `Breaking out within ${NEAR52_HIGH}% of its 52-week high: also pushing into a 1-year high` }
  if (signal === 'BREAKDOWN' && nl) return { k: 'lo', rank: 1, tone: 'down', text: '▼ Breakdown near 52W low', tip: `Breaking down within ${NEAR52_LOW}% of its 52-week low: also falling to a 1-year low` }
  if (signal === 'BREAKOUT' && nl) return { k: 'bounce', rank: 2, tone: 'up', text: '▲ Bounce off 52W low', tip: `Breaking out while within ${NEAR52_LOW}% of its 52-week low` }
  if (signal === 'BREAKDOWN' && nh) return { k: 'turn', rank: 2, tone: 'down', text: '▼ Turning from 52W high', tip: `Breaking down while within ${NEAR52_HIGH}% of its 52-week high` }
  return null
}
// "52W" filter for ORB tables: all / near the 52W high / near the 52W low
export const near52 = (v, fromHigh, fromLow) => v === 'high' ? isNum(fromHigh) && fromHigh >= -NEAR52_HIGH : v === 'low' ? isNum(fromLow) && fromLow <= NEAR52_LOW : true
export const NEAR52_OPTS = [{ value: 'all', label: '52W: All', title: 'No 52-week filter' }, { value: 'high', label: 'Near 52W high', tone: 'up', title: `Within ${NEAR52_HIGH}% below the 52-week high` }, { value: 'low', label: 'Near 52W low', tone: 'down', title: `Within ${NEAR52_LOW}% above the 52-week low` }]
// A price move vs the 52-week range (Top Movers): chg = the move shown
export function move52(chg, fromHigh, fromLow) {
  const nh = isNum(fromHigh) && fromHigh >= -NEAR52_HIGH, nl = isNum(fromLow) && fromLow <= NEAR52_LOW
  if (chg > 0 && nh) return { rank: 1, tone: 'up', text: '▲ Rising near 52W high', tip: `Up and within ${NEAR52_HIGH}% of its 52-week high` }
  if (chg < 0 && nl) return { rank: 1, tone: 'down', text: '▼ Falling near 52W low', tip: `Down and within ${NEAR52_LOW}% of its 52-week low` }
  if (chg > 0 && nl) return { rank: 2, tone: 'up', text: '▲ Bouncing off 52W low', tip: `Up while within ${NEAR52_LOW}% of its 52-week low` }
  if (chg < 0 && nh) return { rank: 2, tone: 'down', text: '▼ Turning from 52W high', tip: `Down while within ${NEAR52_HIGH}% of its 52-week high` }
  if (nh) return { rank: 3, tone: 'up', text: '▲ Near 52W high', tip: `Within ${NEAR52_HIGH}% of its 52-week high` }
  if (nl) return { rank: 3, tone: 'down', text: '▼ Near 52W low', tip: `Within ${NEAR52_LOW}% of its 52-week low` }
  return null
}
