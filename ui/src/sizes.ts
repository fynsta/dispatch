import { locale, t } from './i18n'

export const MB = 1_000_000

export function size(bytes: number) {
  const n = (value: number, digits: number) => value.toLocaleString(locale(), { maximumFractionDigits: digits })
  if (bytes < MB) return t('{n} KB', { n: n(Math.max(1, Math.round(bytes / 1000)), 0) })
  return t('{n} MB', { n: n(bytes / MB, bytes < 10 * MB ? 1 : 0) })
}
