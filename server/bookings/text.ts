import { documentOf } from '../mail/format.ts'
import { languagesOf, patternsFor } from '../mail/languages.ts'
import { monthKey, monthsFor } from '../mail/dates.ts'
import type { Mail } from './bookings.ts'

/*
 * What every kind of booking reads a mail's text with: its lines, one per cell, paragraph or line break, and the days
 * and times a line names, in the mail's languages.
 */

export const DAY_MS = 86_400_000
// How far before a mail's date what it books may start.
export const BEFORE = 3 * DAY_MS

export type Day = { iso: string; index: number }

const TIME = /(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?!\d)(?: ?([ap])\.?m\.?)?/gi
const MONTH = '(\\p{L}{3,20})\\.?'
const DATES: [ RegExp, (m: RegExpMatchArray, languages: string[]) => { y?: number | null; m: number; d: number } | null ][] = [
  // 2026-04-03
  [/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/gu, (m) => ({ y: +m[1], m: +m[2], d: +m[3] })],
  [
    /(?<!\d)(\d{4})\s*(?:年|년|\/)\s*(\d{1,2})\s*(?:月|월|\/)\s*(\d{1,2})(?:日|일)?(?!\d)/gu,
    (m) => ({ y: +m[1], m: +m[2], d: +m[3] }),
  ],
  // 03.04.2026
  [/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/gu, (m) => ({ y: +m[3], m: +m[2], d: +m[1] })],
  // 19/06/2023, accepted only when day and month are unambiguous: one of the two exceeds 12, or the mail isn't English
  // (only Americans put the month first)
  [
    /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/gu,
    (m, languages) =>
      +m[1] > 12 && +m[2] <= 12
        ? { y: +m[3], m: +m[2], d: +m[1] }
        : +m[2] > 12 && +m[1] <= 12
          ? { y: +m[3], m: +m[1], d: +m[2] }
          : [...languages].includes('en')
            ? null
            : { y: +m[3], m: +m[2], d: +m[1] },
  ],
  // 03APR26, 09Dec2026, 01May
  [
    /(?<![\p{L}\p{N}])(\d{2})(\p{L}{3})(\d{4}|\d{2})?(?![\p{L}\p{N}])/gu,
    (m, languages) => named(m[1], m[2], m[3], languages),
  ],
  // 3 Apr 2026, 3. April, 23 November 25, 11 Nov. 2026, 6th Oct 2024
  [
    new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})(?:\\.|st|nd|rd|th)? ${MONTH},? ?(\\d{4}|\\d{2}(?![\\d:]))?`, 'gu'),
    (m, languages) => named(m[1], m[2], m[3], languages),
  ],
  // Dec 03, 2026, April 3, Sep 13
  [
    new RegExp(`(?<![\\p{L}\\p{N}])${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.])(?:,? (\\d{4}))?`, 'gu'),
    (m, languages) => named(m[2], m[1], m[3], languages),
  ],
]

function named(day: string, month: string, year: string | undefined, languages: string[]) {
  const monthNumber = monthsFor(languages).get(monthKey(month))
  if (!monthNumber) return null
  const fullYear = year == null ? null : year.length === 2 ? 2000 + +year : +year
  return { y: fullYear, m: monthNumber, d: +day }
}

/** The dates a line names. A date without a year gets the first year in which it falls no earlier than a few days before `sent`. */
export function datesIn(line: string, sent: Date, languages = languagesOf({ text: line })) {
  const found: Day[] = []
  for (const [pattern, read] of DATES) {
    for (const m of line.matchAll(pattern)) {
      const d = read(m, languages)
      if (!d || d.m < 1 || d.m > 12 || d.d < 1 || d.d > 31) continue
      const y = d.y ?? yearAfter(d, sent)
      const at = new Date(Date.UTC(y, d.m - 1, d.d))
      if (at.getUTCDate() !== d.d) continue
      found.push({ iso: at.toISOString().slice(0, 10), index: m.index })
    }
  }
  return found
}

function yearAfter({ m, d }: { m: number; d: number }, sent: Date) {
  const from = sent.getTime() - BEFORE
  for (let y = sent.getUTCFullYear(); ; y++) if (Date.UTC(y, m - 1, d) >= from) return y
}

const clock = (m: RegExpMatchArray) => {
  let h = +m[1]
  if (m[3]?.toLowerCase() === 'p' && h < 12) h += 12
  if (m[3]?.toLowerCase() === 'a' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${m[2]}`
}

/** The times a line names as 24-hour 'HH:MM', so '4:00 PM' becomes '16:00'. */
export const timesOn = (line: string) => [...line.matchAll(TIME)].map((m) => clock(m))

// Cache of the last message's lines and the body they were read from, since each kind of booking reads the same message in turn.
let last: { html: Mail['html']; text: Mail['text']; lines: readonly string[]; body: Element | null } | null = null

/** A message's lines (see linesOf) and the laid-out body of its HTML they were read from; null for mail without HTML. */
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

/** A message's text with one line per cell, paragraph or line break, without empty lines. The result is shared and must not be modified. */
export const linesOf = (html: Mail['html'], text: Mail['text']) => laidOutLines(html, text).lines

/**
 * The lines without the trip as it was, where a change gives it under a heading of its own before the trip as it is
 * now ("Your Previous Itinerary", "New Itinerary"): it no longer applies, as struck-through text doesn't.
 */
function withoutPreviousTrip(lines: string[]) {
  const was = lines.findIndex((line) => patternsFor('previousTrip').some((p) => p.test(line)))
  const now = was < 0 ? -1 : lines.findIndex((line, i) => i > was && patternsFor('newTrip').some((p) => p.test(line)))
  return now < 0 ? lines : [...lines.slice(0, was), ...lines.slice(now)]
}

/** The body of `html` as it reads: without what isn't read, and with a line break after each cell, paragraph and break. */
function laidOut(html: string) {
  const document = documentOf(html)
  for (const element of document.querySelectorAll('style, script, head, title')) element.remove()
  // Struck-through text no longer applies; a changed itinerary shows the old time beside the new.
  for (const element of document.querySelectorAll('del, s, strike, [style*="line-through"]')) element.remove()
  // Prefer a sender's machine-readable date over its translated text, as local clock time without the trailing offset
  // (which would read as a time).
  for (const element of document.querySelectorAll('time[datetime]')) {
    const at = element.getAttribute('datetime')?.match(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?/)
    if (at) element.textContent = at[0]
  }
  // A source line break renders as a space, except inside PRE and TEXTAREA.
  const spaced = (node: Node): void => {
    if (node.nodeType === 3) node.textContent = (node.textContent ?? '').replace(/[\r\n]+/g, ' ')
    else if (!/^(?:PRE|TEXTAREA)$/.test(node.nodeName)) for (const child of node.childNodes) spaced(child)
  }
  spaced(document.body)
  for (const element of document.querySelectorAll('br, p, div, tr, li, h1, h2, h3, h4, h5, h6, table, td, th'))
    element.after(document.createTextNode('\n'))
  return document.body
}

/** The lines of a laid-out node, without empty ones. */
export function linesIn(node: Node) {
  return (node.textContent ?? '')
    .replace(/[   ]/g, ' ')
    .replace(/[​-‍⁠﻿͏­]/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
}
