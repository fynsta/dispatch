import { matchesIn } from '../find'

export type PageMatch = { range: Range; frame: HTMLIFrameElement | null }

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'HEAD'])
const MARKS = ['find', 'find-current'] as const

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

const documentsOf = (root: Element) => [root.ownerDocument, ...[...root.querySelectorAll('iframe')].flatMap((f) => f.contentDocument ?? [])]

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

export function reveal(match: PageMatch, scroller: Element) {
  // jsdom can't measure ranges in frames.
  const box = match.range.getBoundingClientRect?.()
  if (!box) return
  const top = (match.frame?.getBoundingClientRect().top ?? 0) + box.top
  const view = scroller.getBoundingClientRect()
  if (top >= view.top + 48 && top + box.height <= view.bottom - 48) return
  scroller.scrollBy?.({ top: top - view.top - view.height / 3, behavior: 'smooth' })
}
