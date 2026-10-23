import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { phrase, t } from './i18n'

/** The tours there are, each in ⌘K as Tour: and its name: of the window, and of AI. A new one gets a line here. */
export const TOURS = [
  ['window', phrase('Tour: General')],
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
}

type Box = { left: number; top: number; width: number; height: number }

const PAD = 6
const OPTIONAL_WAIT = 1500
const GAP = 14
const same = (a: Box | null, b: Box | null) => a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height)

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
  const [cardSize, setCardSize] = useState({ width: 320, height: 160 })
  const card = useRef<HTMLDivElement>(null)
  const step = steps[at]
  const last = at === steps.length - 1

  const next = () => (last ? onClose() : setAt((i) => i + 1))

  // Follows what the step points at as the window changes, and goes on once the step is done.
  useEffect(() => {
    if (!step) return
    const done = step.watch?.()
    const since = Date.now()
    let frame = 0
    let seen: Box | null = null
    const follow = () => {
      const now = boxOf(step.target)
      if (!same(now, seen)) setBox((seen = now))
      // What may still be loading, such as the list, gets a moment to show.
      const missing = step.optional && step.target && !document.querySelector(step.target) && Date.now() - since > OPTIONAL_WAIT
      if (missing || done?.()) return void (last ? onClose() : setAt((i) => i + 1))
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

  if (!step) return null
  const place = placeCard(box, cardSize)
  // The pointer moves from step to step, and taps where it lands. It rests on the middle of what is pointed at, a little below, where a hand would hold it.
  const pointer = box ? { left: box.left + box.width / 2, top: box.top + Math.min(box.height / 2 + 4, box.height - 8) } : null

  return (
    <div className="tour">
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
