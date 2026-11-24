const TRANSLATED = ['en', 'de'] as const
export type Language = (typeof TRANSLATED)[number]
export type Table = Record<string, string>
export type Vars = Record<string, unknown>

export const isLanguage = (value: unknown): value is Language => TRANSLATED.includes(value as Language)

export function systemLanguage(preferred: readonly (string | undefined)[] = []): Language {
  return preferred.map((tag) => tag?.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en'
}

export const pickedLocale = (picked: unknown): Language | undefined => (isLanguage(picked) ? picked : undefined)

export const translated = (table: Table, text: string, context?: string): string => table[context ? `${context}|${text}` : text] ?? text

const fill = (text: string, vars?: Vars): string =>
  vars ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole)) : text

export const say = (table: Table, text: string, vars?: Vars, context?: string): string => fill(translated(table, text, context), vars)

export const englishOf = (key: string): string => key.slice(key.indexOf('|') + 1)

export const joined = (items: string[], locale: string | undefined, { either = false } = {}): string =>
  new Intl.ListFormat(locale, { type: either ? 'disjunction' : 'conjunction' }).format(items)

export function nameIn(shownIn: string, type: 'language' | 'region', code: string): string | undefined {
  try {
    return new Intl.DisplayNames([shownIn], { type }).of(code)
  } catch {
    return undefined
  }
}

export const phrase = <T extends string>(text: T): T => text
