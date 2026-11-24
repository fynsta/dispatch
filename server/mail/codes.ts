import { htmlToText, parseHtml } from '../text/html.ts'
import { languagesOf, wordsFor } from '../text/languages.ts'

const DIGIT_RUN = String.raw`(?:\d{3}[ -]\d{3}|\d{4}[ -]\d{4}|\d{4,8})`
const DIGITS = new RegExp(
  String.raw`(?<![\p{L}\p{N}#€$£¥+./,:@_-])(?:\p{Lu}{1,3}-)?(${DIGIT_RUN})(?![\p{L}\p{N}%€$£@_]|[.,:/-]\d|[ \t]\d)`,
  'gu',
)
const CONNECTED = new RegExp(
  String.raw`^([\s:：]*(?:\p{L}{1,4})?[\s:：]*)(${DIGIT_RUN})(?![A-Za-z\d%€$£@_]|[.,:/-]\d|[ \t]\d)`,
  'u',
)
const CODE_ELEMENT = new RegExp(`^(?:${DIGIT_RUN}|[A-Za-z0-9]{4,8}|[A-Z0-9]{3}-[A-Z0-9]{3,4})$`)
const MIXED = /(?<![\p{L}\p{N}#./_-])((?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{4,8})(?![\p{L}\p{N}_-]|[.,:/]\w)/gu
const ALONE = /(?<![\p{L}\p{N}#./_-])((?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{4,8}|[A-Z0-9]{3}-[A-Z0-9]{3,4})(?![\p{L}\p{N}_-]|[.,:/]\w)/gu
const EMPHASIS = /font-size\s*:\s*(?:1[89]|[2-9]\d)(?:\.\d+)?px|letter-spacing\s*:\s*(?!0(?![.\d])|normal)|font-family\s*:[^;]*mono/iu
const NAMED = /(?:^|[\s_-])(?:code|otp|pin|passcode|token)(?:$|[\s_-])/iu

const AFTER = 160
const BEFORE = 40
const LINE_AFTER = 400
const READ = 6000

export function codeOf({ subject = '', text = '', html = '' }: { subject?: string | null; text?: string | null; html?: string | null } = {}) {
  const languages = languagesOf({ subject, text, html }) as string[]
  const codeWords = wordsFor('code', languages)
  if (html && codeWords.test(`${subject}\n${text}\n${html}`)) {
    const head = html.slice(0, READ * 10)
    const document = parseHtml(head)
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

const typed = (code: string) => code.replace(/[ -]/g, '')

function setApart(element: Element) {
  return (
    /^(?:CODE|KBD|SAMP)$/.test(element.tagName) ||
    EMPHASIS.test(element.getAttribute('style') ?? '') ||
    NAMED.test(`${element.getAttribute('class') ?? ''} ${element.getAttribute('id') ?? ''}`)
  )
}

function codeIn(subject: string, text: string, languages: string[], preferred: string | null = null) {
  const all = `${subject}\n${text.slice(0, READ)}`
    .replace(/\b(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/giu, (found) => ' '.repeat(found.length))
  const spans = (feature: string) =>
    [...all.matchAll(new RegExp(wordsFor(feature, languages).source, 'giu'))].map((m) => ({
      start: m.index,
      end: m.index + m[0].length,
    }))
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
          if (/\d{3}/.test(gap) && asTyped !== preferred) return Infinity
          if (mixed && !alone && !/^[\s:：]*(?:\p{L}{1,8})?[\s:：]*$/iu.test(gap)) return Infinity
          return gap.length <= (alone ? LINE_AFTER : AFTER) ? gap.length : Infinity
        }
        if (s.start >= end && !mixed)
          return s.start - end <= BEFORE && !/\n\s*\n/.test(all.slice(end, s.start)) ? s.start - end + 1 : Infinity
        return Infinity
      }),
    )
    if (distance === Infinity) return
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

function aloneOnLine(all: string, start: number, end: number) {
  const from = all.lastIndexOf('\n', start - 1) + 1
  const to = all.indexOf('\n', end)
  const line = all.slice(from, to < 0 ? undefined : to)
  return /^[\s*_>|:："'„“”«»()[\]-]*$/u.test(line.slice(0, start - from) + line.slice(end - from))
}

function priceOrNumber(all: string, at: number, languages: string[]) {
  const before = all.slice(Math.max(0, at - 32), at)
  return (
    /(?:[€$£¥]|\b(?:eur|usd|chf|gbp)|#)\s*:?\s*$/iu.test(before) ||
    wordsFor('notCode', languages).test(before) ||
    /\d[ \t]$/.test(before)
  )
}
