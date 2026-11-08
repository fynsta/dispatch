import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { phrase } from '../../../server/text/i18n.ts'
import { titled } from '../keys'

/** Every tour, each started from ⌘K as "Tour: <name>". Add new tours here. */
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

export type TourStep = {
  /** CSS selector of the element to point at (first match). Without one, the card is centred. */
  target?: string
  title: string
  text: ReactNode
  /** Skipped when nothing matches `target` shortly after the step starts, e.g. list steps in an empty inbox. */
  optional?: boolean
  /**
   * Called when the step starts; returns a check for whether the user has done what the step asks (a key press, a
   * click on the target), which advances the step. Without it, only Continue advances.
   */
  watch?: () => () => boolean
  /** An extra button beside Continue. */
  action?: { label: string; run: () => void }
  /** Renders above the sheets covering the window (e.g. the composer), for steps that point into them. */
  over?: boolean
  /**
   * Whether the data the step is about has loaded (e.g. the people list). The step stays hidden until it has, for at
   * most READY_WAIT, so a step that advances once data exists doesn't flash up while loading.
   */
  ready?: () => boolean
}

type Box = { left: number; top: number; width: number; height: number }

const PAD = 6
const OPTIONAL_WAIT = 1500
// How long a step waits for `ready`; the data may never arrive.
const READY_WAIT = 3000
const GAP = 14
const sameBox = (a: Box | null, b: Box | null | undefined) => a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height)

function boxOf(selector?: string): Box | null {
  const el = selector ? document.querySelector(selector) : null
  if (!el) return null
  const r = el.getBoundingClientRect()
  return r.width || r.height ? { left: r.left - PAD, top: r.top - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD } : null
}

/** Card position: below the target, else above it, else inside its bottom edge; always on screen. */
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
 * A guided tour. Each step dims the window around its target, moves a pointer onto it and shows a card. A step with
 * `watch` advances once the user has done what it asks; the window stays usable meanwhile. Skip ends the tour.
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

  // Tracks the target's box as the window changes and advances once the step is done. The check runs before the step
  // shows, so a step that is already done is skipped without flashing up.
  useLayoutEffect(() => {
    if (!step) return
    const done = step.watch?.()
    const began = Date.now()
    let since = began
    let frame = 0
    let held: boolean | undefined
    // undefined until the first measurement, so a step without a target clears the previous step's box.
    let seen: Box | null | undefined
    const follow = () => {
      const unready = step.ready ? !step.ready() && Date.now() - began < READY_WAIT : false
      if (unready) since = Date.now()
      // An optional step stays hidden while its target is missing; after OPTIONAL_WAIT without it, the step is skipped.
      const absent = !unready && step.optional && !!step.target && !document.querySelector(step.target)
      if (unready || absent) {
        if (!held) setWaiting((held = true))
        if (absent && (done?.() || Date.now() - since > OPTIONAL_WAIT)) return void (last ? onClose() : setAt((i) => i + 1))
        frame = requestAnimationFrame(follow)
        return
      }
      if (held !== false) setWaiting((held = false))
      const now = boxOf(step.target)
      if (!sameBox(now, seen)) setBox((seen = now))
      if (done?.()) return void (last ? onClose() : setAt((i) => i + 1))
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
    // Restarts per step only; a new `steps` array for the same step keeps the running watch.
  }, [at])

  // Esc ends the tour when nothing else takes it: a sheet or the composer over the window closes first, and the window's
  // own use of it (back from a conversation) goes before, which it marks by preventing the default.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape' || document.querySelector('.scrim, .composer') || (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return
      setTimeout(() => e.defaultPrevented || onClose())
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useLayoutEffect(() => {
    const r = card.current?.getBoundingClientRect()
    if (r && (r.width !== cardSize.width || r.height !== cardSize.height)) setCardSize({ width: r.width, height: r.height })
  })

  if (!step || waiting) return null
  const place = placeCard(box, cardSize)
  // The pointer rests slightly below the middle of the target.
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
            <button className="link" title={titled(t('Skip tour'), 'Esc')} onClick={onClose}>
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
