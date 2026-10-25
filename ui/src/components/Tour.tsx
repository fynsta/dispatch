import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { phrase, t } from '../i18n'

/** The tours there are, each in ⌘K as Tour: and its name: of the window, of AI and of a part of the app each. A new one gets a line here. */
export const TOURS = [
  ['window', phrase('Tour: General')],
  ['triage', phrase('Tour: Triage')],
  ['writing', phrase('Tour: Writing')],
  ['planning', phrase('Tour: Calendar & Tasks')],
  ['search', phrase('Tour: Search')],
  ['people', phrase('Tour: People')],
  ['yours', phrase('Tour: Make it yours')],
  ['ai', phrase('Tour: AI')],
] as const
export type TourName = (typeof TOURS)[number][0]

/** A step's words come in the language shown. */
export type TourStep = {
  /** What the step points at, a selector; the first match. Without one, the card stands alone in the middle. */
  target?: string
  title: string
  text: ReactNode
  /** Skipped when nothing matches `target` soon after it comes up, such as the list's steps in an empty inbox. */
  optional?: boolean
  /**
   * Called as the step comes up, it gives what says the step has been done, which then goes on by itself: a key pressed
   * or a click made where it points. Without it, Continue goes on.
   */
  watch?: () => () => boolean
  /** A button of the step's own beside Continue. */
  action?: { label: string; run: () => void }
  /** Shown above the sheets that cover the window, such as the composer, which a step about it points into. */
  over?: boolean
  /**
   * Whether what the step asks about has come, such as the people People lists; until then the step shows nothing and
   * waits, so a step that goes on once there is something doesn't flash up while it loads; a few seconds at most.
   */
  ready?: () => boolean
}

type Box = { left: number; top: number; width: number; height: number }

const PAD = 6
const OPTIONAL_WAIT = 1500
// How long a step waits for what it asks about, such as People's list, which may never come if it can't be had.
const READY_WAIT = 3000
const GAP = 14
const same = (a: Box | null, b: Box | null | undefined) => a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height)

function boxOf(selector?: string): Box | null {
  const el = selector ? document.querySelector(selector) : null
  if (!el) return null
  const r = el.getBoundingClientRect()
  return r.width || r.height ? { left: r.left - PAD, top: r.top - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD } : null
}

/** Where the card goes: below what is pointed at, else above it, else inside it at its foot; always on screen. */
function placeCard(box: Box | null, card: { width: number; height: number }) {
  const w = window.innerWidth
  const h = window.innerHeight
  if (!box) return { left: (w - card.width) / 2, top: (h - card.height) / 2 }
  const left = Math.min(Math.max(16, box.left + box.width / 2 - card.width / 2), w - card.width - 16)
  if (box.top + box.height + GAP + card.height < h - 16) return { left, top: box.top + box.height + GAP }
  if (box.top - GAP - card.height > 16) return { left, top: box.top - GAP - card.height }
  return { left, top: Math.max(16, box.top + box.height - card.height - GAP) }
}

/**
 * A tour, of the window or of a part of it such as AI, a step at a time: the rest of the window dims around what a step is about, a pointer moves onto
 * it, and a card says what it does and which key does it. A step that asks for a key or a click goes on once it is done;
 * the window works as ever meanwhile. Skip ends it at any step.
 */
export function Tour({ steps, onClose }: { steps: TourStep[]; onClose: () => void }) {
  const [at, setAt] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const [waiting, setWaiting] = useState(false)
  const [cardSize, setCardSize] = useState({ width: 320, height: 160 })
  const card = useRef<HTMLDivElement>(null)
  const step = steps[at]
  const last = at === steps.length - 1

  const next = () => (last ? onClose() : setAt((i) => i + 1))

  // Follows what the step points at as the window changes, and goes on once the step is done. Looked at before the step
  // shows, so one done already, such as making a folder there is one of, goes on without showing.
  useLayoutEffect(() => {
    if (!step) return
    const done = step.watch?.()
    const began = Date.now()
    let since = began
    let frame = 0
    let held: boolean | undefined
    // Nothing seen yet, so a step that points at nothing, or at what isn't there, lets go of the last step's box.
    let seen: Box | null | undefined
    const follow = () => {
      const unready = step.ready ? !step.ready() && Date.now() - began < READY_WAIT : false
      if (unready) since = Date.now()
      // An optional step shows nothing while what it points at isn't there, and what may still be loading, such as the
      // list, gets a moment to show; without it, it goes.
      const absent = !unready && step.optional && !!step.target && !document.querySelector(step.target)
      if (unready || absent) {
        if (!held) setWaiting((held = true))
        if (absent && (done?.() || Date.now() - since > OPTIONAL_WAIT)) return void (last ? onClose() : setAt((i) => i + 1))
        frame = requestAnimationFrame(follow)
        return
      }
      if (held !== false) setWaiting((held = false))
      const now = boxOf(step.target)
      if (!same(now, seen)) setBox((seen = now))
      if (done?.()) return void (last ? onClose() : setAt((i) => i + 1))
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
    // Each step is watched from when it comes up; a new list of steps for the same step goes on watching it.
  }, [at])

  useLayoutEffect(() => {
    const r = card.current?.getBoundingClientRect()
    if (r && (r.width !== cardSize.width || r.height !== cardSize.height)) setCardSize({ width: r.width, height: r.height })
  })

  if (!step || waiting) return null
  const place = placeCard(box, cardSize)
  // The pointer moves from step to step, and taps where it lands. It rests on the middle of what is pointed at, a little below, where a hand would hold it.
  const pointer = box ? { left: box.left + box.width / 2, top: box.top + Math.min(box.height / 2 + 4, box.height - 8) } : null

  return (
    <div className={step.over ? 'tour over' : 'tour'}>
      <div className="tour-hole" style={box ?? { left: '50%', top: '50%', width: 0, height: 0 }} />
      {pointer && (
        <svg className="tour-pointer" style={pointer} width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
          <circle key={at} className="tap" cx="4" cy="2" r="9" />
          <path d="M4 2l16 10-7 1.5L9.5 21z" />
        </svg>
      )}
      <div ref={card} className="tour-card" role="dialog" aria-label={step.title} style={place}>
        <div className="muted small">
          {t('{step} of {steps}', { step: at + 1, steps: steps.length })}
        </div>
        <h3>{step.title}</h3>
        <p>{step.text}</p>
        <div className="tour-actions">
          {!last && (
            <button className="link" onClick={onClose}>
              {t('Skip tour')}
            </button>
          )}
          <span className="spacer" />
          {step.action && (
            <button className="ghost" onClick={step.action.run}>
              {step.action.label}
            </button>
          )}
          <button className="primary" onClick={next}>
            {last ? t('Finish') : t('Continue')}
          </button>
        </div>
      </div>
    </div>
  )
}
