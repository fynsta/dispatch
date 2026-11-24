import { cloneElement, isValidElement, type ReactNode } from 'react'
import { englishOf, isLanguage, joined, nameIn, pickedLocale, say, translated, systemLanguage as supported, type Language, type Table, type Vars } from '../../server/text/i18n.ts'
import { GERMAN } from './locales/de'
import { store, stored } from './stored'
import { watched } from './watched'
export const LANGUAGES: [Language, string][] = [
  ['en', 'English'],
  ['de', 'Deutsch'],
]
const TABLES: Record<Language, Table> = { en: {}, de: GERMAN }
const STORED = 'language'

/** The system's language if Dispatch supports it; English otherwise. */
const systemLanguage = (): Language =>
  supported(typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language])

const storedLanguage = (): Language | undefined => {
  const kept = stored(STORED)
  return isLanguage(kept) ? kept : undefined
}

// Also kept in localStorage, so a window shows the right language from its first frame, before the settings load.
const shown = watched<Language>(storedLanguage() ?? systemLanguage())
let chosen: Language | 'system' = storedLanguage() ?? 'system'
// Set on the document so screen readers pick the right voice.
if (typeof document !== 'undefined') document.documentElement.lang = shown.get()

/** Switches the app to `language`; 'system' or undefined follows the system. */
export function setLanguage(language: Language | 'system' | undefined) {
  chosen = language && language !== 'system' ? language : 'system'
  const next = chosen === 'system' ? systemLanguage() : chosen
  store(STORED, chosen === 'system' ? undefined : chosen)
  document.documentElement.lang = next
  shown.set(next)
}

/** The language shown. */
export const language = shown.get

/**
 * The language tag the user reads, used for content translated on their behalf: the one picked in Settings → General,
 * else the system's first language, which may be one the app has no translation for. The region is dropped (German,
 * not German (Germany)) except for Chinese, where it decides the script.
 */
export function readingLanguage(): string {
  if (chosen !== 'system') return chosen
  const tag = (typeof navigator === 'undefined' ? undefined : (navigator.languages?.[0] ?? navigator.language)) || language()
  return /^zh\b/i.test(tag) ? tag : tag.split('-')[0].toLowerCase()
}

/** The name of a language or region by its code, in the language shown; the code where it has none. */
const nameOf = (type: 'language' | 'region', code: string) => nameIn(language(), type, code) ?? code

/** The name of the language `tag`, in the language shown: `de` is “German”, or “Deutsch” in German. */
export const languageName = (tag: string) => nameOf('language', tag)

/** The name of the country `code`, in the language shown: `DE` is “Germany”, or “Deutschland” in German. */
export const countryName = (code: string) => nameOf('region', code)

export const locale = (): string | undefined => pickedLocale(chosen)

/** Items joined as the language lists them: "A, B and C". */
export const listed = (items: string[]) => joined(items, locale())

/** Items of which one is meant: "A, B or C". */
export const either = (items: string[]) => joined(items, locale(), { either: true })

/** The language shown; re-renders the component when it changes. */
export const useLanguage = shown.use

/** Translates `text` and fills `{name}` placeholders from `vars`; a `context` picks its translation there. */
export function t(text: string, vars?: Vars, context?: string): string {
  return say(TABLES[language()], text, vars, context)
}

/** Reverse lookup: the English source of a text that `t` translated; returns `text` itself if it isn't a translation. */
export function english(text: string): string {
  if (language() === 'en') return text
  const key = Object.entries(TABLES[language()]).find(([, shown]) => shown === text)?.[0]
  return key ? englishOf(key) : text
}

/** Translates `one` when `n` is 1, otherwise `other`, with `{n}` filled in. */
export function tn(n: number, one: string, other: string, vars?: Vars, context?: string): string {
  return t(n === 1 ? one : other, { n, ...vars }, context)
}

/** Like `t`, but `{name}` placeholders are filled with React elements, such as a <kbd>. */
export function tx(text: string, parts: Record<string, ReactNode>, context?: string): ReactNode[] {
  return translated(TABLES[language()], text, context).split(/(\{\w+\})/).map((piece, i) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1]
    const part = name && name in parts ? parts[name] : piece
    // React needs a key for each element in a list; the position in the sentence serves.
    return isValidElement(part) ? cloneElement(part, { key: i }) : part
  })
}
