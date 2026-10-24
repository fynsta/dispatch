/** What sits over the window: a dialog, a sheet or the palette on its scrim, or a right-click's menu. */
const OVERLAY = '.scrim, .context-menu'

// Where focus was before it went into each overlay, and the overlays a command was run from.
const cameFrom = new WeakMap<Element, HTMLElement>()
const ran = new WeakSet<Element>()

const typedIn = (el: Element) => el.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])')

/**
 * Says that `el`'s overlay closes because a command was picked in it, which may take the keyboard somewhere else: focus
 * then goes back only to what isn't a field, so that a field it came from (the search) doesn't keep the keys the command
 * left to the shortcuts.
 */
export function commandRan(el: Element | null) {
  const overlay = el?.closest(OVERLAY)
  if (overlay) ran.add(overlay)
}

/**
 * Focus goes back where it was when an overlay closes, as a Mac's sheets and menus do, so the keyboard and VoiceOver
 * carry on from there: the row, the button or the field the palette or a dialog was opened from. Only where closing it
 * left focus nowhere, so what was picked in it can still take focus elsewhere, and only to what is still there.
 * Returns what stops it.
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
