import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Empty, move52, NEAR52_OPTS, near52, Seg, SortTh, useSort } from './components.jsx'
import { api, isNum, istTime, sortRows, usePoll, useSessionState } from './lib.js'
import { ChartView } from './Chart.jsx'
import { CRYPTO } from './CryptoOptions.jsx'

// Crypto -> live views: Live Chart (OKX candles; CoinGecko for coins OKX doesn't list), CoinGecko Trending (most-searched coins) and DEX Pools (GeckoTerminal trending pools
// with a basic safety screen). Read-only market data, not a buy/sell recommendation.

const fmtPx = v => {
  if (!isNum(v)) return '—'
  const d = v >= 1000 ? 2 : v >= 1 ? 3 : v >= 0.01 ? 5 : 8
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d })
}
const fmtBig = v => !isNum(v) ? '—' : '$' + (v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'K' : v.toFixed(0))
const pct = (v, d = 2) => isNum(v) ? <span className={v > 0 ? 'up' : v < 0 ? 'down' : ''}>{v > 0 ? '+' : ''}{Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(d)}%</span> : '—'
const IST = { timeZone: 'Asia/Kolkata', hour12: false }
const ago = iso => { if (!iso) return '—'; const s = Math.max(0, (Date.now() - new Date(iso)) / 1000); return s < 60 ? `${s.toFixed(0)}s ago` : s < 3600 ? `${(s / 60).toFixed(0)}m ago` : `${(s / 3600).toFixed(1)}h ago` }

// Open a coin in the Live Chart from any crypto tab (provided by the Crypto page).
export const ChartCtx = createContext(null)
export function ChartBtn({ symbol, id }) {
  const open = useContext(ChartCtx)
  return open ? <button className="chart-btn" title={`Open ${symbol} in the Live Chart`} aria-label={`Live chart ${symbol}`}
    onClick={e => { e.preventDefault(); e.stopPropagation(); open(symbol, id) }}><svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
      <path d="M3 2v10M7 4v8M11 1v9" stroke="currentColor" strokeWidth="1" /><rect x="1.8" y="5" width="2.4" height="4" fill="currentColor" />
      <rect x="5.8" y="6" width="2.4" height="3.5" fill="currentColor" /><rect x="9.8" y="3" width="2.4" height="4" fill="currentColor" /></svg></button> : null
}

// ---- Live chart (shared chart component, OKX / CoinGecko data) -------------------------------
const pxShort = v => !isNum(v) ? '—' : v >= 1000 ? '$' + Math.round(v).toLocaleString('en-US') : fmtPx(v)

export function LiveChart({ coins, allCoins = coins, bias }) {
  const [sym, setSym] = useSessionState('clive.sym', 'BTC')
  const [cgId, setCgId] = useSessionState('clive.id', '')
  // Dropdown = the coins of the Top 5 / 20 / 50 / 100 filter (plus the coin on screen if it came from elsewhere).
  const opts = useMemo(() => {
    const list = coins.map(c => ({ symbol: c.symbol, name: c.name, id: c.id }))
    if (!list.some(c => c.symbol === sym)) { const c = allCoins.find(c => c.symbol === sym); list.unshift({ symbol: sym, name: c?.name || '', id: c?.id || cgId }) }
    return list
  }, [coins, allCoins, sym, cgId])
  const coin = allCoins.find(c => c.symbol === sym)
  return <ChartView prefix="clive" label="Coin" opts={opts} sym={sym}
    onPick={s => { const c = opts.find(c => c.symbol === s); setSym(s); setCgId(c?.id || '') }}
    candlesUrl={(s, tf, before) => `/api/crypto/candles?symbol=${encodeURIComponent(s)}&tf=${tf}` + (before ? `&before=${before}` : `&id=${encodeURIComponent(cgId)}`)}
    indUrl={s => '/api/crypto/indicators?symbol=' + encodeURIComponent(s)}
    fmt={fmtPx} fmtShort={pxShort} pollMs={5000} indSource="OKX candles; 3h built from 1h"
    fallback={d => d.source === 'CoinGecko'}
    sourceLine={d => d.source === 'CoinGecko' ? `CoinGecko ${sym}/USD · ${d.bar} candles (${sym} is not on OKX) · refreshes every 2 min` : `OKX ${sym}/USDT · refreshes every 5 sec`}
    head={coin && <span className="muted small">Today {isNum(coin.pct_day) ? (coin.pct_day > 0 ? '+' : '') + coin.pct_day.toFixed(2) + '%' : '—'} · 24h {isNum(coin.pct_24h) ? (coin.pct_24h > 0 ? '+' : '') + coin.pct_24h.toFixed(2) + '%' : '—'}
      {isNum(coin.high_1y) && <> · 52W H {pxShort(coin.high_1y)} {pct(coin.from_high_1y)} · 52W L {pxShort(coin.low_1y)} {pct(coin.from_low_1y)}</>}</span>}
    y52={coin && isNum(coin.high_1y) && isNum(coin.low_1y) ? [coin.high_1y, coin.low_1y] : null}
    bias={bias} biasName="Crypto Bias" chainUrl={['BTC', 'ETH', 'SOL', 'XRP'].includes(sym) ? s => '/api/crypto/options?ccy=' + s : null}
    optMarket={CRYPTO}
    optNote={['BTC', 'ETH', 'SOL', 'XRP'].includes(sym) ? `${sym} options trade on Deribit — strikes below come from its live chain (payoff calculator in the Options tab).` : `${sym} has no listed options on Deribit (BTC, ETH, SOL and XRP do).`}
    note="The coin list follows the Top 5 / 20 / 50 / 100 choice. Coins not on OKX chart from CoinGecko (30-min candles, or 4-hour on 1D / 1W / 1M; no volume or older history)." />
}

// ---- CoinGecko trending ---------------------------------------------------------------------
const money = s => { const m = /([\d,.]+)\s*([KMBT]?)/i.exec(s || ''); return m ? +m[1].replace(/,/g, '') * ({ K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[m[2].toUpperCase()] || 1) : null }  // '$1.2B' -> number
export function CgTrending({ coins }) {
  const sp = useSort('pos', 'asc')
  const res = usePoll(() => api('/api/crypto/trending'), 120000, [])
  const d = res.data
  const onList = new Set(coins.map(c => c.id))
  const [f52, setF52] = useSessionState('cgt.f52', 'all')  // 52W switch
  // 52W from OKX (backend); a Top-100 coin not on OKX falls back to the coin list's own 52W levels
  const byId = Object.fromEntries(coins.map(c => [c.id, c]))
  const rows = d ? sortRows(d.rows.map(r => { const c = byId[r.id]; return !isNum(r.high_1y) && c && isNum(c.high_1y) ? { ...r, high_1y: c.high_1y, low_1y: c.low_1y, from_high_1y: c.from_high_1y, from_low_1y: c.from_low_1y } : r })
    .filter(r => near52(f52, r.from_high_1y, r.from_low_1y)), sp.sort.key, sp.sort.dir, { cap: r => money(r.market_cap), vol: r => money(r.volume),
      read: r => { const x = move52(r.pct_24h, r.from_high_1y, r.from_low_1y); return x ? (x.text[0] === '▲' ? 1 : x.text[0] === '▼' ? -1 : 0) : null } }) : []
  return <div>
    <div className="toolbar"><Seg value={f52} onChange={setF52} options={NEAR52_OPTS} /><span className="muted small">Most-searched coins on CoinGecko in the last 24 hours — where attention is moving, not a quality signal · refreshes every 2 min{d ? ` · updated ${istTime(d.fetched_at)} IST` : ''}</span></div>
    {!d ? <Empty>{res.error || 'Loading trending coins…'}</Empty> : <div className="tbl-wrap trend-wrap"><table className="tbl">
      <thead><tr><SortTh label="#" k="pos" {...sp} num defaultDir="asc" /><SortTh label="Coin" k="symbol" {...sp} defaultDir="asc" /><SortTh label="Market-cap rank" k="rank" {...sp} num defaultDir="asc" /><SortTh label="Price" k="price" {...sp} num /><SortTh label="24h %" k="pct_24h" {...sp} num /><SortTh label="52W High" k="from_high_1y" {...sp} num title="Highest daily price of the last 52 weeks (OKX) and how far below it the price is" /><SortTh label="52W Low" k="from_low_1y" {...sp} num defaultDir="asc" title="Lowest daily price of the last 52 weeks (OKX) and how far above it the price is" /><SortTh label="52W read" k="read" {...sp} title="The 24h move vs the 52-week range" /><SortTh label="Market cap" k="cap" {...sp} num /><SortTh label="24h Volume" k="vol" {...sp} num /><th /></tr></thead>
      <tbody>{!rows.length && <tr><td colSpan={11} className="muted">No trending coin is that close to its 52-week {f52 === 'high' ? 'high' : 'low'} right now.</td></tr>}
        {rows.map(r => <tr key={r.id}>
        <td className="num muted">{r.pos}</td>
        <td><a className="tv-link strong" href={`https://www.coingecko.com/en/coins/${r.id}`} target="_blank" rel="noopener noreferrer">
          {r.thumb && <img src={r.thumb} alt="" className="coin-ico" />}{r.symbol}<span className="ext">↗</span></a> <ChartBtn symbol={r.symbol} id={r.id} /> <span className="muted small">{r.name}</span></td>
        <td className="num">{r.rank ? '#' + r.rank : '—'}</td>
        <td className="num strong">{fmtPx(r.price)}</td><td className="num">{pct(r.pct_24h)}</td>
        {isNum(r.high_1y) ? <><td className="num y52">{fmtPx(r.high_1y)} {pct(r.from_high_1y)}</td><td className="num y52">{fmtPx(r.low_1y)} {pct(r.from_low_1y)}</td></>
          : <td colSpan={2} className="muted small" title="52-week levels come from OKX daily candles; this coin is not on OKX">not on OKX</td>}
        {(x => <td className={x ? x.tone + ' strong small' : 'muted'} title={x?.tip}>{x ? x.text : '—'}</td>)(move52(r.pct_24h, r.from_high_1y, r.from_low_1y))}
        <td className="num">{r.market_cap || '—'}</td><td className="num">{r.volume || '—'}</td>
        <td className="small">{onList.has(r.id) ? <span className="chip">in Top 100</span> : r.rank && r.rank > 500 ? <span className="chip warn" title="Small coin: thin liquidity, large swings">small cap</span> : ''}</td>
      </tr>)}</tbody>
    </table></div>}
  </div>
}

// ---- DEX pools + safety check -----------------------------------------------------------------
const RISK = { ok: ['No flags', 'up'], watch: ['1 flag', 'warn'], high: ['2+ flags', 'down'] }

export function Pools() {
  const res = usePoll(() => api('/api/crypto/pools'), 60000, [])
  const d = res.data
  const [risk, setRisk] = useSessionState('cpools.risk', 'all')
  const [f52, setF52] = useSessionState('cpools.f52', 'all')  // 52W switch
  const [sort, setSort] = useState({ key: 'volume', dir: 'desc' })
  const rows = useMemo(() => d ? sortRows(d.rows.filter(r => (risk === 'all' || r.risk === risk) && near52(f52, r.from_high_1y, r.from_low_1y))
    .map(r => { const x = move52(r.pct_24h, r.from_high_1y, r.from_low_1y); return { ...r, r52: x, r52_rank: x ? x.rank : 9 } }), sort.key, sort.dir) : [], [d, risk, sort, f52])
  const since = r => r.days_1y < 365 ? `since launch (${r.days_1y}d of data)` : 'last 52 weeks'
  const sp = { sort, setSort }
  const n = k => d ? d.rows.filter(r => r.risk === k).length : 0
  return <div>
    <div className="toolbar">
      <Seg value={risk} onChange={setRisk} options={[{ value: 'all', label: 'All' }, { value: 'ok', label: `No flags (${n('ok')})`, tone: 'up' }, { value: 'watch', label: `1 flag (${n('watch')})` }, { value: 'high', label: `2+ flags (${n('high')})`, tone: 'down' }]} />
      <Seg value={f52} onChange={setF52} options={NEAR52_OPTS} />
      <span className="muted small">GeckoTerminal trending on-chain pools (all networks) · refreshes every minute{d ? ` · updated ${istTime(d.fetched_at)} IST` : ''}</span>
    </div>
    {!d ? <Empty>{res.error || 'Loading DEX pools…'}</Empty> : <>
      <div className="tbl-wrap trend-wrap"><table className="tbl">
        <thead><tr>
          <SortTh label="Pool" k="name" {...sp} defaultDir="asc" /><SortTh label="Network · DEX" k="network" {...sp} defaultDir="asc" />
          <SortTh label="Price" k="price" {...sp} num /><SortTh label="1h %" k="pct_1h" {...sp} num /><SortTh label="24h %" k="pct_24h" {...sp} num />
          <SortTh label="52W High" k="from_high_1y" {...sp} num title="Highest daily price of the last 52 weeks, or since the pool launched if younger (GeckoTerminal), and how far below it the price is" />
          <SortTh label="52W Low" k="from_low_1y" {...sp} num title="Lowest daily price of the last 52 weeks, or since launch, and how far above it the price is" />
          <SortTh label="52W read" k="r52_rank" {...sp} defaultDir="asc" title="The 24h move vs the 52-week range" />
          <SortTh label="Liquidity" k="liquidity" {...sp} num title="USD locked in the pool; low liquidity = big price impact and easy to manipulate" />
          <SortTh label="24h Volume" k="volume" {...sp} num /><SortTh label="Buys / Sells 24h" k="buys" {...sp} num />
          <SortTh label="Age" k="age_h" {...sp} num defaultDir="asc" /><SortTh label="Safety check" k="risk" {...sp} defaultDir="asc" />
        </tr></thead>
        <tbody>{rows.map(r => <tr key={r.url}>
          <td><a className="tv-link strong" href={r.url} target="_blank" rel="noopener noreferrer">{r.name}<span className="ext">↗</span></a></td>
          <td className="muted small">{r.network} · {r.dex}</td>
          <td className="num">{fmtPx(r.price)}</td><td className="num">{pct(r.pct_1h, 1)}</td><td className="num">{pct(r.pct_24h, 1)}</td>
          {isNum(r.high_1y) ? <><td className="num y52" title={'High ' + since(r)}>{fmtPx(r.high_1y)} {pct(r.from_high_1y, 1)}{r.days_1y < 365 && <sup className="muted">*</sup>}</td>
            <td className="num y52" title={'Low ' + since(r)}>{fmtPx(r.low_1y)} {pct(r.from_low_1y, 1)}{r.days_1y < 365 && <sup className="muted">*</sup>}</td></>
            : <td colSpan={2} className="muted small" title="Loading from GeckoTerminal (a few pools per minute)">loading…</td>}
          <td className={r.r52 ? r.r52.tone + ' strong small' : 'muted'} title={r.r52?.tip}>{r.r52 ? r.r52.text : '—'}</td>
          <td className="num">{fmtBig(r.liquidity)}</td><td className="num">{fmtBig(r.volume)}</td>
          <td className="num">{r.buys.toLocaleString('en-US')} / {r.sells.toLocaleString('en-US')}</td>
          <td className="num">{!isNum(r.age_h) ? '—' : r.age_h < 48 ? r.age_h.toFixed(0) + 'h' : (r.age_h / 24).toFixed(0) + 'd'}</td>
          <td className="small"><span className={'chip ' + RISK[r.risk][1]}>{RISK[r.risk][0]}</span>{r.flags.length > 0 && <div className="muted pool-flags">{r.flags.join(' · ')}</div>}</td>
        </tr>)}</tbody>
      </table></div>
      <div className="note-box small">
        <b>Safety check</b> (from CoinGecko's bot-screening rules, shown as warnings only): liquidity under ${d.rules.min_liquidity / 1000}K, 24h volume under ${d.rules.min_volume / 1000}K,
        fewer than {d.rules.min_buys} buys in 24h, almost no sells (possible honeypot — tokens that can be bought but not sold), pool younger than {d.rules.new_hours}h, or volume far above liquidity (possible wash trading).
        <div><b>52W High / Low</b> = highest / lowest daily price of the pool's token over the last 52 weeks (GeckoTerminal daily candles). * = the pool is younger than a year, so it is the high / low since launch. New pools load a few per minute.</div>
        <div className="muted">“No flags” does not mean safe: DEX tokens can still be scams or lose most of their value quickly.</div>
      </div>
    </>}
  </div>
}
