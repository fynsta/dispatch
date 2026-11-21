import { htmlToText } from '../text/html.ts'
import { parseHTML } from 'linkedom'
import { languagesOf, wordsFor } from '../text/languages.ts'

/*
 * Extracts the one-time code from a message (sign-in, verification, 2FA) so it can be shown above the mail for copying.
 * A code is a run of digits (or capitals mixed with digits) near words that name it as a code, before it ("Your
 * verification code is 482913", "Bestätigungscode: 4829") or right after ("482913 is your Instagram code"). Numbers that
 * merely look like codes (years, prices, phone and order numbers, numbers in links) and other kinds of codes (postal,
 * company, discount, meeting passcodes, booking PINs) are ignored. If the HTML sets one element apart the way senders style codes
 * (large, letter-spaced, monospaced, or named for it), that element wins. Real mail it is tested against is in
 * test/codes/ (codes.mails.test.ts).
 */

// Digits alone, or grouped in threes or fours (`482 913`, `4829-1366`); a sender's prefix (`G-482913`) is not part of the code.
const DIGIT_RUN = String.raw`(?:\d{3}[ -]\d{3}|\d{4}[ -]\d{4}|\d{4,8})`
const DIGITS = new RegExp(
  String.raw`(?<![\p{L}\p{N}#€$£¥+./,:@_-])(?:\p{Lu}{1,3}-)?(${DIGIT_RUN})(?![\p{L}\p{N}%€$£@_]|[.,:/-]\d|[ \t]\d)`,
  'gu',
)
// A code label can be directly attached to its digits in languages without spaces between words.
const CONNECTED = new RegExp(
  String.raw`^([\s:：]*(?:\p{L}{1,4})?[\s:：]*)(${DIGIT_RUN})(?![A-Za-z\d%€$£@_]|[.,:/-]\d|[ \t]\d)`,
  'u',
)
const CODE_ELEMENT = new RegExp(`^(?:${DIGIT_RUN}|[A-Za-z0-9]{4,8}|[A-Z0-9]{3}-[A-Z0-9]{3,4})$`)
// Capitals mixed with digits (`X7K2PQ`); accepted only alone on a line or right after the label.
const MIXED = /(?<![\p{L}\p{N}#./_-])((?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{4,8})(?![\p{L}\p{N}_-]|[.,:/]\w)/gu
// Accepted only alone on a line: mixed-case letters with digits (`HXH8h5`, `0PFX`) and capitals in two halves (`CPE-FGH`).
const ALONE = /(?<![\p{L}\p{N}#./_-])((?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{4,8}|[A-Z0-9]{3}-[A-Z0-9]{3,4})(?![\p{L}\p{N}_-]|[.,:/]\w)/gu
// How senders style a code element: large, letter-spaced or monospaced, or named for it.
const EMPHASIS = /font-size\s*:\s*(?:1[89]|[2-9]\d)(?:\.\d+)?px|letter-spacing\s*:\s*(?!0(?![.\d])|normal)|font-family\s*:[^;]*mono/iu
const NAMED = /(?:^|[\s_-])(?:code|otp|pin|passcode|token)(?:$|[\s_-])/iu

// Maximum distance in characters between the label and the code: code after the label, code before it ("482913 is
// your code"), and code alone on a line after the label.
const AFTER = 160
const BEFORE = 40
const LINE_AFTER = 400
// Only the start of the message is read; the rest is footers and quoted text.
const READ = 6000

/**
 * The one-time code in the message, normalized as typed (no spaces or hyphens), or null. `html` supplies the styled code
 * element when there is one and text the plain-text part lacks.
 */
export function codeOf({ subject = '', text = '', html = '' }: { subject?: string | null; text?: string | null; html?: string | null } = {}) {
  const languages = languagesOf({ subject, text, html }) as string[]
  const codeWords = wordsFor('code', languages)
  if (html && codeWords.test(`${subject}\n${text}\n${html}`)) {
    const head = html.slice(0, READ * 10)
    const { document } = parseHTML(head)
    // A styled code element beats a nearby order or phone number, but the message must still use code words.
    const codes = new Set(
      [...document.querySelectorAll('*')]
        .filter((e) => setApart(e) && CODE_ELEMENT.test(e.textContent.trim()))
        .map((e) => typed(e.textContent.trim())),
    )
    const preferred = codes.size === 1 ? [...codes][0] : null
    const found = codeIn(subject ?? '', htmlToText(head), languages, preferred)
    if (found) return found
  }
  return codeIn(subject ?? '', text ?? '', languages)
}

/** A code as it is typed, without the spaces or hyphens it is grouped with. */
const typed = (code: string) => code.replace(/[ -]/g, '')

/** Whether the element looks like a code display: a <code>/<kbd>/<samp> tag, or styled or named like one. */
function setApart(element: Element) {
  return (
    /^(?:CODE|KBD|SAMP)$/.test(element.tagName) ||
    EMPHASIS.test(element.getAttribute('style') ?? '') ||
    NAMED.test(`${element.getAttribute('class') ?? ''} ${element.getAttribute('id') ?? ''}`)
  )
}

function codeIn(subject: string, text: string, languages: string[], preferred: string | null = null) {
  const all = `${subject}\n${text.slice(0, READ)}`
    // Links and addresses contain numbers that aren't codes; blank them out but keep offsets intact.
    .replace(/\b(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/giu, (found) => ' '.repeat(found.length))
  const spans = (feature: string) =>
    [...all.matchAll(new RegExp(wordsFor(feature, languages).source, 'giu'))].map((m) => ({
      start: m.index,
      end: m.index + m[0].length,
    }))
  // Labels for other kinds of code (postal, company, discount) say nothing about a sign-in code.
  const otherKinds = spans('otherCode')
  const labels = spans('code').filter((s) => !otherKinds.some((o) => o.start < s.end && o.end > s.start))
  if (!labels.length) return null
  let best: { code: string; score: number } | null = null
  const consider: (code: string, start: number, end: number, mixed: boolean) => void = (code, start, end, mixed): void => {
    const asTyped = typed(code)
    const alone = aloneOnLine(all, start, end)
    const distance = Math.min(
      ...labels.map((s) => {
        if (s.end <= start) {
          const gap = all.slice(s.end, start)
          // A number between label and candidate, as in "registration number 304580906 and authorisation code of
          // LB002119 … LT-08130", is what the label refers to, unless the mail styles the candidate as the code.
          if (/\d{3}/.test(gap) && asTyped !== preferred) return Infinity
          // Must come right after the label ("code: X7K2PQ") or alone on its own line below it.
          if (mixed && !alone && !/^[\s:：]*(?:\p{L}{1,8})?[\s:：]*$/iu.test(gap)) return Infinity
          return gap.length <= (alone ? LINE_AFTER : AFTER) ? gap.length : Infinity
        }
        if (s.start >= end && !mixed)
          return s.start - end <= BEFORE && !/\n\s*\n/.test(all.slice(end, s.start)) ? s.start - end + 1 : Infinity
        return Infinity
      }),
    )
    if (distance === Infinity) return
    // A year ("© 2026") isn't a code, unless the label comes right before it.
    if (/^(?:19|20)\d\d$/.test(code) && distance > 3) return
    const score = distance - (alone ? 60 : 0) - (asTyped === preferred ? 120 : 0)
    if (!best || score < best.score) best = { code: asTyped, score }
  }
  for (const m of all.matchAll(DIGITS)) {
    const start = m.index + m[0].length - m[1].length
    if (!priceOrNumber(all, m.index, languages)) consider(m[1], start, start + m[1].length, false)
  }
  for (const label of labels) {
    const match = all.slice(label.end, label.end + 48).match(CONNECTED)
    if (!match) continue
    const start = label.end + match[1].length
    // Latin letters directly before the digits make an identifier; don't take just its numeric suffix.
    if (/\p{Script=Latin}/u.test(all[start - 1] ?? '')) continue
    if (!priceOrNumber(all, start, languages)) consider(match[2], start, start + match[2].length, false)
  }
  for (const m of all.matchAll(MIXED))
    if (!priceOrNumber(all, m.index, languages)) consider(m[1], m.index, m.index + m[1].length, true)
  for (const m of all.matchAll(ALONE))
    if (aloneOnLine(all, m.index, m.index + m[1].length) && !priceOrNumber(all, m.index, languages))
      consider(m[1], m.index, m.index + m[1].length, true)
  // `best` is assigned inside `consider`, which TypeScript's flow analysis doesn't follow.
  return (best as { code: string } | null)?.code ?? null
}

/** Whether the text from `start` to `end` is alone on its line, with at most punctuation around it. */
function aloneOnLine(all: string, start: number, end: number) {
  const from = all.lastIndexOf('\n', start - 1) + 1
  const to = all.indexOf('\n', end)
  const line = all.slice(from, to < 0 ? undefined : to)
  return /^[\s*_>|:："'„“”«»()[\]-]*$/u.test(line.slice(0, start - from) + line.slice(end - from))
}

/** Whether the number at `at` is preceded by something marking it as a price, order or phone number rather than a code. */
function priceOrNumber(all: string, at: number, languages: string[]) {
  const before = all.slice(Math.max(0, at - 32), at)
  return (
    /(?:[€$£¥]|\b(?:eur|usd|chf|gbp)|#)\s*:?\s*$/iu.test(before) ||
    wordsFor('notCode', languages).test(before) ||
    /\d[ \t]$/.test(before)
  )
}
