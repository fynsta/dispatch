import { shownFirst } from './forwarded.ts'
import { INVISIBLE } from '../text/patterns.ts'
import { wordsOfHtml } from '../text/html.ts'

const OPENING = /<(div|span|p|td)\b([^<>]*)>/gi
const HIDES = /display\s*:\s*none|class\s*=\s*["']?[^"'>]{0,200}preheader/i

// Newsletters' plain text often contains stray HTML tags; `<name@host>` addresses don't match.
const TAG = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/gi

// Mail senders write their HTML's links into its plain text as `<https://…>`, and its headings as `= Heading =`.
const MARKUP = /<(?:https?|mailto):[^\s<>]*>|<!--[\s\S]{0,100}?-->/gi
const unmarked = (line: string) => line.trim().match(/^=+\s(.*)\s=+$/)?.[1] ?? line

export const plainOf = (text: string) => text.replace(TAG, ' ').replace(MARKUP, ' ').split('\n').map(unmarked).join('\n')

const READ_MOST = 200 * 1024

export const oneLine = (text: string) => text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()

export const LONGEST = 240

export const previewOf = (text: string, html = '', subject = '') =>
  (preheaderOf(html) || shownIn(html, subject) || oneLine(plainOf(shownFirst(text, subject)))).slice(0, LONGEST)

export function preheaderOf(html: string) {
  for (const hidden of hiddenIn(html.slice(0, READ_MOST))) {
    const text = oneLine(wordsOfHtml(hidden))
    if (text) return text
  }
  return ''
}

function* hiddenIn(html: string) {
  const unclosed = new Set<string>()
  let read = 0
  for (const { 0: tag, 1: name, 2: attributes, index } of html.matchAll(OPENING)) {
    const element = name.toLowerCase()
    if (index < read || unclosed.has(element) || !HIDES.test(attributes)) continue
    const rest = html.slice(index + tag.length)
    const length = rest.search(new RegExp(`</${element}>`, 'i'))
    if (length < 0) unclosed.add(element)
    else {
      yield rest.slice(0, length)
      read = index + tag.length + length
    }
  }
}

const shownIn = (html: string, subject: string) => oneLine(shownFirst(wordsOfHtml(html.slice(0, READ_MOST)), subject))
