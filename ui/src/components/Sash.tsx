import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { t } from '../i18n'
import { clamp } from '../../../server/numbers.ts'
import { phrase } from '../../../server/text/i18n.ts'

const NAMES: Record<string, string> = {
  sidebar: phrase('Resize the sidebar'),
  list: phrase('Resize the list'),
  'person panel': phrase('Resize the person panel'),
  day: phrase('Resize the day'),
  event: phrase('Resize the event'),
  tasks: phrase('Resize the task list'),
}

type Props = {
  label: string
  down?: boolean
  sizes: 'before' | 'after'
  min: number
  max: number
  snap?: { below: number; to: number }[]
  onSize: (size: number | null) => void
  onDone: (size: number | null) => void
}

export function Sash({ label, down, sizes, min, max, snap, onSize, onDone }: Props) {
  const drag = useRef<{ from: number; size: number; now: number } | null>(null)
  const [state, setState] = useState<'hovered' | 'dragged' | 'settled' | null>(null)
  const at = (e: PointerEvent) => (down ? e.clientY : e.clientX)
  const done = useRef(onDone)
  done.current = onDone
  useEffect(
    () => () => {
      const d = drag.current
      if (!d) return
      drag.current = null
      delete document.documentElement.dataset.dragging
      done.current(d.now)
    },
    [],
  )

  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    const panel = (sizes === 'before' ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling) as HTMLElement | null
    if (!panel) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const size = down ? panel.offsetHeight : panel.offsetWidth
    drag.current = { from: at(e), size, now: size }
    setState('dragged')
    document.documentElement.dataset.dragging = down ? 'down' : 'across'
  }

  function move(e: PointerEvent) {
    const d = drag.current
    if (!d) return
    const moved = (at(e) - d.from) * (sizes === 'before' ? 1 : -1)
    const size = d.size + moved
    d.now = snap?.find((s) => size < s.below)?.to ?? Math.round(clamp(size, min, max))
    onSize(d.now)
  }

  function end() {
    const d = drag.current
    if (!d) return
    drag.current = null
    setState('settled')
    delete document.documentElement.dataset.dragging
    if (d.now !== d.size) onDone(d.now)
  }

  return (
    <div
      className={['sash', down && 'down', state].filter(Boolean).join(' ')}
      role="separator"
      aria-orientation={down ? 'horizontal' : 'vertical'}
      aria-label={NAMES[label] ? t(NAMES[label]) : t('Resize the {panel}', { panel: label })}
      title={t('Drag to resize, double-click for the standard size')}
      onPointerEnter={() => !drag.current && setState((now) => (now === 'settled' ? now : 'hovered'))}
      onPointerLeave={() => !drag.current && setState(null)}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => (onSize(null), onDone(null))}
    />
  )
}
