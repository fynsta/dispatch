import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { shown } from '../keys'

/** How long the pointer rests on a control before its tip shows; the browser's own waits about a second. */
const DELAY = 300
/** Moving on to the next control this soon after a tip closes shows its tip at once. */
const WARM = 400

type Tip = { text: string; keys?: string; box: DOMRect }

/**
 * Shows every `title` in the app as a quick tip of its own instead of the browser's slow one: "Done  E"
 * becomes "Done" and the key. The hovered element lends its title to the tip and gets it back once the
 * pointer leaves, so the markup React wrote is as it was whenever nothing is hovered.
 */
export function Tooltip() {
  const [tip, setTip] = useState<Tip | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let current: HTMLElement | null = null
    let title = ''
    let shown = false
    let closed = 0
    let timer = 0
    // React may set the title again while it is lent out, as when a star button turns into unstar.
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
      if (!current?.isConnected || !title.trim()) return
      const [text, keys] = title.split(/\s{2,}/)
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

    document.addEventListener('pointerover', onOver)
    document.addEventListener('pointerout', onOut)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('keydown', dismiss, true)
    document.addEventListener('wheel', dismiss, { capture: true, passive: true })
    window.addEventListener('blur', leave)
    return () => {
      leave()
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('pointerout', onOut)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('keydown', dismiss, true)
      document.removeEventListener('wheel', dismiss, true)
      window.removeEventListener('blur', leave)
    }
  }, [])

  // Below the control and centred on it; above it where there is no room below; always inside the window.
  useLayoutEffect(() => {
    const el = ref.current
    if (!tip || !el) return
    const gap = 6
    const edge = 8
    const { width, height } = el.getBoundingClientRect()
    const below = tip.box.bottom + gap
    const left = tip.box.left + tip.box.width / 2 - width / 2
    el.style.left = `${Math.max(edge, Math.min(left, innerWidth - width - edge))}px`
    el.style.top = `${below + height > innerHeight - edge ? tip.box.top - gap - height : below}px`
  }, [tip])

  if (!tip) return null
  return (
    <div ref={ref} className="tooltip" role="tooltip">
      <span>{tip.text}</span>
      {tip.keys && <kbd>{shown(tip.keys)}</kbd>}
    </div>
  )
}
