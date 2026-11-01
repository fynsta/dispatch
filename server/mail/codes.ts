import { htmlToText } from './format.ts'
import { parseHTML } from 'linkedom'
import { languagesOf, wordsFor } from './languages.ts'

/*
 * The one-time code a message brings, as Gmail shows it above the mail to copy: a sign-in's, a verification's, a 2FA
 * code. It is a run of digits (or of capitals with digits) near words that say it is a code: before it ("Your
 * verification code is 482913", "Bestätigungscode: 4829") or right after ("482913 is your Instagram code"). Numbers
 * that only look like codes, as years, prices, phone numbers, order numbers and those in links, aren't taken, nor codes
 * of another kind: a postal code, a company's, a discount code, a meeting's passcode. Where the HTML sets one element
 * apart as senders set a code (big, spaced, monospaced, or named for it), that is the one. Real mail it is tested on is
 * in test/codes/ (codes.mails.test.js).
 */

// Digits alone, or grouped in threes or fours (`482 913`, `4829-1366`), with a sender's prefix (`G-482913`) left off.
const DIGIT_RUN = String.raw`(?:\d{3}[ -]\d{3}|\d{4}[ -]\d{4}|\d{4,8})`
const DIGITS = new RegExp(
  String.raw`(?<![\p{L}\p{N}#€$£¥+./,:@_-])(?:\p{Lu}{1,3}-)?(${DIGIT_RUN})(?![\p{L}\p{N}%€$£@_]|[.,:/-]\d|[ \t]\d)`,
  'gu',
)
// A recognized code label can touch its digits in languages without spaces between words.
const CONNECTED = new RegExp(
  String.raw`^([\s:：]*(?:\p{L}{1,4})?[\s:：]*)(${DIGIT_RUN})(?![A-Za-z\d%€$£@_]|[.,:/-]\d|[ \t]\d)`,
  'u',
)
const CODE_ELEMENT = new RegExp(`^(?:${DIGIT_RUN}|[A-Za-z0-9]{4,8}|[A-Z0-9]{3}-[A-Z0-9]{3,4})$`)
// Capitals with digits, as some senders' codes are (`X7K2PQ`), taken only alone on a line or right after the words.
const MIXED = /(?<![\p{L}\p{N}#./_-])((?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{4,8})(?![\p{L}\p{N}_-]|[.,:/]\w)/gu
// Taken only alone on a line: letters of either case with digits (`HXH8h5`, `0PFX`), and capitals in two halves (`CPE-FGH`).
const ALONE = /(?<![\p{L}\p{N}#./_-])((?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{4,8}|[A-Z0-9]{3}-[A-Z0-9]{3,4})(?![\p{L}\p{N}_-]|[.,:/]\w)/gu
// What makes an element hold a code, as senders set it apart: big, spaced or monospaced, or named for it.
const EMPHASIS = /font-size\s*:\s*(?:1[89]|[2-9]\d)(?:\.\d+)?px|letter-spacing\s*:\s*(?!0(?![.\d])|normal)|font-family\s*:[^;]*mono/iu
const NAMED = /(?:^|[\s_-])(?:code|otp|pin|passcode|token)(?:$|[\s_-])/iu

// How far from the words a code may be: after them, before them (as in "482913 is your code"), and alone on a line after.
const AFTER = 160
const BEFORE = 40
const LINE_AFTER = 400
// The start of a message, where its code is; the rest is footers and what was quoted.
const READ = 6000

/**
 * The one-time code in a message with this `subject` and `text`, as it is to be typed (without spaces); else null. Its
 * `html` supplies the code's own element where there is one, and text where the plain-text part leaves it out.
 */
export function codeOf({ subject = '', text = '', html = '' }: { subject?: string | null; text?: string | null; html?: string | null } = {}) {
  const languages = languagesOf({ subject, text, html }) as string[]
  const says = wordsFor('code', languages)
  if (html && says.test(`${subject}\n${text}\n${html}`)) {
    const { document } = parseHTML(html.slice(0, READ * 10))
    // A code's own element is stronger evidence than a nearby order or phone number; words must still identify a code.
    const codes = new Set(
      [...document.querySelectorAll('*')]
        .filter((e) => setApart(e) && CODE_ELEMENT.test(e.textContent.trim()))
        .map((e) => e.textContent.trim().replace(/[ -]/g, '')),
    )
    const preferred = codes.size === 1 ? [...codes][0] : null
    const found = codeIn(subject ?? '', htmlToText(html.slice(0, READ * 10)), languages, preferred)
    if (found) return found
  }
  return codeIn(subject ?? '', text ?? '', languages)
}

/**
 * Whether an element is set apart as a code is: one of HTML's for code, or styled or named so.
 */
function setApart(element: Element) {
  return (
    /^(?:CODE|KBD|SAMP)$/.test(element.tagName) ||
    EMPHASIS.test(element.getAttribute('style') ?? '') ||
    NAMED.test(`${element.getAttribute('class') ?? ''} ${element.getAttribute('id') ?? ''}`)
  )
}

function codeIn(subject: string, text: string, languages: string[], preferred: string | null = null) {
  const all = `${subject}\n${text.slice(0, READ)}`
    // Links and addresses hold numbers that are no codes; a space keeps where the rest is.
    .replace(/\b(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/giu, (found) => ' '.repeat(found.length))
  const spans = (feature: string) =>
    [...all.matchAll(new RegExp(wordsFor(feature, languages).source, 'giu'))].map((m) => ({
      start: m.index,
      end: m.index + m[0].length,
    }))
  // Words for a code of another kind, as a postal code, a company's or a discount code, say nothing of one to sign in with.
  const other = spans('otherCode')
  const says = spans('code').filter((s) => !other.some((o) => o.start < s.end && o.end > s.start))
  if (!says.length) return null
  let best: { code: string; score: number } | null = null
  const consider: (code: string, start: number, end: number, mixed: boolean) => void = (code, start, end, mixed): void => {
    const alone = aloneOnLine(all, start, end)
    const distance = Math.min(
      ...says.map((s) => {
        if (s.end <= start) {
          const gap = all.slice(s.end, start)
          // A number between, as in "registration number 304580906 and authorisation code of LB002119 … LT-08130", is the
          // one the words are about, unless the mail sets the code apart.
          if (/\d{3}/.test(gap) && code.replace(/[ -]/g, '') !== preferred) return Infinity
          // Right after the words, as in "code: X7K2PQ", or on its own line below them.
          if (mixed && !alone && !/^[\s:：]*(?:\p{L}{1,8})?[\s:：]*$/iu.test(gap)) return Infinity
          return gap.length <= (alone ? LINE_AFTER : AFTER) ? gap.length : Infinity
        }
        if (s.start >= end && !mixed)
          return s.start - end <= BEFORE && !/\n\s*\n/.test(all.slice(end, s.start)) ? s.start - end + 1 : Infinity
        return Infinity
      }),
    )
    if (distance === Infinity) return
    // A year, as in "© 2026", isn't one, unless the words come right before it.
    if (/^(?:19|20)\d\d$/.test(code) && distance > 3) return
    const score = distance - (alone ? 60 : 0) - (code.replace(/[ -]/g, '') === preferred ? 120 : 0)
    if (!best || score < best.score) best = { code: code.replace(/[ -]/g, ''), score }
  }
  for (const m of all.matchAll(DIGITS)) {
    const start = m.index + m[0].length - m[1].length
    if (!priceOrNumber(all, m.index, languages)) consider(m[1], start, start + m[1].length, false)
  }
  for (const label of says) {
    const match = all.slice(label.end, label.end + 48).match(CONNECTED)
    if (!match) continue
    const start = label.end + match[1].length
    // Latin letters touching the digits form an identifier; do not take just its numeric suffix.
    if (/\p{Script=Latin}/u.test(all[start - 1] ?? '')) continue
    if (!priceOrNumber(all, start, languages)) consider(match[2], start, start + match[2].length, false)
  }
  for (const m of all.matchAll(MIXED))
    if (!priceOrNumber(all, m.index, languages)) consider(m[1], m.index, m.index + m[1].length, true)
  for (const m of all.matchAll(ALONE))
    if (aloneOnLine(all, m.index, m.index + m[1].length) && !priceOrNumber(all, m.index, languages))
      consider(m[1], m.index, m.index + m[1].length, true)
  // Set in `consider`, which the checker doesn't follow.
  return (best as { code: string } | null)?.code ?? null
}

/**
 * Whether the text from `start` to `end` stands alone on its line, with no more than punctuation around it.
 */
function aloneOnLine(all: string, start: number, end: number) {
  const from = all.lastIndexOf('\n', start - 1) + 1
  const to = all.indexOf('\n', end)
  const line = all.slice(from, to < 0 ? undefined : to)
  return /^[\s*_>|:："'„“”«»()[\]-]*$/u.test(line.slice(0, start - from) + line.slice(end - from))
}

/**
 * Whether the number at `at` follows what says it is a sum or a number of something else: a price, an order, a phone.
 */
function priceOrNumber(all: string, at: number, languages: string[]) {
  const before = all.slice(Math.max(0, at - 24), at)
  return (
    /(?:[€$£¥]|\b(?:eur|usd|chf|gbp)|#)\s*:?\s*$/iu.test(before) ||
    wordsFor('notCode', languages).test(before) ||
    /\d[ \t]$/.test(before)
  )
}
