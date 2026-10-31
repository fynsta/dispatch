import { cloneElement, isValidElement, useSyncExternalStore, type ReactNode } from 'react'
import { GERMAN } from './locales/de'

/**
 * The app's words in the language Settings → General picks, or the system's. Text is written in English where it is
 * shown, `t('Inbox')`, and that English is the key a language's table looks it up by: `locales/de/*.ts`, one per file.
 * Text left out of a table shows in English. `{name}` in a text is filled from `vars`; constants that are translated
 * where they show are marked with `phrase`, so the tables' test finds them.
 */
export type Language = 'en' | 'de'
export const LANGUAGES: [Language, string][] = [
  ['en', 'English'],
  ['de', 'Deutsch'],
]
const TABLES: Record<Language, Record<string, string>> = { en: {}, de: GERMAN }
const STORED = 'dispatch.language'

/** The system's language, where Dispatch has it; English otherwise. */
export function systemLanguage(): Language {
  const asked = typeof navigator === 'undefined' ? [] : (navigator.languages?.length ? navigator.languages : [navigator.language])
  for (const tag of asked) {
    const base = tag?.toLowerCase().split('-')[0]
    if (base === 'en' || base === 'de') return base
  }
  return 'en'
}

const stored = (): Language | undefined => {
  try {
    const kept = localStorage.getItem(STORED)
    return kept === 'en' || kept === 'de' ? kept : undefined
  } catch {
    return undefined
  }
}

// Kept in the browser too, so a window shows in its language from its first frame, before the settings have come.
let current: Language = stored() ?? systemLanguage()
let chosen: Language | 'system' = stored() ?? 'system'
// The page says so too, for the voice a screen reader reads it with.
if (typeof document !== 'undefined') document.documentElement.lang = current
const listeners = new Set<() => void>()

/** Shows the app in `language`, or the system's for 'system' or nothing, as Settings says. */
export function setLanguage(language: Language | 'system' | undefined) {
  chosen = language && language !== 'system' ? language : 'system'
  const next = chosen === 'system' ? systemLanguage() : chosen
  try {
    if (chosen === 'system') localStorage.removeItem(STORED)
    else localStorage.setItem(STORED, chosen)
  } catch {
    // Without storage, the next window waits for the settings.
  }
  if (next === current) return
  current = next
  document.documentElement.lang = next
  for (const listener of listeners) listener()
}

export const language = () => current

/**
 * The language the user reads, by its tag, for what is translated for them: the one Settings → General picks, or else
 * the system's first, which may be one the app isn't shown in. Its region is left out (German, not German (Germany)),
 * but for Chinese, whose writing it decides.
 */
export function readingLanguage(): string {
  if (chosen !== 'system') return chosen
  const tag = (typeof navigator === 'undefined' ? undefined : (navigator.languages?.[0] ?? navigator.language)) || current
  return /^zh\b/i.test(tag) ? tag : tag.split('-')[0].toLowerCase()
}

/** A language's name, from its tag, in the language shown: `de` is “German”, or “Deutsch” in German. */
export function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames([current], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

/** The tag dates and numbers are written for: the language picked, or the system's own way where it follows the system. */
export const locale = (): string | undefined => (chosen === 'system' ? undefined : current)

const subscribe = (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener))

/** The language shown, which re-renders the component, and everything it renders, as it changes. */
export const useLanguage = () => useSyncExternalStore(subscribe, () => current)

const fill = (text: string, vars?: Record<string, string | number>) =>
  vars ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole)) : text

/** `text` in the language shown, with `{name}` filled from `vars`. */
export function t(text: string, vars?: Record<string, string | number>): string {
  return fill(TABLES[current][text] ?? text, vars)
}

/** The English of a text `t` gave in the language shown, to keep what doesn't change with it; the text itself if it isn't one. */
export function english(text: string): string {
  if (current === 'en') return text
  return Object.entries(TABLES[current]).find(([, shown]) => shown === text)?.[0] ?? text
}

/** `one` or `other` as `n` asks, in the language shown, with `{n}` filled in. */
export function tn(n: number, one: string, other: string, vars?: Record<string, string | number>): string {
  return t(n === 1 ? one : other, { n, ...vars })
}

/** `text` in the language shown, with `{name}` filled by elements, such as a key's <kbd>, where a sentence holds them. */
export function tx(text: string, parts: Record<string, ReactNode>): ReactNode[] {
  return (TABLES[current][text] ?? text).split(/(\{\w+\})/).map((piece, i) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1]
    const part = name && name in parts ? parts[name] : piece
    // React asks each element of a list for a key; the place in the sentence is one.
    return isValidElement(part) ? cloneElement(part, { key: i }) : part
  })
}

/** Marks a constant's English as text to translate where it shows, with `t`; it stays as it is. */
export const phrase = <T extends string>(text: T): T => text
