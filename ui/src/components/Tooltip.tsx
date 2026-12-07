import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { untitled } from '../keys'
import { Kbd } from './Kbd'
import { clamp } from '../../../server/numbers.ts'

const DELAY = 300
const WARM = 400

type Tip = { text: string; keys?: string; box: DOMRect }

function cutOff(from: Element | null, upTo: Element) {
  for (let el = from; el; el = el === upTo ? null : el.parentElement)
    if (el instanceof HTMLElement && el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis') return el
  return null
}

function leadsOut(el: Element) {
  const link = el.closest('a[href]')
  return link instanceof HTMLAnchorElement && link.origin !== location.origin && link.textContent?.trim() !== link.href ? link : null
}

const fullText = (el: HTMLElement) => el.textContent?.replace(/\s+/g, ' ').trim()

export function Tooltip({ onClicked }: { onClicked?: (label: string, key: string) => void }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const clicked = useRef(onClicked)
  clicked.current = onClicked

  useEffect(() => {
    let current: HTMLElement | null = null
    let pointed: Element | null = null
    let title = ''
    let shown = false
    let closed = 0
    let timer = 0
    // React can set the title again while it is removed (a star button turning into unstar)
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
      if (!current?.isConnected || document.querySelector('[role="menu"]')) return
      const [said, keys] = untitled(title)
      const clipped = cutOff(pointed, current)
      const text = (clipped && fullText(clipped)) || said.trim() || (current instanceof HTMLAnchorElement ? current.href : '')
      if (!text) return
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
      const el = target.closest<HTMLElement>('[title]:not(iframe)') ?? leadsOut(target) ?? cutOff(target, document.body)
      if (!el) return
      leave()
      if (el.getAttribute('title') === '') return
      current = el
      pointed = target
      borrow()
      watch.observe(el, { attributes: true, attributeFilter: ['title'] })
      timer = window.setTimeout(show, Date.now() - closed < WARM ? 0 : DELAY)
    }

    function onOut(e: PointerEvent) {
      if (current && !current.contains(e.relatedTarget as Node | null)) leave()
    }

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
