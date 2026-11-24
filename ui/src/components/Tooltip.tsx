import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { untitled } from '../keys'
import { Kbd } from './Kbd'
import { clamp } from '../../../server/numbers.ts'

/** Hover time before a tip shows (the browser's own takes about a second). */
const DELAY = 300
/** Within this time after a tip closes, the next control's tip shows at once. */
const WARM = 400

type Tip = { text: string; keys?: string; box: DOMRect }

/**
 * Replaces the browser's slow `title` tooltip with a fast one; a title of "Done  E" (two spaces) shows "Done" and the
 * key. The hovered element's title is removed while the tip is up and restored when the pointer leaves.
 * `onClicked` hears of a click with the pointer on a control that has a key.
 */
export function Tooltip({ onClicked }: { onClicked?: (label: string, key: string) => void }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const clicked = useRef(onClicked)
  clicked.current = onClicked

  useEffect(() => {
    let current: HTMLElement | null = null
    let title = ''
    let shown = false
    let closed = 0
    let timer = 0
    // React can set the title again while it is removed (e.g. a star button turning into unstar).
    const watch = new MutationObserver(() => {
      borrow()
      if (shown) show()
    })

    function borrow() {
      const t = current?.getAttribute('title')
      if (t == null) return
      title = t
      current!.removeAttribute('title')
    }

    function show() {
      if (!current?.isConnected || !title.trim() || document.querySelector('[role="menu"]')) return
      const [text, keys] = untitled(title)
      setTip({ text, keys, box: current.getBoundingClientRect() })
      shown = true
    }

    function dismiss() {
      clearTimeout(timer)
      shown = false
      setTip(null)
    }

    function leave() {
      if (shown) closed = Date.now()
      dismiss()
      watch.disconnect()
      if (current && title) current.setAttribute('title', title)
      current = null
      title = ''
    }

    function onOver(e: PointerEvent) {
      const target = e.target as Element
      if (e.pointerType === 'touch' || current?.contains(target)) return
      const el = target.closest<HTMLElement>('[title]:not(iframe)')
      if (!el) return
      leave()
      current = el
      borrow()
      watch.observe(el, { attributes: true, attributeFilter: ['title'] })
      timer = window.setTimeout(show, Date.now() - closed < WARM ? 0 : DELAY)
    }

    function onOut(e: PointerEvent) {
      if (current && !current.contains(e.relatedTarget as Node | null)) leave()
    }

    // Heard before the control does, as some stop clicks there, and told after it has acted. A click from the keyboard
    // has no detail. A line under the key, as a rail section's count, isn't part of it.
    function onClick(e: MouseEvent) {
      const [text, keys] = untitled(title)
      if (e.detail && keys && current?.contains(e.target as Node)) setTimeout(() => clicked.current?.(text, keys.split('\n')[0]))
    }

    document.addEventListener('pointerover', onOver)
    document.addEventListener('click', onClick, true)
    document.addEventListener('pointerout', onOut)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('keydown', dismiss, true)
    document.addEventListener('contextmenu', dismiss, true)
    document.addEventListener('wheel', dismiss, { capture: true, passive: true })
    window.addEventListener('blur', leave)
    return () => {
      leave()
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('pointerout', onOut)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('keydown', dismiss, true)
      document.removeEventListener('contextmenu', dismiss, true)
      document.removeEventListener('wheel', dismiss, true)
      window.removeEventListener('blur', leave)
    }
  }, [])

  // Below the control, centred; above it when there is no room below; always inside the window.
  useLayoutEffect(() => {
    const el = ref.current
    if (!tip || !el) return
    const gap = 6
    const edge = 8
    const { width, height } = el.getBoundingClientRect()
    const below = tip.box.bottom + gap
    const left = tip.box.left + tip.box.width / 2 - width / 2
    el.style.left = `${clamp(left, edge, innerWidth - width - edge)}px`
    el.style.top = `${below + height > innerHeight - edge ? tip.box.top - gap - height : below}px`
  }, [tip])

  if (!tip) return null
  return (
    <div ref={ref} className="tooltip" role="tooltip">
      <span>{tip.text}</span>
      {tip.keys && <Kbd keys={tip.keys} />}
    </div>
  )
}
