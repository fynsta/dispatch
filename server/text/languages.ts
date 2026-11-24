import { franc, francAll } from 'franc-min'
import { VOCABULARY, SHARED } from './vocabulary.ts'
import { monthKey, monthsFor } from './maildates.ts'

/* Detects the languages a message is written in, independent of the app's display language. All languages with evidence
 * are kept: a reply, its quote and a booking's labels may differ. Short fragments need vocabulary evidence; statistical
 * detection only works on prose. Runs locally; no text leaves the machine.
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

/** Every language with vocabulary, for words a mail may hold in a language other than its own, such as a quoted header's. */
export const LANGUAGES = Object.keys(VOCABULARY)

export type MailText = { text?: string | null; subject?: string | null; html?: string | null | false }

/** The supported languages declared in HTML or evidenced by the text; [] when none is clear. */
export function languagesOf({ text = '', subject = '', html = '' }: MailText = {}): string[] {
  const found = new Set<string>()
  // Nested lang attributes count too: Outlook marks individual spans, and quoted mail may be in another language.
  for (const m of String(html || '')
    .slice(0, 100_000)
    .matchAll(/\s(?:xml:)?lang\s*=\s*["']?([a-z]{2,3})(?=[-\s"'>])/gi)) {
    const tag = m[1].toLowerCase()
    if (VOCABULARY[tag]) found.add(tag)
  }
  // Not html.ts's textFromHtml: the window reads this module, and that one brings the HTML parser with it.
  const visible = String(text ?? '').trim()
    ? String(text).slice(0, 32_000)
    : String(html || '')
        .slice(0, 32_000)
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, '\n')
  const sample = `${subject || ''}\n${visible}`
  for (const [language, probe] of Object.entries(probes)) if (probe.test(sample)) found.add(language)
  // A month name is evidence even in a short itinerary with no prose to classify.
  for (const match of sample.matchAll(/\d{1,2}(?:\.|st|nd|rd|th)?\s+(\p{L}{3,20})|(\p{L}{3,20})\s+\d{1,2}/gu)) {
    const month = monthKey(match[1] ?? match[2])
    if (monthsFor([]).has(month)) found.add('en')
    else for (const language of LANGUAGES) if (monthsFor([language]).has(month)) found.add(language)
  }
  // Checking a bounded number of paragraphs finds a second language without a footer dominating the whole message.
  const prose = proseOf(sample)
  for (const part of new Set([prose, ...prose.split(/\n\s*\n/).slice(0, 6)])) {
    if ((part.match(/\p{L}/gu)?.length ?? 0) < 80) continue
    const tag = ISO[franc(part.slice(0, 1500), { minLength: 80 })]
    if (tag) found.add(tag)
  }
  return [...found]
}

/**
 * The language tag (`fr`, `zh`) of the prose `text` is written in, among the languages franc-min tells apart; undefined
 * when there is too little of it to tell.
 */
export function writtenIn(text: string): string | undefined {
  const prose = proseOf(text).slice(0, 3000)
  const letters = prose.match(/\p{L}/gu)?.length ?? 0
  const latin = prose.match(/\p{Script=Latin}/gu)?.length ?? 0
  // Short Latin text could be any of many languages; a script of fewer languages tells its language in a word.
  if (letters === 0 || (letters < 80 && latin * 2 >= letters)) return undefined
  const [[code, score], [, next] = [, 0]] = francAll(prose, { minLength: 1 })
  // franc counts letter patterns, not words, so English such as "Important information" can rate about as French.
  if (code === 'und' || next / score > CLOSE) return undefined
  return Intl.getCanonicalLocales(code)[0]
}

// Newsletters pad their preheader with blanks such as the Hangul Filler, which Unicode counts as a Korean letter.
const proseOf = (text: string) => text.replace(/https?:\/\/\S+|\S+@\S+\.\S+|\p{Default_Ignorable_Code_Point}/gu, ' ')

// The share of the likeliest language's score above which the next is too close to tell them apart.
const CLOSE = 0.95

/** The patterns for a feature, limited to the message's languages, plus language-independent labels. */
export function patternsFor(feature: string, languages: string[] = LANGUAGES): RegExp[] {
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
