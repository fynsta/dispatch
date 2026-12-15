import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { clamp } from '../../../server/numbers.ts'
import { inField, titled } from '../keys'
import { SECOND_MS } from '../../../server/text/dates.ts'

export type TourStep = {
  target?: string
  title: string
  text: ReactNode
  optional?: boolean
  watch?: () => () => boolean
  action?: { label: string; run: () => void }
  over?: boolean
  ready?: () => boolean
}

type Box = { left: number; top: number; width: number; height: number }

const PAD = 6
const OPTIONAL_WAIT = 1500
const READY_WAIT = 10 * SECOND_MS
const GAP = 14
const sameBox = (a: Box | null, b: Box | null | undefined) => a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height)

function boxOf(selector?: string): Box | null {
  const el = selector ? document.querySelector(selector) : null
  if (!el) return null
  const r = el.getBoundingClientRect()
  return r.width || r.height ? { left: r.left - PAD, top: r.top - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD } : null
}

function placeCard(box: Box | null, card: { width: number; height: number }) {
  const w = window.innerWidth
  const h = window.innerHeight
  if (!box) return { left: (w - card.width) / 2, top: (h - card.height) / 2 }
  const left = clamp(box.left + box.width / 2 - card.width / 2, 16, w - card.width - 16)
  if (box.top + box.height + GAP + card.height < h - 16) return { left, top: box.top + box.height + GAP }
  if (box.top - GAP - card.height > 16) return { left, top: box.top - GAP - card.height }
  return { left, top: Math.max(16, box.top + box.height - card.height - GAP) }
}

export function Tour({ steps, onClose }: { steps: TourStep[]; onClose: () => void }) {
  const [at, setAt] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const [waiting, setWaiting] = useState(false)
  const [cardSize, setCardSize] = useState({ width: 320, height: 160 })
  const card = useRef<HTMLDivElement>(null)
  const step = steps[at]
  const last = at === steps.length - 1

  const next = () => (last ? onClose() : setAt((i) => i + 1))

  useLayoutEffect(() => {
    if (!step) return
    const done = step.watch?.()
    const began = Date.now()
    let since = began
    let frame = 0
    let held: boolean | undefined
    let seen: Box | null | undefined
    const follow = () => {
      const unready = step.ready ? !step.ready() && Date.now() - began < READY_WAIT : false
      if (unready) since = Date.now()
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
  }, [at])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape' || document.querySelector('.scrim, .composer') || inField(e.target)) return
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
