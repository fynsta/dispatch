import { inField } from './keys'

const OVERLAY = '.scrim, .context-menu'

const cameFrom = new WeakMap<Element, HTMLElement>()
const ran = new WeakSet<Element>()

export const blurFocused = () => (document.activeElement as HTMLElement | null)?.blur()

export function commandRan(el: Element | null) {
  const overlay = el?.closest(OVERLAY)
  if (overlay) ran.add(overlay)
}

export function focusBack(): () => void {
  const onFocusIn = (e: FocusEvent) => {
    const overlay = (e.target as Element).closest?.(OVERLAY)
    const from = e.relatedTarget as HTMLElement | null
    if (overlay && from && !overlay.contains(from) && !cameFrom.has(overlay)) cameFrom.set(overlay, from)
  }
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations)
      for (const node of mutation.removedNodes) {
        if (!(node instanceof Element)) continue
        for (const overlay of [...(node.matches(OVERLAY) ? [node] : []), ...node.querySelectorAll(OVERLAY)]) {
          const back = cameFrom.get(overlay)
          const lost = !document.activeElement || document.activeElement === document.body
          if (!back || !lost || !back.isConnected || back.closest('[inert], [hidden]')) continue
          if (ran.has(overlay) && inField(back)) continue
          back.focus({ preventScroll: true })
        }
      }
  })
  document.addEventListener('focusin', onFocusIn)
  observer.observe(document.body, { childList: true, subtree: true })
  return () => {
    document.removeEventListener('focusin', onFocusIn)
    observer.disconnect()
  }
}
