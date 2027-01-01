// The 20 classic chart signals, found on any candle list [{t,o,h,l,c,v}] (Live Chart: stocks and crypto, every timeframe).
// Sizes are measured in "ATR" (the average candle range of the last 14), so one set of rules fits 1-minute and monthly candles.
// Shapes, not buy / sell signals.
export const SIGNALS = [  // [key, tag on the chart, name, side, group, what it is]
  ['up', '', 'Uptrend', 'bull', 'Trend & levels', 'Higher highs and higher lows. The line joins the last two lows'],
  ['down', '', 'Downtrend', 'bear', 'Trend & levels', 'Lower highs and lower lows. The line joins the last two highs'],
  ['sup', '', 'Support', 'bull', 'Trend & levels', 'A price below the market where falls stopped two or more times'],
  ['res', '', 'Resistance', 'bear', 'Trend & levels', 'A price above the market where rises stopped two or more times'],
  ['dt', '', 'Double Top', 'bear', 'Reversal shapes', 'Two tops at about the same price, then a close below the low between them'],
  ['db', '', 'Double Bottom', 'bull', 'Reversal shapes', 'Two bottoms at about the same price, then a close above the high between them'],
  ['hs', '', 'Head & Shoulders', 'bear', 'Reversal shapes', 'A high top between two lower ones, then a close below the neckline'],
  ['ihs', '', 'Inverse H & S', 'bull', 'Reversal shapes', 'A deep bottom between two higher ones, then a close above the neckline'],
  ['bf', '', 'Bullish Flag', 'bull', 'Continuation shapes', 'A sharp rise, a small drift down, then a close above the drift'],
  ['brf', '', 'Bearish Flag', 'bear', 'Continuation shapes', 'A sharp fall, a small drift up, then a close below the drift'],
  ['at', '', 'Ascending Triangle', 'bull', 'Continuation shapes', 'Flat tops with rising lows, then a close above the tops'],
  ['det', '', 'Descending Triangle', 'bear', 'Continuation shapes', 'Flat bottoms with falling highs, then a close below the bottoms'],
  ['st', '', 'Spinning Top', 'flat', 'Candles', 'Small body with a shadow on both sides: nobody is winning'],
  ['dj', '', 'Doji', 'flat', 'Candles', 'Open and close almost equal: indecision'],
  ['be', 'BE', 'Bullish Engulfing', 'bull', 'Candles', 'After a fall, a green body that covers the red body before it'],
  ['bre', 'BE', 'Bearish Engulfing', 'bear', 'Candles', 'After a rise, a red body that covers the green body before it'],
  ['hm', 'H', 'Hammer', 'bull', 'Candles', 'After a fall, a small body on top of a long lower shadow'],
  ['hg', 'HM', 'Hanging Man', 'bear', 'Candles', 'The hammer shape after a rise: selling is showing up'],
  ['ms', 'MS', 'Morning Star', 'bull', 'Candles', 'After a fall: big red, small candle, then a strong green one'],
  ['es', 'ES', 'Evening Star', 'bear', 'Candles', 'After a rise: big green, small candle, then a strong red one'],
]
export const SIG = Object.fromEntries(SIGNALS.map(([k, tag, name, side, group, tip]) => [k, { k, tag, name, side, group, tip }]))

function atrOf(cs, n = 14) {  // average high-low range of the n candles before each one (the candle itself left out)
  const out = [], q = []
  let sum = 0
  for (const c of cs) {
    out.push(q.length ? sum / q.length : c.h - c.l)
    q.push(c.h - c.l); sum += c.h - c.l
    if (q.length > n) sum -= q.shift()
  }
  return out
}

// One signal per candle at most: three-candle shapes first, then two, then one.
function candleSignals(cs, atr) {
  const out = []
  for (let i = 7; i < cs.length; i++) {
    const a = atr[i], c = cs[i], p = cs[i - 1], q = cs[i - 2], rng = c.h - c.l
    if (!(a > 0) || rng <= 0) continue
    const body = Math.abs(c.c - c.o), up = c.h - Math.max(c.o, c.c), dn = Math.min(c.o, c.c) - c.l, green = c.c > c.o, red = c.c < c.o
    const pb = Math.abs(p.c - p.o), qb = Math.abs(q.c - q.o), slip = a * 0.08
    // the move into the shape: 5 candles, ending just before it starts
    const into = n => { const m = cs[i - n].c - cs[Math.max(0, i - n - 5)].c; return m >= 1.5 * a ? 1 : m <= -1.5 * a ? -1 : 0 }
    const add = k => out.push({ k, i, from: i - ({ ms: 2, es: 2, be: 1, bre: 1 }[k] || 0) })
    if (qb >= 0.6 * a && pb <= 0.35 * qb && body >= 0.5 * qb && q.c < q.o && green && c.c >= (q.o + q.c) / 2 && Math.min(p.l, c.l) <= q.c && into(2) <= 0 && into(1) < 0) add('ms')
    else if (qb >= 0.6 * a && pb <= 0.35 * qb && body >= 0.5 * qb && q.c > q.o && red && c.c <= (q.o + q.c) / 2 && Math.max(p.h, c.h) >= q.c && into(2) >= 0 && into(1) > 0) add('es')
    else if (pb >= 0.25 * a && body > pb && body >= 0.5 * a && p.c < p.o && green && c.o <= p.c + slip && c.c >= p.o && into(1) < 0) add('be')
    else if (pb >= 0.25 * a && body > pb && body >= 0.5 * a && p.c > p.o && red && c.o >= p.c - slip && c.c <= p.o && into(1) > 0) add('bre')
    else if (rng >= 0.6 * a && body > 0.05 * rng && dn >= 2 * body && dn >= 0.55 * rng && up <= 0.15 * rng && into(1)) add(into(1) < 0 ? 'hm' : 'hg')
    else if (body <= 0.1 * rng && rng >= 0.5 * a) add('dj')
    else if (body <= 0.35 * rng && up >= 0.25 * rng && dn >= 0.25 * rng && rng >= 0.7 * a) add('st')
  }
  return out
}

// Swing highs and lows: a turn counts once price has moved 2 ATR away from it. The last one may still move.
function swings(cs, atr, mult = 2) {
  const out = []
  let dir = 0, hi = 0, lo = 0
  for (let i = 1; i < cs.length; i++) {
    const need = mult * atr[i]
    if (dir >= 0 && cs[i].h > cs[hi].h) hi = i
    if (dir <= 0 && cs[i].l < cs[lo].l) lo = i
    if (dir >= 0 && hi < i && cs[hi].h - cs[i].l >= need) { out.push({ i: hi, p: cs[hi].h, hi: true }); dir = -1; lo = i }
    else if (dir <= 0 && lo < i && cs[i].h - cs[lo].l >= need) { out.push({ i: lo, p: cs[lo].l, hi: false }); dir = 1; hi = i }
  }
  if (dir > 0) out.push({ i: hi, p: cs[hi].h, hi: true, open: true })
  if (dir < 0) out.push({ i: lo, p: cs[lo].l, hi: false, open: true })
  return out
}

const at = (a, b) => i => a.p + (b.p - a.p) * (i - a.i) / (b.i - a.i)  // straight line through two points

// Walk on from a finished shape: 'done' at the first close past the trigger line, null if it fails or runs out of time,
// 'forming' when the candles end before either happens.
function outcome(cs, from, limit, hit, fail) {
  for (let i = from; i < cs.length; i++) {
    if (i > limit) return null
    if (hit(i)) return { state: 'done', i }
    if (fail(i)) return null
  }
  return { state: 'forming', i: cs.length - 1 }
}

// Shapes as drawn for one side; the other side is found on the same candles turned upside down.
function shapes(cs, atr, keys) {
  const out = [], sw = swings(cs, atr), n = cs.length
  for (let j = 1; j < sw.length; j++) {
    const before = sw[j - 1], A = sw[j], B = sw[j + 1], C = sw[j + 2], D = sw[j + 3], E = sw[j + 4]
    if (!A.hi || !B || !C) continue
    const a = atr[C.i]
    // head and shoulders: top, low, higher top, low, top like the first
    if (E && keys.hs) {
      const neck = at(B, D), w = E.i - A.i
      if (C.p >= A.p + a && C.p >= E.p + a && Math.abs(A.p - E.p) <= Math.max(1.5 * a, 0.35 * (C.p - Math.max(B.p, D.p))) && Math.abs(B.p - D.p) <= 1.5 * a
        && before.p < Math.min(B.p, D.p) && E.p > neck(E.i) + 0.5 * a && w >= 10 && w <= 150) {
        const r = outcome(cs, E.i + 1, E.i + w, i => cs[i].c < neck(i), i => cs[i].c > E.p + 0.5 * a)
        if (r) out.push({ k: keys.hs, ...r, from: before.i, lines: [[before, A, B, C, D, E, { i: r.i, p: r.state === 'done' ? cs[r.i].c : neck(r.i) }], [{ i: B.i, p: B.p }, { i: r.i, p: neck(r.i) }]], dash: 1, label: C })
      }
    }
    const level = Math.abs(A.p - C.p) <= 0.8 * a, w = C.i - A.i
    if (!level || w < 6 || w > 120) continue
    const top = Math.max(A.p, C.p)
    // double top: two equal tops after a rise, then a close under the low between them
    if (keys.dt && before.p < B.p && top - B.p >= 2.5 * a) {
      const r = outcome(cs, C.i + 1, C.i + Math.max(w, 15), i => cs[i].c < B.p, i => cs[i].c > top + 0.3 * a)
      if (r) out.push({ k: keys.dt, ...r, from: before.i, lines: [[before, A, B, C, { i: r.i, p: r.state === 'done' ? cs[r.i].c : B.p }], [{ i: A.i, p: B.p }, { i: r.i, p: B.p }]], dash: 1, label: C })
    }
    // ascending triangle: equal tops, a higher second low, then a close above the tops
    if (keys.at && D && D.p >= B.p + a && D.p < top - 0.5 * a) {
      const low = at(B, D), r = outcome(cs, D.i + 1, D.i + Math.max(w, 15), i => cs[i].c > top, i => cs[i].c < low(i) - 0.3 * a)
      if (r && low(r.i) < top + a) out.push({ k: keys.at, ...r, from: A.i, lines: [[{ i: A.i, p: top }, { i: r.i, p: top }], [B, { i: r.i, p: low(r.i) }]], label: { i: A.i, p: top } })
    }
  }
  // flag: a sharp rise (pole) of 5 ATR or more in 3-15 candles, then 5-25 candles drifting sideways or down in a narrow channel
  let free = 0
  for (let p = 6; p < n - 5 && keys.bf; p++) {
    if (p < free) continue
    let top = true
    for (let i = Math.max(0, p - 15); i <= Math.min(n - 1, p + 4); i++) if (cs[i].h > cs[p].h) { top = false; break }
    if (!top) continue
    let s = p
    for (let i = p; i >= Math.max(0, p - 15); i--) if (cs[i].l < cs[s].l) s = i
    const pole = cs[p].h - cs[s].l, a = atr[s] || atr[p]
    if (p - s < 3 || pole < 5 * a) continue
    for (let e = p + 5; e < Math.min(n, p + 26); e++) {
      const xs = [], m = e - p - 1  // closes of the drift so far -> its slope
      for (let i = p + 1; i < e; i++) xs.push(cs[i].c)
      const mx = (m - 1) / 2, my = xs.reduce((t, v) => t + v, 0) / m
      let sxy = 0, sxx = 0
      xs.forEach((v, i) => { sxy += (i - mx) * (v - my); sxx += (i - mx) ** 2 })
      const slope = sxx ? sxy / sxx : 0
      let hi = -Infinity, lo = Infinity, low = Infinity
      for (let i = p + 1; i < e; i++) { hi = Math.max(hi, cs[i].h - slope * i); lo = Math.min(lo, cs[i].l - slope * i); low = Math.min(low, cs[i].l) }
      if (low < cs[p].h - 0.5 * pole) break
      const fits = slope <= 0.02 * a && slope * m >= -0.5 * pole && hi - lo <= 0.45 * pole
      const done = cs[e].c > hi + slope * e, end = e === n - 1
      if (fits && (done || end)) {
        const u = i => hi + slope * i, d = i => lo + slope * i
        out.push({ k: keys.bf, state: done ? 'done' : 'forming', i: e, from: s, lines: [[{ i: s, p: cs[s].l }, { i: p, p: cs[p].h }], [{ i: p, p: u(p) }, { i: e, p: u(e) }], [{ i: p, p: d(p) }, { i: e, p: d(e) }]], label: { i: p, p: cs[p].h } })
        free = e
      }
      if (done) break
    }
  }
  return out
}

const flip = cs => cs.map(c => ({ ...c, o: -c.o, h: -c.l, l: -c.h, c: -c.c }))
const unflip = s => ({ ...s, lines: s.lines.map(l => l.map(q => ({ ...q, p: -q.p }))), label: { ...s.label, p: -s.label.p } })

// Trend from the last two swing highs and lows; nearest support and resistance from swings that stopped at about the same price.
function trendAndLevels(cs, atr) {
  const sw = swings(cs, atr), last = cs.length - 1, px = cs[last].c, a = atr[last], out = []
  const hs = sw.filter(s => s.hi), ls = sw.filter(s => !s.hi), [h1, h2] = hs.slice(-2), [l1, l2] = ls.slice(-2)
  if (h2 && l2) {
    const line = (k, p, q) => out.push({ k, state: 'now', i: last, from: p.i, lines: [[p, { i: last, p: at(p, q)(last) }]], label: q })
    if (h2.p > h1.p && l2.p > l1.p && px >= at(l1, l2)(last) - 0.5 * a) line('up', l1, l2)
    else if (h2.p < h1.p && l2.p < l1.p && px <= at(h1, h2)(last) + 0.5 * a) line('down', h1, h2)
  }
  const level = (k, pts) => {
    let best = null
    for (const s of pts) {
      const near = pts.filter(x => Math.abs(x.p - s.p) <= 0.6 * a), p = near.reduce((t, x) => t + x.p, 0) / near.length
      if (near.length < 2 || (k === 'sup' ? p > px : p < px)) continue
      if (!best || Math.abs(p - px) < Math.abs(best.p - px) - 0.6 * a || (Math.abs(p - best.p) <= 0.6 * a && near.length > best.n)) best = { p, n: near.length, i: near[0].i }
    }
    if (best) out.push({ k, state: 'now', i: last, from: best.i, touches: best.n, price: best.p, lines: [[{ i: best.i, p: best.p }, { i: last, p: best.p }]], label: { i: best.i, p: best.p } })
  }
  const recent = sw.filter(s => s.i >= last - 400 && !s.open)
  level('sup', recent.filter(s => !s.hi)); level('res', recent.filter(s => s.hi))
  return out
}

// {candles: [{k, i, from}], shapes: [{k, state: 'done' | 'forming' | 'now', i, from, lines, label}]}: i = the candle that completes it
export function findSignals(cs) {
  if (!cs || cs.length < 20) return { candles: [], shapes: [] }
  const atr = atrOf(cs), fl = flip(cs)
  // Two shapes ending on the same candle are one event: keep the bigger name (head and shoulders, double, triangle, flag)
  const order = ['hs', 'ihs', 'dt', 'db', 'at', 'det', 'bf', 'brf'], seen = new Set()
  const found = [...shapes(cs, atr, { dt: 'dt', hs: 'hs', bf: 'bf', at: 'at' }), ...shapes(fl, atr, { dt: 'db', hs: 'ihs', bf: 'brf', at: 'det' }).map(unflip)]
    .sort((a, b) => order.indexOf(a.k) - order.indexOf(b.k)).filter(s => { const id = s.i + s.state; return seen.has(id) ? false : seen.add(id) })
  return { candles: candleSignals(cs, atr), shapes: [...trendAndLevels(cs, atr), ...found] }
}
