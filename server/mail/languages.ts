import { franc } from 'franc-min'
import { VOCABULARY, SHARED } from './vocabulary.ts'
import { monthKey, monthsFor } from './dates.ts'

/* Language evidence belongs to the mail, not the app's display language. Keep all languages a message provides evidence
 * for: a reply, its quote and a booking's labels need not be in the same one. Short fragments need vocabulary evidence;
 * statistical detection is only useful on prose. Nothing here fetches a model or sends text out.
 */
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

export type MailText = { text?: string | null; subject?: string | null; html?: string | null | false }

/** The supported languages declared in HTML or evidenced by the text; [] when none is clear. */
export function languagesOf({ text = '', subject = '', html = '' }: MailText = {}): string[] {
  const found = new Set<string>()
  // Nested lang attributes matter too: Outlook often marks each span, and quoted mail may have another language.
  for (const m of String(html || '')
    .slice(0, 100_000)
    .matchAll(/\s(?:xml:)?lang\s*=\s*["']?([a-z]{2,3})(?=[-\s"'>])/gi)) {
    const tag = m[1].toLowerCase()
    if (VOCABULARY[tag]) found.add(tag)
  }
  const visible = text
    ? String(text).slice(0, 32_000)
    : String(html || '')
        .slice(0, 32_000)
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, '\n')
  const sample = `${subject || ''}\n${visible}`
  for (const [language, probe] of Object.entries(probes)) if (probe.test(sample)) found.add(language)
  // A named date is useful evidence even in a short itinerary with no prose to classify.
  for (const match of sample.matchAll(/\d{1,2}(?:\.|st|nd|rd|th)?\s+(\p{L}{3,20})|(\p{L}{3,20})\s+\d{1,2}/gu)) {
    const month = monthKey(match[1] ?? match[2])
    if (monthsFor([]).has(month)) found.add('en')
    else for (const language of Object.keys(VOCABULARY)) if (monthsFor([language]).has(month)) found.add(language)
  }
  // A bounded number of paragraphs finds a second language without letting a footer dominate the whole message.
  const prose = sample.replace(/https?:\/\/\S+|\S+@\S+\.\S+/g, ' ')
  for (const part of new Set([prose, ...prose.split(/\n\s*\n/).slice(0, 6)])) {
    if ((part.match(/\p{L}/gu)?.length ?? 0) < 80) continue
    const tag = ISO[franc(part.slice(0, 1500), { minLength: 80 })]
    if (tag) found.add(tag)
  }
  return [...found]
}

/** The patterns for a feature, limited to the message's languages, plus language-independent labels. */
export function patternsFor(feature: string, languages: string[] = Object.keys(VOCABULARY)): RegExp[] {
  return [
    ...new Set([SHARED[feature], ...languages.map((language) => VOCABULARY[language]?.[feature])].filter(Boolean)),
  ]
}

const compiled: Map<string, RegExp> = new Map()
/** A combined expression for labels without captures that callers depend on; missing vocabulary matches nothing. */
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
