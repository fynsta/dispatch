import { cloneElement, isValidElement, useSyncExternalStore, type ReactNode } from 'react'
import { GERMAN } from './locales/de'
import { store, stored } from './stored'

/**
 * Translation of the app's text into the language picked in Settings → General, or the system's. Text is written in
 * English at the call site, `t('Inbox')`, and that English is the lookup key in the language's table
 * (`locales/de/*.ts`). Text missing from a table shows in English. `{name}` placeholders are filled from `vars`.
 * Constants translated later at the point of display are marked with `phrase`, so the tables' test finds them.
 */
export type Language = 'en' | 'de'
export const LANGUAGES: [Language, string][] = [
  ['en', 'English'],
  ['de', 'Deutsch'],
]
const TABLES: Record<Language, Record<string, string>> = { en: {}, de: GERMAN }
const STORED = 'language'

/** The system's language if Dispatch supports it; English otherwise. */
export function systemLanguage(): Language {
  const tags = typeof navigator === 'undefined' ? [] : (navigator.languages?.length ? navigator.languages : [navigator.language])
  for (const tag of tags) {
    const base = tag?.toLowerCase().split('-')[0]
    if (base === 'en' || base === 'de') return base
  }
  return 'en'
}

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

/** The name of the language `tag`, in the language shown: `de` is “German”, or “Deutsch” in German. */
export function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames([current], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

/** The locale tag for dates and numbers: the picked language, or undefined to use the system's formats. */
export const locale = (): string | undefined => (chosen === 'system' ? undefined : current)

/** Items joined as the language lists them: "A, B and C". */
export const listed = (items: string[]) => new Intl.ListFormat(locale(), { type: 'conjunction' }).format(items)

const subscribe = (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener))

/** The language shown; re-renders the component when it changes. */
export const useLanguage = () => useSyncExternalStore(subscribe, () => current)

const fill = (text: string, vars?: Record<string, string | number>) =>
  vars ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole)) : text

const translated = (text: string, context?: string) => TABLES[current][context ? `${context}|${text}` : text] ?? text

/**
 * Translates `text` and fills `{name}` placeholders from `vars`. A `context`, such as 'file', sets apart a text that
 * reads differently there, keyed `file|Save` in the table, while English shows `Save` as it is.
 */
export function t(text: string, vars?: Record<string, string | number>, context?: string): string {
  return fill(translated(text, context), vars)
}

/** Reverse lookup: the English source of a text that `t` translated; returns `text` itself if it isn't a translation. */
export function english(text: string): string {
  if (current === 'en') return text
  const key = Object.entries(TABLES[current]).find(([, shown]) => shown === text)?.[0]
  return key ? key.slice(key.indexOf('|') + 1) : text
}

/** Translates `one` when `n` is 1, otherwise `other`, with `{n}` filled in. */
export function tn(n: number, one: string, other: string, vars?: Record<string, string | number>, context?: string): string {
  return t(n === 1 ? one : other, { n, ...vars }, context)
}

/** Like `t`, but `{name}` placeholders are filled with React elements, such as a <kbd>. */
export function tx(text: string, parts: Record<string, ReactNode>, context?: string): ReactNode[] {
  return translated(text, context).split(/(\{\w+\})/).map((piece, i) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1]
    const part = name && name in parts ? parts[name] : piece
    // React needs a key for each element in a list; the position in the sentence serves.
    return isValidElement(part) ? cloneElement(part, { key: i }) : part
  })
}

/** Marks a constant as English text to be translated with `t` where it is shown; returns it unchanged. */
export const phrase = <T extends string>(text: T): T => text
