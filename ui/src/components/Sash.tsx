import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { phrase, t } from '../i18n'

/** Its name, by what it sizes, as a whole sentence for each language to say its own way. */
const NAMES: Record<string, string> = {
  sidebar: phrase('Resize the sidebar'),
  list: phrase('Resize the list'),
  'person panel': phrase('Resize the person panel'),
  day: phrase('Resize the day'),
  event: phrase('Resize the event'),
  tasks: phrase('Resize the task list'),
}

type Props = {
  /** What it sizes, for its label: "sidebar", "list"… */
  label: string
  /** Across: the panel's width, between it and the panel beside; down: the height of the panel above. */
  down?: boolean
  /** Which neighbour it sizes: the one before it (on its left or above), or the one after (on its right). */
  sizes: 'before' | 'after'
  min: number
  max: number
  /** Dragged smaller than `below`, the panel snaps to `to` instead, as the sidebar does to its icons; the first that
   * applies, narrowest first. A `to` of 0 hides it, until it is dragged back out or let go there. */
  snap?: { below: number; to: number }[]
  /** The size as it is dragged, and null to go back to the standard one, on a double-click. */
  onSize: (size: number | null) => void
  /** The drag let go, with the size it ended at, to keep. */
  onDone: (size: number | null) => void
}

/**
 * The edge between two panels, which drags the size of one of them; a double-click gives it its standard size again. It
 * shows in the accent color under the pointer and all the while it is dragged, wherever the pointer goes; let go, it
 * stays plain until the pointer has left it, as the edge has moved under the pointer.
 */
export function Sash({ label, down, sizes, min, max, snap, onSize, onDone }: Props) {
  const drag = useRef<{ from: number; size: number; now: number } | null>(null)
  const [state, setState] = useState<'hovered' | 'dragged' | 'settled' | null>(null)
  const at = (e: PointerEvent) => (down ? e.clientY : e.clientX)
  const done = useRef(onDone)
  done.current = onDone
  // Gone while dragged, it lets go there, rather than leave the pointer in its shape and the size half dragged.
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
    d.now = snap?.find((s) => size < s.below)?.to ?? Math.round(Math.min(max, Math.max(min, size)))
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
