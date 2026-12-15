import type { Person } from '../api/person.ts'
import { nameOf } from '../text/addresses.ts'
import { quotedHeaderIn, trimStart, writtenPerson } from './forwarded.ts'
import { QUOTES, RULE_LINE, headerAt, isBlank, linesWithNodes, quoteStart, type Line } from './quoting.ts'
import { LANGUAGES, wordsFor } from '../text/languages.ts'
import { datesIn, timesOn } from '../text/maildates.ts'
import { HOUR_MS, MINUTE_MS } from '../text/dates.ts'

const MOST = 30
const ZONE_STEP_MS = 15 * MINUTE_MS
export const ZONES_APART_MS = 26 * HOUR_MS

// A quote header gives the writer's clock to the minute without a zone, which is read here as this Mac's.
export function sentAt(sent: string, date: string) {
  const apart = Date.parse(date) - Date.parse(sent)
  const offZones = apart - Math.round(apart / ZONE_STEP_MS) * ZONE_STEP_MS
  return Math.abs(apart) < ZONES_APART_MS && Math.abs(offZones) < MINUTE_MS
}
const WROTE = new RegExp(wordsFor('wrote', LANGUAGES).source, 'giu')
const UP_TO_WRITER = [/^.*\d(?:\s*(?:[ap]\.?\s?m\.?|h)(?!\p{L}))?[\s,]*/isu, /^.*,\s*/su]

export type QuotedMail = {
  from: Person
  to: Person[]
  cc: Person[]
  subject: string
  date: string
  sent: string | null
  html: string
  text: string
}

type Begin = Omit<QuotedMail, 'sent' | 'html' | 'text'> & { line: number; end: number }

function attribution(line: string): Omit<Begin, 'line' | 'end'> {
  const address = writtenPerson(line).address
  const at = address ? line.toLowerCase().indexOf(address) : -1
  const before = (at < 0 ? line.replace(/[:：]\s*$/, '') : line.slice(0, at)).replace(/[\s<[(]*(?:mailto:)?$/i, '').replace(WROTE, ' ')
  const quoted = before.match(/"([^"]+)"\s*$/)
  const cut = UP_TO_WRITER.find((pattern) => pattern.test(before))
  const writer = quoted ? quoted[1] : cut ? before.replace(cut, '') : before
  const date = before.slice(0, quoted ? quoted.index : before.length - writer.length).replace(/[\s,]+$/, '')
  const name = nameOf(writer.trim(), address)
  return { from: { ...(name && { name }), ...(address && { address }) }, to: [], cc: [], subject: '', date }
}

function beginsAt(texts: string[], i: number): Begin | null {
  const line = texts[i].trim()
  if (wordsFor('reply', LANGUAGES).test(line)) return { line: i, end: i, ...attribution(line) }
  const fields = RULE_LINE.test(line) ? i + 1 : i
  if (fields >= texts.length || !headerAt(texts, fields)) return null
  const header = quotedHeaderIn(texts.slice(i))
  return header && { ...header, line: i, end: i + header.end }
}

function beginsInText(text: string): Begin[] {
  const texts = text.split('\n').map((line) => line.replace(/^[>\s]+/, ''))
  const begins: Begin[] = []
  for (let i = 0; i < texts.length; i++) {
    const begin = beginsAt(texts, i)
    if (begin) (begins.push(begin), (i = begin.end))
  }
  return begins
}

export const peopleQuoted = (text: string): Person[] => beginsInText(text).flatMap((begin) => [begin.from, ...begin.to, ...begin.cc])

export function mailAnswered(text: string, reply: Date): { address: string; sent: string } | null {
  const begin = beginsInText(text)[0]
  const sent = begin && sentOf(begin.date, reply)
  return begin?.from.address && sent ? { address: begin.from.address.toLowerCase(), sent } : null
}

function sentOf(date: string, reply: Date): string | null {
  const day = datesIn(date, reply, LANGUAGES)[0]
  if (!day) return null
  const sent = new Date(`${day.iso}T${timesOn(date)[0] ?? '12:00'}`)
  return Number.isNaN(sent.getTime()) ? null : sent.toISOString()
}

function trimEnd(element: Element) {
  for (let last = element.lastChild; last; last = element.lastChild) {
    if (!isBlank(last)) return void (last.nodeType === 1 && trimEnd(last as Element))
    last.remove()
  }
}

function unwrap(element: Element) {
  for (;;) {
    const children = [...element.childNodes].filter((node) => !isBlank(node))
    const only = children.length === 1 && children[0].nodeType === 1 ? (children[0] as Element) : null
    if (!only?.matches(`blockquote, ${QUOTES}`)) return
    element.replaceChildren(...only.childNodes)
  }
}

const textOf = (element: Element) =>
  linesWithNodes(element)
    .map((line) => line.text.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

function mailBetween(quote: Element, after: Line, before: Line | undefined): Element {
  const document = quote.ownerDocument
  const range = document.createRange()
  range.setStartAfter(after.last!)
  if (before) range.setEndBefore(before.first!)
  else range.setEnd(quote, quote.childNodes.length)
  const mail = document.createElement('div')
  mail.append(range.cloneContents())
  unwrap(mail)
  trimStart(mail)
  trimEnd(mail)
  return mail
}

export function quotedMails(document: Document, subject: string, reply: Date, attached = false): QuotedMail[] {
  const start = quoteStart(document, subject, attached)
  if (!start) return []
  const range = document.createRange()
  range.setStartBefore(start)
  range.setEnd(document.body, document.body.childNodes.length)
  const quote = document.createElement('div')
  quote.append(range.cloneContents())
  const lines = linesWithNodes(quote)
  const texts = lines.map((line) => line.text)
  const begins: Begin[] = []
  for (let i = 0; i < lines.length && begins.length < MOST; i++) {
    const begin = lines[i].first ? beginsAt(texts, i) : null
    if (begin) (begins.push(begin), (i = begin.end))
  }
  return begins.map(({ line, end, ...header }, k) => {
    const mail = mailBetween(quote, lines[end], begins[k + 1] && lines[begins[k + 1].line])
    return { ...header, sent: sentOf(header.date, reply), html: mail.innerHTML, text: textOf(mail) }
  })
}
