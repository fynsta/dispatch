/*
 * How text is translated, for the server and main.ts (words.ts) and for the window (ui/src/i18n.ts), each from its own
 * tables. Text is written in English where it is used, and that English is the key into a language's table; text missing
 * from it shows in English. A context sets apart a text that reads differently in one place: `t('Save', undefined,
 * 'file')` is keyed `file|Save`. No imports, so the UI uses it too.
 */

/** The languages Dispatch is written in. */
const TRANSLATED = ['en', 'de'] as const
export type Language = (typeof TRANSLATED)[number]
export type Table = Record<string, string>
export type Vars = Record<string, unknown>

export const isLanguage = (value: unknown): value is Language => TRANSLATED.includes(value as Language)

/** The first of `preferred` (BCP 47 tags, system's first) that Dispatch supports; English if none. */
export function systemLanguage(preferred: readonly (string | undefined)[] = []): Language {
  return preferred.map((tag) => tag?.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en'
}

/** The locale dates, numbers and lists are written in: the language picked in Settings, else (undefined) the system's formats. */
export const pickedLocale = (picked: unknown): Language | undefined => (isLanguage(picked) ? picked : undefined)

/** `text` as `table` has it in `context`, or as written if it lacks it; placeholders left unfilled. */
export const translated = (table: Table, text: string, context?: string): string => table[context ? `${context}|${text}` : text] ?? text

/** `text` with its `{name}` placeholders filled from `vars`. */
const fill = (text: string, vars?: Vars): string =>
  vars ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole)) : text

/** `text` as `table` has it in `context`, its placeholders filled from `vars`: what each side's `t` says. */
export const say = (table: Table, text: string, vars?: Vars, context?: string): string => fill(translated(table, text, context), vars)

/** The English a table's key stands for, without its context. */
export const englishOf = (key: string): string => key.slice(key.indexOf('|') + 1)

/** Items joined as `locale` lists them: "A, B and C", or with `either` "A, B or C". */
export const joined = (items: string[], locale: string | undefined, { either = false } = {}): string =>
  new Intl.ListFormat(locale, { type: either ? 'disjunction' : 'conjunction' }).format(items)

/** The name of the language or region `code` in the language `shownIn`: `de` is “German” in English; undefined for a code it can't name. */
export function nameIn(shownIn: string, type: 'language' | 'region', code: string): string | undefined {
  try {
    return new Intl.DisplayNames([shownIn], { type }).of(code)
  } catch {
    return undefined
  }
}

/** Marks a constant as English text to be translated with `t` where it is shown; returns it unchanged. */
export const phrase = <T extends string>(text: T): T => text
