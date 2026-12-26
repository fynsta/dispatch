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

const systemLanguage = (): Language =>
  supported(typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language])

const storedLanguage = (): Language | undefined => {
  const kept = stored(STORED)
  return isLanguage(kept) ? kept : undefined
}

const shown = watched<Language>(storedLanguage() ?? systemLanguage())
let chosen: Language | 'system' = storedLanguage() ?? 'system'
if (typeof document !== 'undefined') document.documentElement.lang = shown.get()

export function setLanguage(language: Language | 'system' | undefined) {
  chosen = language && language !== 'system' ? language : 'system'
  const next = chosen === 'system' ? systemLanguage() : chosen
  store(STORED, chosen === 'system' ? undefined : chosen)
  document.documentElement.lang = next
  shown.set(next)
}

export const language = shown.get

export function readingLanguage(): string {
  if (chosen !== 'system') return chosen
  const tag = (typeof navigator === 'undefined' ? undefined : (navigator.languages?.[0] ?? navigator.language)) || language()
  return /^zh\b/i.test(tag) ? tag : tag.split('-')[0].toLowerCase()
}

const nameOf = (type: 'language' | 'region', code: string) => nameIn(language(), type, code) ?? code

export const languageName = (tag: string) => nameOf('language', tag)

export const countryName = (code: string) => nameOf('region', code)

export const locale = (): string | undefined => pickedLocale(chosen)

export const number = (n: number, decimals?: number) => n.toLocaleString(locale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals })

export function roughly(count: number) {
  if (count < 1000) return number(count)
  const step = 10 ** (String(count).length - 2)
  const floored = Math.floor(count / step) * step
  return `${number(floored)}${floored < count ? '+' : ''}`
}

export const listed = (items: string[]) => joined(items, locale())

export const either = (items: string[]) => joined(items, locale(), { either: true })

export const useLanguage = shown.use

export function t(text: string, vars?: Vars, context?: string): string {
  return say(TABLES[language()], text, vars, context)
}

export function english(text: string): string {
  if (language() === 'en') return text
  const key = Object.entries(TABLES[language()]).find(([, shown]) => shown === text)?.[0]
  return key ? englishOf(key) : text
}

export function tn(n: number, one: string, other: string, vars?: Vars): string {
  return t(n === 1 ? one : other, { n, ...vars })
}

export function tx(text: string, parts: Record<string, ReactNode>): ReactNode[] {
  return translated(TABLES[language()], text).split(/(\{\w+\})/).map((piece, i) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1]
    const part = name && name in parts ? parts[name] : piece
    return isValidElement(part) ? cloneElement(part, { key: i }) : part
  })
}
