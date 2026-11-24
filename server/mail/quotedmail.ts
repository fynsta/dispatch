import type { Person } from '../api/mail.js'
import { nameOf } from '../text/addresses.ts'
import { quotedHeaderIn, trimStart, writtenPerson } from './forwarded.ts'
import { QUOTES, RULE_LINE, headerAt, isBlank, linesWithNodes, quoteStart, type Line } from './quoting.ts'
import { LANGUAGES, wordsFor } from '../text/languages.ts'
import { datesIn, timesOn } from '../text/maildates.ts'

/*
 * The earlier mails a reply quotes, read back out of its quote, so a conversation can show mail the user never got.
 * Each begins at a quoted header (From, Sent, To, Subject) or an attribution line ("On … Clara wrote:") and runs to the
 * next. Both are in the replier's app and language, which may not be the mail's.
 */
const MOST = 30
const WROTE = new RegExp(wordsFor('wrote', LANGUAGES).source, 'giu')
// Up to the last digit of the attribution's date or time (with its "AM"), or without one its last comma: what follows
// is the writer, whose name may have a comma of its own ("Weber, Clara").
const UP_TO_WRITER = [/^.*\d(?:\s*(?:[ap]\.?\s?m\.?|h)(?!\p{L}))?[\s,]*/isu, /^.*,\s*/su]

export type QuotedMail = {
  from: Person
  to: Person[]
  cc: Person[]
  subject: string
  /** When it was sent, as the quote says it. */
  date: string
  /** That time read in this Mac's time zone, or null when the quote's date can't be read. */
  sent: string | null
  html: string
  text: string
}

type Begin = Omit<QuotedMail, 'sent' | 'html' | 'text'> & { line: number; end: number }

/** The writer of an attribution line and the date it gives before their name. */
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

/** The quoted mail that begins at `texts[i]`, by its header or its attribution line. */
function beginsAt(texts: string[], i: number): Begin | null {
  const line = texts[i].trim()
  if (wordsFor('reply', LANGUAGES).test(line)) return { line: i, end: i, ...attribution(line) }
  const fields = RULE_LINE.test(line) ? i + 1 : i
  if (fields >= texts.length || !headerAt(texts, fields)) return null
  const header = quotedHeaderIn(texts.slice(i))
  return header && { ...header, line: i, end: i + header.end }
}

/** The people a quote's attribution lines and headers name, in a text with its `>` marks: writers, then whom they wrote to. */
export function peopleQuoted(text: string): Person[] {
  const texts = text.split('\n').map((line) => line.replace(/^[>\s]+/, ''))
  const people: Person[] = []
  for (let i = 0; i < texts.length; i++) {
    const begin = beginsAt(texts, i)
    if (begin) (people.push(begin.from, ...begin.to, ...begin.cc), (i = begin.end))
  }
  return people
}

/** The date the quote gives, read in this Mac's time zone; a year it leaves out is the one before `reply`. */
function sentOf(date: string, reply: Date): string | null {
  const day = datesIn(date, reply, LANGUAGES)[0]
  if (!day) return null
  const sent = new Date(`${day.iso}T${timesOn(date)[0] ?? '12:00'}`)
  return Number.isNaN(sent.getTime()) ? null : sent.toISOString()
}

/** Removes the rules and empty elements a cut leaves at the end, as far down as they go. */
function trimEnd(element: Element) {
  for (let last = element.lastChild; last; last = element.lastChild) {
    if (!isBlank(last)) return void (last.nodeType === 1 && trimEnd(last as Element))
    last.remove()
  }
}

/** Takes away the quote markup that a quoted mail sits in alone, which would indent it. */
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

/** The part of `quote` from after one line to before another, or to its end. */
function between(quote: Element, after: Line, before: Line | undefined): Element {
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

/**
 * The mails a reply's trailing quote holds, the one it answers first. `reply` is when it was sent, for quotes that
 * leave out the year. None for a forward or a reply written between the quote's lines, as those show whole.
 */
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
    const mail = between(quote, lines[end], begins[k + 1] && lines[begins[k + 1].line])
    return { ...header, sent: sentOf(header.date, reply), html: mail.innerHTML, text: textOf(mail) }
  })
}
