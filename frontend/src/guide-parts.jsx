import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Section } from './components.jsx'

// "How to read this page" guides, written so a first-time reader (even a school student) can follow:
// one card per box on the page, a few steps for using them together, then the disclaimer.
// Market Overview adds its live 3-step check through children.

export function Disclaimer({ crypto = false }) {
  return <div className="howto-disclaimer">
    <b>⚠️ Disclaimer</b>
    <ul>
      <li>This page is for <b>learning and information only</b>. It is <b>not investment advice</b> and not a tip to buy or sell any share, option, coin or other product.</li>
      <li>We are <b>not a SEBI-registered investment adviser or research analyst</b>.</li>
      <li>The data comes from public sources ({crypto ? 'OKX, CoinGecko, Deribit, DEX data' : 'NSE, BSE, Yahoo Finance'}). It can be <b>late, incomplete or wrong</b>, and the readings (Bullish, Bearish, signals, scores and so on) are simple rules that can be wrong too.</li>
      {crypto
        ? <li>Crypto is <b>very risky</b> and is <b>not regulated by SEBI</b>. Prices can crash in minutes and small coins can go to zero. You can lose all of your money.</li>
        : <li>Trading in shares, and especially in futures & options, is <b>risky</b>. You can lose some or all of your money. Most F&O traders lose money.</li>}
      <li>Every decision you make is <b>your own</b>, and so is the result. Please talk to a SEBI-registered adviser before you invest.</li>
    </ul>
  </div>
}

// The guide starts closed on every screen (just the heading and a Show button; the disclaimer always shows).
export function PageGuide({ items, steps, stepsTitle = 'How to use this page, step by step', note, crypto, children }) {
  const [open, setOpen] = useState(false)
  return <Section title="How to read this page" subtitle="A simple guide: what each part means and how to use it" className={'howto' + (open ? '' : ' collapsed')}
    right={<button className="btn sm m-show" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Show'}</button>}>
    <div className="howto-grid">{items.map(([icon, title, text]) => <div key={title} className="howto-card">
      <div className="howto-t"><span aria-hidden="true">{icon}</span> {title}</div><p>{text}</p></div>)}</div>
    {children || (steps && <div className="howto-steps">
      <b>{stepsTitle}</b>
      <ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      <p className="muted small">{note || 'Remember: these are clues, like a weather report. They do not tell you to buy or sell, and they can be wrong. Always check the price chart, and never risk money you cannot afford to lose.'}</p>
    </div>)}
    <div id="page-note-slot" />
    <Disclaimer crypto={crypto} />
  </Section>
}

// A page's data / source notes, shown at the end of the page (inside the guide, above the
// disclaimer) instead of under its table. Rendered through a portal into #page-note-slot.
export function PageNote({ children }) {
  const [el, setEl] = useState(null)
  useEffect(() => {  // the guide's texts load just after the page, so the slot may come a moment later
    const find = () => { const slot = document.getElementById('page-note-slot'); if (slot) setEl(slot); return slot }
    if (find()) return
    const seen = new MutationObserver(() => find() && seen.disconnect())
    seen.observe(document.body, { childList: true, subtree: true })
    return () => seen.disconnect()
  }, [])
  return el ? createPortal(<div className="page-note"><b>About the data</b><p>{children}</p></div>, el) : null
}
