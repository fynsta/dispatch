import { franc, francAll } from 'franc-min'
import { VOCABULARY, SHARED } from './vocabulary.ts'
import { monthKey, monthsFor } from './maildates.ts'
import { IGNORABLE } from './patterns.ts'

const ISO: Record<string, string> = {
  eng: 'en',
  deu: 'de',
  fra: 'fr',
  spa: 'es',
  ita: 'it',
  por: 'pt',
  nld: 'nl',
  jpn: 'ja',
  cmn: 'zh',
  kor: 'ko',
  pol: 'pl',
  rus: 'ru',
}
const EVIDENCE = [
  'code',
  'attachment',
  'checkIn',
  'checkOut',
  'bookedAt',
  'confirmed',
  'hostel',
  'expects',
  'issued',
  'otherTime',
  'departure',
  'forward',
  'reply',
  'stay',
  'flightTo',
  'trainTo',
  'busTo',
  'reservationAt',
  'appointmentWith',
  'original',
  'from',
  'sent',
]
const probes = Object.fromEntries(
  Object.entries(VOCABULARY).map(([language, words]) => [
    language,
    new RegExp(EVIDENCE.flatMap((key) => (words[key] ? [`(?:${words[key].source})`] : [])).join('|'), 'imu'),
  ]),
)

export const LANGUAGES = Object.keys(VOCABULARY)

export type MailText = { text?: string | null; subject?: string | null; html?: string | null | false }

export function languagesOf({ text = '', subject = '', html = '' }: MailText = {}): string[] {
  const found = new Set<string>()
  // Outlook marks individual spans with lang attributes.
  for (const m of String(html || '')
    .slice(0, 100_000)
    .matchAll(/\s(?:xml:)?lang\s*=\s*["']?([a-z]{2,3})(?=[-\s"'>])/gi)) {
    const tag = m[1].toLowerCase()
    if (VOCABULARY[tag]) found.add(tag)
  }
  const visible = String(text ?? '').trim()
    ? String(text).slice(0, 32_000)
    : String(html || '')
        .slice(0, 32_000)
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, '\n')
  const sample = `${subject || ''}\n${visible}`
  for (const [language, probe] of Object.entries(probes)) if (probe.test(sample)) found.add(language)
  for (const match of sample.matchAll(/\d{1,2}(?:\.|st|nd|rd|th)?\s+(\p{L}{3,20})|(\p{L}{3,20})\s+\d{1,2}/gu)) {
    const month = monthKey(match[1] ?? match[2])
    if (monthsFor([]).has(month)) found.add('en')
    else for (const language of LANGUAGES) if (monthsFor([language]).has(month)) found.add(language)
  }
  const prose = proseOf(sample)
  for (const part of new Set([prose, ...prose.split(/\n\s*\n/).slice(0, 6)])) {
    // franc counts letter patterns, not words, so short text is unreliable.
    if ((part.match(/\p{L}/gu)?.length ?? 0) < 80) continue
    const tag = ISO[franc(part.slice(0, 1500), { minLength: 80 })]
    if (tag) found.add(tag)
  }
  return [...found]
}

export function writtenIn(text: string): string | undefined {
  const prose = proseOf(text).slice(0, 3000)
  const letters = prose.match(/\p{L}/gu)?.length ?? 0
  const latin = prose.match(/\p{Script=Latin}/gu)?.length ?? 0
  if (letters === 0 || (letters < 80 && latin * 2 >= letters)) return undefined
  const [[code, score], [, next] = [, 0]] = francAll(prose, { minLength: 1 })
  if (code === 'und' || next / score > CLOSE) return undefined
  return Intl.getCanonicalLocales(code)[0]
}

const proseOf = (text: string) => text.replace(/https?:\/\/\S+|\S+@\S+\.\S+/g, ' ').replace(IGNORABLE, ' ')

const CLOSE = 0.95

export function patternsFor(feature: string, languages: string[] = LANGUAGES): RegExp[] {
  return [
    ...new Set([SHARED[feature], ...languages.map((language) => VOCABULARY[language]?.[feature])].filter(Boolean)),
  ]
}

const compiled: Map<string, RegExp> = new Map()
export function wordsFor(feature: string, languages: string[]): RegExp {
  const key = `${feature}:${[...languages].sort().join(',')}`
  if (!compiled.has(key)) {
    if (compiled.size > 256) compiled.clear()
    compiled.set(
      key,
      new RegExp(
        patternsFor(feature, languages)
          .map((p) => `(?:${p.source})`)
          .join('|') || '(?!)',
        'imu',
      ),
    )
  }
  return compiled.get(key) as RegExp
}
