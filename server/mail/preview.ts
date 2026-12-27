import { shownFirst } from './forwarded.ts'
import { has, placesOf } from '../text/fold.ts'
import { INVISIBLE } from '../text/patterns.ts'
import { wordsOfHtml } from '../text/html.ts'
import { soughtIn } from '../query.ts'
import type { Summary } from '../api/mail.ts'

const HIDDEN = /<(div|span|p|td)\b[^>]*(?:display\s*:\s*none|class\s*=\s*["']?[^"'>]*preheader)[^>]*>([\s\S]*?)<\/\1>/gi

// Newsletters' plain text often contains stray HTML tags; `<name@host>` addresses don't match.
const TAG = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/gi

// Mail senders write their HTML's links into its plain text as `<https://…>`, and its headings as `= Heading =`.
const MARKUP = /<(?:https?|mailto):[^\s<>]*>|<!--[\s\S]{0,100}?-->/gi
const unmarked = (line: string) => line.trim().match(/^=+\s(.*)\s=+$/)?.[1] ?? line

const plainOf = (text: string) => text.replace(TAG, ' ').replace(MARKUP, ' ').split('\n').map(unmarked).join('\n')

const READ_MOST = 200 * 1024

const oneLine = (text: string) => text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()

const LONGEST = 240

const LEAD = 40

export const previewOf: (text: string, html?: string, subject?: string) => string = (text, html = '', subject = ''): string =>
  (preheaderOf(html) || shownIn(html, subject) || oneLine(plainOf(shownFirst(text, subject)))).slice(0, LONGEST)

function passageAt(text: string, at: number) {
  const begin = at > LEAD ? text.lastIndexOf(' ', at - LEAD) + 1 : 0
  return `${begin ? '…' : ''}${text.slice(begin, begin + LONGEST)}`
}

function passageAround(text: string, query: string) {
  const [at] = soughtIn(text, query)[0] ?? []
  return at === undefined ? null : passageAt(text, at)
}

const STRETCH = 4000
const OVERLAP = 100

export function filePassage(text: string, sought: string) {
  const line = oneLine(text)
  for (let from = 0; from < line.length; from += STRETCH) {
    const stretch = line.slice(from, from + STRETCH + OVERLAP)
    const [at] = has(stretch, sought) ? (placesOf(stretch, [sought], { wordStart: true })[0] ?? []) : []
    if (at !== undefined) return passageAt(line, from + at)
  }
  return line.slice(0, LONGEST)
}

export function foundPreview({ from, subject, snippet }: Pick<Summary, 'from' | 'subject' | 'snippet'>, text: string | null, query: string) {
  if (soughtIn(`${from?.name ?? ''} ${subject ?? ''}`, query).length) return snippet
  return passageAround(snippet, query) ?? (text ? passageAround(oneLine(plainOf(text)), query) : null) ?? snippet
}

export function preheaderOf(html: string) {
  for (const [, , inner] of html.slice(0, READ_MOST).matchAll(HIDDEN)) {
    const text = oneLine(wordsOfHtml(inner))
    if (text) return text
  }
  return ''
}

const shownIn: (html: string, subject: string) => string = (html, subject): string => oneLine(shownFirst(wordsOfHtml(html.slice(0, READ_MOST)), subject))
