/*
 * Find in the conversation read: where what is looked for is in the messages as they show, in the page and in the frames
 * HTML mail shows in, as find.ts matches it. They are marked with the CSS Custom Highlight API, which changes nothing in the
 * page or the mail. A match lies within one run of text: a word half in bold is not found.
 */
import { matchesIn } from '../compose/find'

export type PageMatch = { range: Range; frame: HTMLIFrameElement | null }

// What shows no text: styles, scripts and the like.
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'HEAD'])
/** The names the matches are marked by, styled as `::highlight(find)` here and in each frame. */
export const MARKS = ['find', 'find-current'] as const

/** Every match of `query` under `root`, in the order they show, in the frames under it too. */
export function findIn(root: Element, query: string, matchCase = false): PageMatch[] {
  const found: PageMatch[] = []
  if (!query) return found
  const walk = (node: Node, frame: HTMLIFrameElement | null) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node as Text
      for (const [start, end] of matchesIn(text.data, query, matchCase)) {
        const range = text.ownerDocument.createRange()
        range.setStart(text, start)
        range.setEnd(text, end)
        found.push({ range, frame })
      }
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as Element
    // Text that doesn't show, as the hidden line mail starts with for the list's preview, isn't found.
    if (SKIP.has(element.nodeName) || ('checkVisibility' in element && !element.checkVisibility())) return
    if (element.nodeName === 'IFRAME') {
      const body = (element as HTMLIFrameElement).contentDocument?.body
      if (body) walk(body, element as HTMLIFrameElement)
      return
    }
    for (const child of element.childNodes) walk(child, frame)
  }
  walk(root, null)
  return found
}

type Registry = Map<string, Set<Range>>
type View = Window & { Highlight?: new (...ranges: Range[]) => Set<Range>; CSS?: { highlights?: Registry } }

/** The documents of `root`: its own and its frames'. */
const documentsOf = (root: Element) => [root.ownerDocument, ...[...root.querySelectorAll('iframe')].flatMap((f) => f.contentDocument ?? [])]

/** Marks the matches in each document they are in, the one gone to apart, where the browser can. */
export function mark(root: Element, matches: PageMatch[], current: number) {
  for (const doc of documentsOf(root)) {
    const view = doc.defaultView as View | null
    const registry = view?.CSS?.highlights
    if (!registry || !view?.Highlight) continue
    const here = matches.filter((m) => m.range.startContainer.ownerDocument === doc)
    registry.set('find', new view.Highlight(...here.filter((m) => m !== matches[current]).map((m) => m.range)))
    registry.set('find-current', new view.Highlight(...here.filter((m) => m === matches[current]).map((m) => m.range)))
  }
}

export function unmark(root: Element) {
  for (const doc of documentsOf(root)) for (const name of MARKS) (doc.defaultView as View | null)?.CSS?.highlights?.delete(name)
}

/** Scrolls `scroller` to the match, where it is out of sight, to a third of the way down. */
export function reveal(match: PageMatch, scroller: Element) {
  // jsdom measures no ranges in frames.
  const box = match.range.getBoundingClientRect?.()
  if (!box) return
  const top = (match.frame?.getBoundingClientRect().top ?? 0) + box.top
  const view = scroller.getBoundingClientRect()
  if (top >= view.top + 48 && top + box.height <= view.bottom - 48) return
  scroller.scrollBy?.({ top: top - view.top - view.height / 3, behavior: 'smooth' })
}
