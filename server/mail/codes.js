import { htmlToText } from './format.js'

/*
 * The one-time code a message brings, as Gmail shows it above the mail to copy: a sign-in's, a verification's, a 2FA
 * code. It is a run of digits (or of capitals with digits) near words that say it is a code: before it ("Your
 * verification code is 482913", "Bestätigungscode: 4829") or right after ("482913 is your Instagram code"). Numbers
 * that only look like codes, as years, prices, phone numbers, order numbers and those in links, aren't taken.
 */

// Words that say a code is near, in English and German.
const SAYS = new RegExp(
  [
    String.raw`\b(?:verification|verify|security|login|log-in|sign-in|signin|sign in|confirmation|access|one-time|one time|single-use|authentication|auth|2fa|two-factor|2-step|mfa|otp|activation|recovery|reset|your)\s+code\b`,
    // "your Instagram code", "your Microsoft account security code"
    String.raw`\byour\s[^\n.]{0,30}?\bcode\b`,
    String.raw`\b(?:use|enter)\s+(?:this|the following|the|the code below|this one-time)\s+code\b`,
    String.raw`\b(?:the\s+)?code\s+below\b`,
    String.raw`\bcode\s*(?:is|lautet|ist)\b`,
    String.raw`\bcode\s*[:：]`,
    String.raw`\b(?:passcode|pass code|otp|totp|one-time password|one-time pin|pin|tan|mtan)\b`,
    String.raw`(?:bestätigungs|sicherheits|verifizierungs|verifikations|anmelde|einmal|login|zugangs|aktivierungs|prüf|authentifizierungs|bestätigung|freigabe)-?code\b`,
    String.raw`\b(?:ihr|dein|deinen|ihren|den|der)\s+code\b`,
    String.raw`\beinmal-?passwort\b`,
  ].join('|'),
  'giu',
)

// Digits alone, or grouped in threes or fours (`482 913`, `4829-1366`), with a sender's prefix (`G-482913`) left off.
const DIGITS = /(?<![\p{L}\p{N}#€$£¥+./,:@_-])(?:\p{Lu}{1,3}-)?(\d{4,8}|\d{3}[ -]\d{3}|\d{4}[ -]\d{4})(?![\p{L}\p{N}%€$£@_]|[.,:/-]\d|[ \t]\d)/gu
// Capitals with digits, as some senders' codes are (`X7K2PQ`), taken only alone on a line or right after the words.
const MIXED = /(?<![\p{L}\p{N}#./_-])((?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,8})(?![\p{L}\p{N}_-]|[.,:/]\w)/gu

// How far from the words a code may be: after them, before them (as in "482913 is your code"), and alone on a line after.
const AFTER = 160
const BEFORE = 40
const LINE_AFTER = 400
// The start of a message, where its code is; the rest is footers and what was quoted.
const READ = 6000

/**
 * The one-time code in a message with this `subject` and `text`, as it is to be typed (without spaces); else null. Its
 * `html` is read where the text holds none, as where its text part is empty.
 */
export function codeOf({ subject = '', text = '', html = '' } = {}) {
  const found = codeIn(subject ?? '', text ?? '')
  if (found || !html || !new RegExp(SAYS.source, 'iu').test(`${subject}\n${html}`)) return found
  return codeIn(subject ?? '', htmlToText(html.slice(0, READ * 10)))
}

function codeIn(subject, text) {
  const all = `${subject}\n${text.slice(0, READ)}`
    // Links and addresses hold numbers that are no codes; a space keeps where the rest is.
    .replace(/\b(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/giu, (found) => ' '.repeat(found.length))
  const says = [...all.matchAll(SAYS)].map((m) => ({ start: m.index, end: m.index + m[0].length }))
  if (!says.length) return null
  let best = null
  const consider = (code, start, end, mixed) => {
    const alone = aloneOnLine(all, start, end)
    const distance = Math.min(
      ...says.map((s) => {
        if (s.end <= start) {
          const gap = all.slice(s.end, start)
          // Right after the words, as in "code: X7K2PQ", or on its own line below them.
          if (mixed && !alone && !/^[\s:：]*(?:is|ist|lautet)?[\s:：]*$/iu.test(gap)) return Infinity
          return gap.length <= (alone ? LINE_AFTER : AFTER) ? gap.length : Infinity
        }
        if (s.start >= end && !mixed) return s.start - end <= BEFORE && !/\n\s*\n/.test(all.slice(end, s.start)) ? s.start - end + 1 : Infinity
        return Infinity
      }),
    )
    if (distance === Infinity) return
    // A year, as in "© 2026", isn't one, unless the words come right before it.
    if (/^(?:19|20)\d\d$/.test(code) && distance > 3) return
    const score = distance - (alone ? 60 : 0)
    if (!best || score < best.score) best = { code: code.replace(/[ -]/g, ''), score }
  }
  for (const m of all.matchAll(DIGITS)) {
    const start = m.index + m[0].length - m[1].length
    if (!priceOrNumber(all, m.index)) consider(m[1], start, start + m[1].length, false)
  }
  for (const m of all.matchAll(MIXED)) consider(m[1], m.index, m.index + m[1].length, true)
  return best?.code ?? null
}

/** Whether the text from `start` to `end` stands alone on its line, with no more than punctuation around it. */
function aloneOnLine(all, start, end) {
  const from = all.lastIndexOf('\n', start - 1) + 1
  const to = all.indexOf('\n', end)
  const line = all.slice(from, to < 0 ? undefined : to)
  return /^[\s*_>|:："'„“”«»()[\]-]*$/u.test(line.slice(0, start - from) + line.slice(end - from))
}

/** Whether the number at `at` follows what says it is a sum or a number of something else: a price, an order, a phone. */
function priceOrNumber(all, at) {
  const before = all.slice(Math.max(0, at - 24), at)
  return /(?:[€$£¥]|\b(?:eur|usd|chf|gbp)|\bno\.?|\bnr\.?|#|\border|\binvoice|\brechnung|\bbestellung|\btel\.?|\bphone|\btelefon|\bfax|\bkundennummer|\bcustomer|\bticket|\bplz|\bzip)\s*:?\s*$/iu.test(before) || /\d[ \t]$/.test(before)
}
