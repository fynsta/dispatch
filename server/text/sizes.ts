import { phrase, type Vars } from './i18n.ts'

type Saying = { locale: () => string | undefined; t: (text: string, vars?: Vars) => string }

export const KB = 1000
export const MB = KB * KB

export function size(bytes: number, { t, locale }: Saying) {
  const n = (value: number, digits: number) => value.toLocaleString(locale(), { maximumFractionDigits: digits })
  if (bytes < MB) return t(phrase('{n} KB'), { n: n(Math.max(1, Math.round(bytes / KB)), 0) })
  return t(phrase('{n} MB'), { n: n(bytes / MB, bytes < 10 * MB ? 1 : 0) })
}
