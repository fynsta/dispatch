import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { t } from '../i18n'
import { clamp } from '../../../server/numbers.ts'
import { phrase } from '../../../server/text/i18n.ts'

/** Aria labels by `label`, as whole phrases so each language can word them freely. */
const NAMES: Record<string, string> = {
  sidebar: phrase('Resize the sidebar'),
  list: phrase('Resize the list'),
  'person panel': phrase('Resize the person panel'),
  day: phrase('Resize the day'),
  event: phrase('Resize the event'),
  tasks: phrase('Resize the task list'),
}

type Props = {
  /** What it sizes, used for its aria label: "sidebar", "list"… */
  label: string
  /** Horizontal sash that sizes a panel's height; otherwise vertical, sizing its width. */
  down?: boolean
  /** Which neighbour it sizes: the one before it (left or above) or after it (right or below). */
  sizes: 'before' | 'after'
  min: number
  max: number
  /** Dragging below `below` snaps the panel to `to` (e.g. the sidebar to its icons); the first match wins, so list
   * narrowest first. A `to` of 0 hides the panel until it is dragged back out. */
  snap?: { below: number; to: number }[]
  /** Called with the size while dragging, and with null on double-click to restore the standard size. */
  onSize: (size: number | null) => void
  /** Called when the drag ends, with the final size to keep. */
  onDone: (size: number | null) => void
}

/**
 * Draggable edge between two panels that resizes one of them; double-click restores the standard size. Drawn in the
 * accent color on hover and throughout a drag; after a drag it stays plain until the pointer leaves, because the edge
 * has moved under the pointer.
 */
export function Sash({ label, down, sizes, min, max, snap, onSize, onDone }: Props) {
  const drag = useRef<{ from: number; size: number; now: number } | null>(null)
  const [state, setState] = useState<'hovered' | 'dragged' | 'settled' | null>(null)
  const at = (e: PointerEvent) => (down ? e.clientY : e.clientX)
  const done = useRef(onDone)
  done.current = onDone
  // If unmounted mid-drag, finish the drag so the drag cursor and half-applied size don't linger.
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
