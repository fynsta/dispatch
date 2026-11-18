import { cloneElement, isValidElement, useSyncExternalStore, type ReactNode } from 'react'
import { englishOf, fill, translated, systemLanguage as supported, type Language, type Table, type Vars } from '../../server/text/i18n.ts'
import { GERMAN } from './locales/de'
import { store, stored } from './stored'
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
  return kept === 'en' || kept === 'de' ? kept : undefined
}

// Also kept in localStorage, so a window shows the right language from its first frame, before the settings load.
let current: Language = storedLanguage() ?? systemLanguage()
let chosen: Language | 'system' = storedLanguage() ?? 'system'
// Set on the document so screen readers pick the right voice.
if (typeof document !== 'undefined') document.documentElement.lang = current
const listeners = new Set<() => void>()

/** Switches the app to `language`; 'system' or undefined follows the system. */
export function setLanguage(language: Language | 'system' | undefined) {
  chosen = language && language !== 'system' ? language : 'system'
  const next = chosen === 'system' ? systemLanguage() : chosen
  store(STORED, chosen === 'system' ? undefined : chosen)
  if (next === current) return
  current = next
  document.documentElement.lang = next
  for (const listener of listeners) listener()
}

export const language = () => current

/**
 * The language tag the user reads, used for content translated on their behalf: the one picked in Settings → General,
 * else the system's first language, which may be one the app has no translation for. The region is dropped (German,
 * not German (Germany)) except for Chinese, where it decides the script.
 */
export function readingLanguage(): string {
  if (chosen !== 'system') return chosen
  const tag = (typeof navigator === 'undefined' ? undefined : (navigator.languages?.[0] ?? navigator.language)) || current
  return /^zh\b/i.test(tag) ? tag : tag.split('-')[0].toLowerCase()
}

/** The name of a language or region by its code, in the language shown; the code where it has none. */
function nameOf(type: 'language' | 'region', code: string): string {
  try {
    return new Intl.DisplayNames([current], { type }).of(code) ?? code
  } catch {
    return code
  }
}

/** The name of the language `tag`, in the language shown: `de` is “German”, or “Deutsch” in German. */
export const languageName = (tag: string) => nameOf('language', tag)

/** The name of the country `code`, in the language shown: `DE` is “Germany”, or “Deutschland” in German. */
export const countryName = (code: string) => nameOf('region', code)

/** The locale tag for dates and numbers: the picked language, or undefined to use the system's formats. */
export const locale = (): string | undefined => (chosen === 'system' ? undefined : current)

/** Items joined as the language lists them: "A, B and C". */
export const listed = (items: string[]) => new Intl.ListFormat(locale(), { type: 'conjunction' }).format(items)

/** Items of which one is meant: "A, B or C". */
export const either = (items: string[]) => new Intl.ListFormat(locale(), { type: 'disjunction' }).format(items)

const subscribe = (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener))

/** The language shown; re-renders the component when it changes. */
export const useLanguage = () => useSyncExternalStore(subscribe, () => current)

/** Translates `text` and fills `{name}` placeholders from `vars`; a `context` picks its translation there. */
export function t(text: string, vars?: Vars, context?: string): string {
  return fill(translated(TABLES[current], text, context), vars)
}

/** Reverse lookup: the English source of a text that `t` translated; returns `text` itself if it isn't a translation. */
export function english(text: string): string {
  if (current === 'en') return text
  const key = Object.entries(TABLES[current]).find(([, shown]) => shown === text)?.[0]
  return key ? englishOf(key) : text
}

/** Translates `one` when `n` is 1, otherwise `other`, with `{n}` filled in. */
export function tn(n: number, one: string, other: string, vars?: Vars, context?: string): string {
  return t(n === 1 ? one : other, { n, ...vars }, context)
}

/** Like `t`, but `{name}` placeholders are filled with React elements, such as a <kbd>. */
export function tx(text: string, parts: Record<string, ReactNode>, context?: string): ReactNode[] {
  return translated(TABLES[current], text, context).split(/(\{\w+\})/).map((piece, i) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1]
    const part = name && name in parts ? parts[name] : piece
    // React needs a key for each element in a list; the position in the sentence serves.
    return isValidElement(part) ? cloneElement(part, { key: i }) : part
  })
}
