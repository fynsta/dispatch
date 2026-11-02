/** Elements layered over the window: dialogs, sheets and the palette on their scrim, and context menus. */
const OVERLAY = '.scrim, .context-menu'

// The element focused before focus entered each overlay, and the overlays a command was run from.
const cameFrom = new WeakMap<Element, HTMLElement>()
const ran = new WeakSet<Element>()

const typedIn = (el: Element) => el.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])')

/**
 * Marks `el`'s overlay as closing because a command was picked in it. Focus then returns only to a non-field, so a
 * field it came from (the search) doesn't swallow keys meant for shortcuts.
 */
export function commandRan(el: Element | null) {
  const overlay = el?.closest(OVERLAY)
  if (overlay) ran.add(overlay)
}

/**
 * Restores focus to where it was before an overlay opened (a row, button or field), so keyboard and VoiceOver users
 * continue from there. Only applies when closing left focus nowhere, so something picked in the overlay can still take
 * focus, and only if the element is still in the page. Returns a function that stops it.
 */
export function focusBack(doc: Document = document): () => void {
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
          const lost = !doc.activeElement || doc.activeElement === doc.body
          if (!back || !lost || !back.isConnected || back.closest('[inert], [hidden]')) continue
          if (ran.has(overlay) && typedIn(back)) continue
          back.focus({ preventScroll: true })
        }
      }
  })
  doc.addEventListener('focusin', onFocusIn)
  observer.observe(doc.body, { childList: true, subtree: true })
  return () => {
    doc.removeEventListener('focusin', onFocusIn)
    observer.disconnect()
  }
}
