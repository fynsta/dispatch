import { parseHtmlFragment } from '../text/html.ts'
import { patternsFor } from '../text/languages.ts'
import { INVISIBLE } from '../text/patterns.ts'
import type { Mail } from './bookings.ts'

let last: { html: Mail['html']; text: Mail['text']; lines: readonly string[]; body: Element | null } | null = null

export function laidOutLines(html: Mail['html'], text: Mail['text']) {
  if (last && last.html === html && last.text === text) return last
  const body = html ? laidOut(html) : null
  const lines = body
    ? linesIn(body)
    : String(text ?? '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
  last = { html, text, lines: Object.freeze(withoutPreviousTrip(lines)), body }
  return last
}

export const linesOf = (html: Mail['html'], text: Mail['text']) => laidOutLines(html, text).lines

function withoutPreviousTrip(lines: string[]) {
  const was = lines.findIndex((line) => patternsFor('previousTrip').some((p) => p.test(line)))
  const now = was < 0 ? -1 : lines.findIndex((line, i) => i > was && patternsFor('newTrip').some((p) => p.test(line)))
  return now < 0 ? lines : [...lines.slice(0, was), ...lines.slice(now)]
}

function laidOut(html: string) {
  const document = parseHtmlFragment(html)
  for (const element of document.querySelectorAll('style, script, head, title')) element.remove()
  for (const element of document.querySelectorAll('del, s, strike, [style*="line-through"]')) element.remove()
  for (const element of document.querySelectorAll('time[datetime]')) {
    const at = element.getAttribute('datetime')?.match(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?/)
    if (at) element.textContent = at[0]
  }
  const spaced = (node: Node): void => {
    if (node.nodeType === 3) node.textContent = (node.textContent ?? '').replace(/[\r\n]+/g, ' ')
    else if (!/^(?:PRE|TEXTAREA)$/.test(node.nodeName)) for (const child of node.childNodes) spaced(child)
  }
  spaced(document.body)
  for (const element of document.querySelectorAll('br, p, div, tr, li, h1, h2, h3, h4, h5, h6, table, td, th'))
    element.after(document.createTextNode('\n'))
  return document.body
}

export function linesIn(node: Node) {
  return (node.textContent ?? '')
    .replace(/[   ]/g, ' ')
    .replace(INVISIBLE, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
}
