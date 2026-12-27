import { describe, expect, it } from 'vitest'
import { say } from './i18n.ts'
import { size } from './sizes.ts'

const inLocale = (locale: string) => ({ locale: () => locale, t: (text: string, vars?: Record<string, unknown>) => say({}, text, vars) })

describe('size', () => {
  it('counts in thousands, with the locale’s decimal mark', () => {
    expect(size(400, inLocale('en'))).toBe('1 KB')
    expect(size(5_100_000, inLocale('en'))).toBe('5.1 MB')
    expect(size(5_100_000, inLocale('de'))).toBe('5,1 MB')
    expect(size(25_000_000, inLocale('de'))).toBe('25 MB')
    expect(size(1_240_000_000, inLocale('de'))).toBe('1,2 GB')
  })
})
