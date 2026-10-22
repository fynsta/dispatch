import { useRef, type PointerEvent } from 'react'

type Props = {
  /** What it sizes, for its label: "sidebar", "list"… */
  label: string
  /** Across: the panel's width, between it and the panel beside; down: the height of the panel above. */
  down?: boolean
  /** Which neighbour it sizes: the one before it (on its left or above), or the one after (on its right). */
  sizes: 'before' | 'after'
  min: number
  max: number
  /** The size as it is dragged, and null to go back to the standard one, on a double-click. */
  onSize: (size: number | null) => void
  /** The drag let go, with the size it ended at, to keep. */
  onDone: (size: number | null) => void
}

/** The edge between two panels, which drags the size of one of them; a double-click gives it its standard size again. */
export function Sash({ label, down, sizes, min, max, onSize, onDone }: Props) {
  const drag = useRef<{ from: number; size: number; now: number } | null>(null)
  const at = (e: PointerEvent) => (down ? e.clientY : e.clientX)

  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    const panel = (sizes === 'before' ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling) as HTMLElement | null
    if (!panel) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const size = down ? panel.offsetHeight : panel.offsetWidth
    drag.current = { from: at(e), size, now: size }
    document.documentElement.dataset.dragging = down ? 'down' : 'across'
  }

  function move(e: PointerEvent) {
    const d = drag.current
    if (!d) return
    const moved = (at(e) - d.from) * (sizes === 'before' ? 1 : -1)
    d.now = Math.round(Math.min(max, Math.max(min, d.size + moved)))
    onSize(d.now)
  }

  function end() {
    const d = drag.current
    if (!d) return
    drag.current = null
    delete document.documentElement.dataset.dragging
    if (d.now !== d.size) onDone(d.now)
  }

  return (
    <div
      className={down ? 'sash down' : 'sash'}
      role="separator"
      aria-orientation={down ? 'horizontal' : 'vertical'}
      aria-label={`Resize the ${label}`}
      title="Drag to resize, double-click for the standard size"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => (onSize(null), onDone(null))}
    />
  )
}
