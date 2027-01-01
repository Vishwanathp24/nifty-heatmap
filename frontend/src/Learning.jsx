import React, { useEffect, useState } from 'react'
import { Seg } from './components.jsx'
import { api } from './lib.js'
import COURSES from './learning-data.json'
import NOTES from './strategy-notes.json'

// Unique YouTube courses: playlists whose videos are fully contained in another
// were dropped, and overlapping playlists from one channel are merged with each
// video listed once (a lesson's `list` names the playlist it came from). A course
// with `list: null` is a single video. Lesson lists were captured from YouTube and
// are played through YouTube's official embedded player.
// Progress and bookmarks are a per-browser convenience (localStorage).

const plist = c => c.list === undefined ? c.id : c.list
const ytUrl = c => plist(c) ? `https://www.youtube.com/playlist?list=${plist(c)}` : `https://www.youtube.com/watch?v=${c.lessons[0].id}`
const lessonQs = (course, lesson) => { const l = lesson.list || plist(course); return l ? `&list=${l}` : '' }

const store = {
  get(key, fallback) { try { const v = localStorage.getItem('nseid:learn:' + key); return v == null ? fallback : JSON.parse(v) } catch { return fallback } },
  set(key, value) { try { localStorage.setItem('nseid:learn:' + key, JSON.stringify(value)) } catch { /* private mode */ } },
}

function seconds(len) {
  if (!len) return 0
  return len.split(':').map(Number).reduce((acc, n) => acc * 60 + n, 0)
}
function hours(total) {
  const h = Math.floor(total / 3600), m = Math.round((total % 3600) / 60)
  return h ? `${h}h ${m}m` : `${m}m`
}

// Player for one course: video, lesson navigation, completion, bookmarks, syllabus.
function CoursePlayer({ course, onProgress }) {
  const n = course.lessons.length
  const [idx, setIdx] = useState(() => Math.min(store.get('pos:' + course.id, 0), n - 1))
  const [done, setDone] = useState(() => new Set(store.get('done:' + course.id, [])))
  const [marks, setMarks] = useState(() => new Set(store.get('marks:' + course.id, [])))
  const lesson = course.lessons[idx]
  const pct = Math.round(done.size / n * 100)
  const go = i => { const j = Math.max(0, Math.min(n - 1, i)); setIdx(j); store.set('pos:' + course.id, j) }
  const toggle = (set, setter, key, id) => {
    const next = new Set(set)
    next.has(id) ? next.delete(id) : next.add(id)
    setter(next); store.set(key + ':' + course.id, [...next])
    if (key === 'done') onProgress()
  }
  return <div className="cp">
    <div className="player-card">
      <div className="player-frame">
        <iframe key={lesson.id} src={`https://www.youtube-nocookie.com/embed/${lesson.id}?rel=0${lessonQs(course, lesson)}`} title={lesson.title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
      </div>
      <div className="player-body">
        <div className="muted">Lesson {idx + 1} / {n}</div>
        <div className="player-title">{lesson.title}</div>
        <div className="player-nav">
          <button className="btn" disabled={idx === 0} onClick={() => go(idx - 1)}>← Previous Lesson</button>
          <button className={'btn complete' + (done.has(lesson.id) ? ' is-done' : '')} onClick={() => toggle(done, setDone, 'done', lesson.id)}>
            {done.has(lesson.id) ? '✓ Completed' : '✓ Mark Complete'}</button>
          <button className="btn" disabled={idx === n - 1} onClick={() => go(idx + 1)}>Next Lesson →</button>
        </div>
        <div className="player-links">
          <button className="link-btn" onClick={() => toggle(marks, setMarks, 'marks', lesson.id)}>{marks.has(lesson.id) ? '★ Bookmarked' : '☆ Bookmark lesson'}</button>
          <a href={`https://www.youtube.com/watch?v=${lesson.id}${lessonQs(course, lesson)}`} target="_blank" rel="noopener noreferrer">Watch on YouTube ↗</a>
        </div>
        <div className="progress"><span style={{ width: pct + '%' }} /></div>
        <div className="muted small">Course progress: <b>{pct}%</b> · {done.size}/{n} lessons · saved in this browser</div>
      </div>
    </div>
    <div className="cp-side">
      <div className="syllabus-h">Lessons <span className="muted small">{n} · {done.size} completed{marks.size ? ` · ${marks.size} bookmarked` : ''}</span></div>
      <ol className="syllabus">
        {course.lessons.map((l, i) => <li key={l.id} className={(i === idx ? 'current ' : '') + (done.has(l.id) ? 'done' : '')}>
          <button onClick={() => go(i)}>
            <span className="ls-num">{done.has(l.id) ? '✓' : i + 1}</span>
            <span className="ls-title">{l.title}{marks.has(l.id) && <span className="ls-mark" title="Bookmarked"> ★</span>}</span>
            <span className="ls-len">{l.len || ''}</span>
          </button>
        </li>)}
      </ol>
      <p className="muted small">▶ Video credit: <a href={ytUrl(course)} target="_blank" rel="noopener noreferrer">{course.channel}</a> (YouTube), via YouTube's official embedded player.</p>
    </div>
  </div>
}

const CATEGORIES = [
  ['buying', 'Option Buying'],
  ['selling', 'Option Selling'],
  ['strategy', 'Strategy'],
  ['screeners', 'Screeners'],
  ['basics', 'Basics', 'stock market, futures & F&O foundations'],
  ['notes', 'Strategy Notes', 'short notes to read'],
]

// Strategy Notes: our own short summaries (strategy-notes.json) of CA Kaushal Somani's free PDFs. The PDFs are
// their work, so each note credits and links the original post and the files are not hosted here.
// c topic · l level · t title · m market · tf chart / time · i idea · s steps · x stop loss · e exit · d the author's data · k keep in mind
const TOPICS = [['start', 'Start Here'], ['risk', 'Risk & Money'], ['open', 'Opening Hour'], ['trend', 'Trend & Pullback'], ['ind', 'Indicators'], ['break', 'Breakouts'], ['trap', 'Traps & Zones'], ['opt', 'Options & Expiry']]
// w in each note: what you do in it, as its PDF says (a note can have two)
const WAYS = { buy: ['Option Buying', 'You buy a call or a put'], sell: ['Option Selling', 'You sell options: needs margin, and a loss can be large without a hedge'], fut: ['Stocks & Futures', 'You buy or short the stock or future itself'], gen: ['General', 'Habits, risk, tax and market basics: no trade to take'] }
const LEVELS = { 1: 'Easy', 2: 'Medium', 3: 'Advanced' }
const WORDS = [
  ['Call / Put side', 'a call gains when the price rises, a put gains when it falls'], ['Stop loss', 'the price where you accept the loss and get out'],
  ['Risk', 'the distance from entry to stop loss; "2 times the risk" is a target twice that far'], ['ATM / ITM / OTM', 'strike at / inside / outside the current price'],
  ['Premium', 'the price of an option'], ['EMA', 'average price that gives recent candles more weight'], ['VWAP', 'the day’s average price, weighted by volume'],
  ['OI', 'open interest: contracts still open'], ['Trail', 'move the stop loss along as the price goes your way'], ['Hedge', 'a second position that limits the loss of the first'],
]
// One infographic per note (file name = note id), loaded only when the note is opened
const ART = Object.fromEntries(Object.entries(import.meta.glob('./note-art/*.svg', { eager: true, import: 'default', query: '?url&no-inline' })).map(([f, url]) => [f.match(/(\d+)\.svg$/)[1], url]))

// favs: ids starred in this browser; favOnly = the Favourites tab (same list, starred notes only)
function StrategyNotes({ favs, toggleFav, favOnly }) {
  const all = favOnly ? NOTES.filter(n => favs.has(n.id)) : NOTES
  const [topic, setTopic] = useState(() => favOnly ? 'all' : store.get('noteTopic', 'all'))
  const [level, setLevel] = useState(0)
  const [way, setWay] = useState(() => favOnly ? 'all' : store.get('noteWay', 'all'))
  const pickWay = v => { setWay(v); if (!favOnly) store.set('noteWay', v) }
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(null)
  const [read, setRead] = useState(() => new Set(store.get('notesRead', [])))
  // PDFs this computer can open in a browser tab (none on the public site: there the link goes to the original post)
  const [pdfs, setPdfs] = useState(() => new Set())
  useEffect(() => { let on = true; api('/api/note-pdfs').then(r => on && setPdfs(new Set(r.ids))).catch(() => {}); return () => { on = false } }, [])
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const found = all.filter(n => (!level || n.l === level) && words.every(w => [n.t, n.m, n.tf, n.i, ...n.s].join(' ').toLowerCase().includes(w)))
  const match = found.filter(n => way === 'all' || n.w.includes(way))
  const pick = v => { setTopic(v); if (!favOnly) store.set('noteTopic', v) }
  const mark = id => { const x = new Set(read); x.has(id) ? x.delete(id) : x.add(id); setRead(x); store.set('notesRead', [...x]) }
  const groups = TOPICS.filter(([v]) => topic === 'all' || topic === v).map(([v, label]) => [v, label, match.filter(n => n.c === v)]).filter(g => g[2].length)
  if (favOnly && !all.length) return <div className="notes"><div className="empty">No favourites yet. Open Strategy Notes and tap ☆ next to a strategy you like.</div></div>
  return <div className="notes">
    <p className="muted small notes-src">{favOnly ? <>Strategies you starred, saved in this browser. Tap ★ to remove one. Notes on</> : NOTES.length} strategy PDFs by CA Kaushal Somani (KpsoClub), written here as short notes in simple words. Each note has an infographic and a link to its PDF. These are methods to study, <b>not buy or sell advice</b>, and we have not tested them. Most individual F&O traders lose money: practise on paper first.</p>
    <div className="notes-ways" role="group" aria-label="What do you want to do?"><b>What do you want to do?</b>
      {[['all', ['All', 'Every note']], ...Object.entries(WAYS)].map(([v, [label, tip]]) =>
        <button key={v} className={'btn' + (way === v ? ' primary' : '')} aria-pressed={way === v} title={tip} onClick={() => pickWay(v)}>{label} ({found.filter(n => v === 'all' || n.w.includes(v)).length})</button>)}
      {way !== 'all' && <span className="muted small">{WAYS[way][1]}.</span>}</div>
    <div className="toolbar">
      <input className="search" placeholder="Search: gap, EMA, expiry…" value={q} onChange={e => setQ(e.target.value)} />
      <Seg value={level} onChange={setLevel} options={[{ value: 0, label: 'All levels' }, ...[1, 2, 3].map(v => ({ value: v, label: LEVELS[v] }))]} />
      <span className="muted small">{read.size} of {NOTES.length} read</span>
    </div>
    <div className="notes-topics" role="group" aria-label="Topic">{[['all', 'All'], ...TOPICS.filter(([v]) => !favOnly || topic === v || all.some(n => n.c === v))].map(([v, label]) =>
      <button key={v} className={'btn sm' + (topic === v ? ' primary' : '')} aria-pressed={topic === v} onClick={() => pick(v)}>{label} ({match.filter(n => v === 'all' || n.c === v).length})</button>)}</div>
    <details className="notes-words"><summary>Words used in these notes</summary><dl>{WORDS.map(([w, d]) => <div key={w}><dt>{w}</dt><dd>{d}</dd></div>)}</dl></details>
    {groups.map(([v, label, rows]) => <section key={v}><h2 className="notes-h">{label} <span className="muted small">{rows.length}</span></h2>
      <div className="learn-grid">{rows.map(n => { const on = open === n.id
        return <div key={n.id} className={'learn-card' + (on ? ' open' : '')}>
          <div className="note-row"><button className="learn-head note-head" aria-expanded={on} onClick={() => setOpen(on ? null : n.id)}>
            <span><span className="learn-title">{read.has(n.id) ? '✓ ' : ''}{n.t}</span><span className="muted small">{n.i}</span>
              <span className="note-ways">{n.w.map(v => <i key={v} className={'w-' + v} title={WAYS[v][1]}>{WAYS[v][0]}</i>)}</span></span>
            <span className={'note-lv l' + n.l}>{LEVELS[n.l]}</span></button>
            <button className={'note-fav' + (favs.has(n.id) ? ' on' : '')} aria-pressed={favs.has(n.id)} aria-label={`Favourite: ${n.t}`} title={favs.has(n.id) ? 'Remove from Favourites' : 'Add to Favourites'} onClick={() => toggleFav(n.id)}>{favs.has(n.id) ? '★' : '☆'}</button></div>
          {on && <div className="note-body">
            <p className="small"><b>Credit:</b> CA Kaushal Somani (<a href="https://t.me/kpsoclub" target="_blank" rel="noopener noreferrer">KpsoClub</a>)</p>
            {ART[n.id] && <a href={ART[n.id]} target="_blank" rel="noopener noreferrer" title="Open full size"><img className="note-art" src={ART[n.id]} alt={`Infographic: ${n.t}. The same steps are written below under Read as text.`} /></a>}
            <details open={!ART[n.id]}><summary>Read as text</summary>
            <p className="small"><b>For:</b> {n.m} · <b>Chart / time:</b> {n.tf}</p>
            <ol>{n.s.map(x => <li key={x}>{x}</li>)}</ol>
            {n.x && <p><b className="down">Stop loss:</b> {n.x}</p>}
            {n.e && <p><b className="up">Exit:</b> {n.e}</p>}
            {n.d && <p><b>The author’s data:</b> {n.d} Past figures, not a promise.</p>}
            {n.k && <p><b>Keep in mind:</b> {n.k}</p>}
            </details>
            <div className="learn-actions"><button className="btn sm" onClick={() => mark(n.id)}>{read.has(n.id) ? '✓ Read' : 'Mark as read'}</button>
              {pdfs.has(n.id)
                ? <a className="btn sm" href={`/note-pdf/${n.id}.pdf`} target="_blank" rel="noopener noreferrer">Open PDF ↗</a>
                : <a className="btn sm" href={'https://t.me/kpsoclub' + (n.id > 1000 ? '/' + n.id : '')} target="_blank" rel="noopener noreferrer">{n.id > 1000 ? 'Original PDF on Telegram ↗' : 'KpsoClub on Telegram ↗'}</a>}</div>
          </div>}
        </div> })}</div></section>)}
    {!groups.length && <div className="empty">No notes match. Try All, or another topic or level.</div>}
  </div>
}

export default function Learning() {
  // Course list; clicking a course opens its player (one at a time).
  const [open, setOpen] = useState(() => store.get('open', COURSES[0]?.id ?? null))
  const [, bump] = useState(0)  // re-render list progress after a lesson is marked complete
  // open on the saved category, or the first one that has courses
  const [cat, setCat] = useState(() => { const c = store.get('cat', 'buying'); return c === 'notes' || c === 'fav' || COURSES.some(x => x.category === c) ? c : (COURSES[0]?.category ?? 'buying') })
  const [favs, setFavs] = useState(() => new Set(store.get('noteFavs', []).filter(id => NOTES.some(n => n.id === id))))
  const toggleFav = id => { const x = new Set(favs); x.has(id) ? x.delete(id) : x.add(id); setFavs(x); store.set('noteFavs', [...x]) }
  const pick = c => { setCat(c); store.set('cat', c) }
  const shown = COURSES.filter(c => c.category === cat)
  const toggle = id => { const next = open === id ? null : id; setOpen(next); store.set('open', next) }
  return <div className="learning-page">
    <div className="page-title"><h1>Learning</h1>
      <span className="muted small">Free stock market, F&O and options courses from YouTube · {COURSES.length} courses · {NOTES.length} strategy notes · third-party educational content, not advice</span></div>
    {COURSES.length > 0 && <div className="orb-switch learn-cats" role="tablist" aria-label="Course category">
      {[...CATEGORIES, ['fav', '★ Favourites', 'Strategies you like']].map(([v, label, sub]) =>
        <button key={v} role="tab" aria-selected={cat === v} className={cat === v ? 'on' : ''} onClick={() => pick(v)}>
          {label}{sub && <small>{sub}</small>}<span className="count">{v === 'fav' ? favs.size : v === 'notes' ? NOTES.length : COURSES.filter(c => c.category === v).length}</span></button>)}
    </div>}
    {!COURSES.length && <div className="empty">New courses are being added. Check back soon.</div>}
    {(cat === 'notes' || cat === 'fav') && <StrategyNotes key={cat} favs={favs} toggleFav={toggleFav} favOnly={cat === 'fav'} />}
    <div className="learn-grid">
      {shown.map(c => {
        const doneN = store.get('done:' + c.id, []).length
        const total = hours(c.lessons.reduce((s, l) => s + seconds(l.len), 0))
        const isOpen = open === c.id
        return <section key={c.id} className={'learn-card' + (isOpen ? ' open' : '')}>
          <div className="learn-head" role="button" tabIndex={0} onClick={() => toggle(c.id)} onKeyDown={e => e.key === 'Enter' && toggle(c.id)}>
            <div>
              <div className="learn-title">{c.title}</div>
              <div className="muted small">{c.channel} · {c.lessons.length} {c.lessons.length === 1 ? "lesson" : "lessons"} · {total} · {c.topic}{doneN ? ` · ${Math.round(doneN / c.lessons.length * 100)}% done` : ''}</div>
            </div>
            <div className="learn-actions">
              <button className="btn sm" onClick={e => { e.stopPropagation(); toggle(c.id) }}>{isOpen ? 'Close' : doneN ? 'Continue' : 'Start'}</button>
              <a className="btn sm" href={ytUrl(c)} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>YouTube ↗</a>
            </div>
          </div>
          {isOpen && <CoursePlayer course={c} onProgress={() => bump(x => x + 1)} />}
        </section>
      })}
    </div>
  </div>
}
