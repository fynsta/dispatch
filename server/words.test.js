import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { GERMAN, language, setLanguage, systemLanguage, t, tn } from './words.js'

afterEach(() => setLanguage('en'))

describe('words', () => {
  it('speaks the language picked, or the system’s first that Dispatch has, else English', () => {
    expect(setLanguage('de', ['en-US'])).toBe('de')
    expect(setLanguage('en', ['de-DE'])).toBe('en')
    expect(setLanguage('system', ['fr-FR', 'de-CH', 'en-GB'])).toBe('de')
    expect(setLanguage(undefined, ['en-US', 'de-DE'])).toBe('en')
    expect(setLanguage('system', ['fr-FR'])).toBe('en')
    expect(language()).toBe('en')
    expect(systemLanguage()).toBe('en')
  })

  it('gives the German, fills its placeholders, and leaves text without one in English', () => {
    expect(t('{n} new messages', { n: 4 })).toBe('4 new messages')
    setLanguage('de')
    expect(t('{n} new messages', { n: 4 })).toBe('4 neue E-Mails')
    expect(t('Quit {name}', { name: 'Dispatch' })).toBe('Dispatch beenden')
    expect(t('Not in the table')).toBe('Not in the table')
    expect(tn(1, '{n} new message', '{n} new messages')).toBe('1 new message')
    expect(tn(2, '{n} new message', '{n} new messages')).toBe('2 neue E-Mails')
  })

  it('has German for every text main.js says, with the same placeholders, and none it does not', () => {
    const source = readFileSync(new URL('../main.js', import.meta.url), 'utf8')
    const said = new Set([...source.matchAll(/\b(?:t|standard\('\w+',)\s*\(?'((?:[^'\\]|\\.)+)'/g)].map((m) => m[1]))
    for (const text of said) expect(GERMAN, text).toHaveProperty([text])
    for (const [english, german] of Object.entries(GERMAN)) {
      expect(said, english).toContain(english)
      const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
      expect(holes(german), english).toEqual(holes(english))
    }
  })
})
