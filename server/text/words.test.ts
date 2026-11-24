import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { GERMAN, language, locale, setLanguage, t, tn } from './words.ts'
import { systemLanguage } from './i18n.ts'
import { TABLES } from '../../ui/src/locales/de.ts'

afterEach(() => setLanguage('en'))

describe('words', () => {
  it('speaks the language picked', () => {
    expect(setLanguage('de', ['en-US'])).toBe('de')
    expect(setLanguage('en', ['de-DE'])).toBe('en')
    expect(setLanguage('system', ['fr-FR', 'de-CH', 'en-GB'])).toBe('de')
    expect(setLanguage(undefined, ['en-US', 'de-DE'])).toBe('en')
    expect(setLanguage('system', ['fr-FR'])).toBe('en')
    expect(language()).toBe('en')
    expect(systemLanguage()).toBe('en')
  })

  it('writes dates as the window does: in the language picked, else as the system does', () => {
    setLanguage('en', ['de-DE'])
    expect(locale()).toBe('en')
    setLanguage('system', ['de-CH'])
    expect(locale()).toBeUndefined()
  })

  it('gives the German and fills its placeholders', () => {
    expect(t('{n} new messages', { n: 4 })).toBe('4 new messages')
    setLanguage('de')
    expect(t('{n} new messages', { n: 4 })).toBe('4 neue E-Mails')
    expect(t('Quit {name}', { name: 'Dispatch' })).toBe('Dispatch beenden')
    expect(t('Not in the table')).toBe('Not in the table')
    expect(tn(1, '{n} new message', '{n} new messages')).toBe('1 new message')
    expect(tn(2, '{n} new message', '{n} new messages')).toBe('2 neue E-Mails')
  })

  it('translates a text another way in a context', () => {
    GERMAN['menu|Reply'] = 'Beantworten'
    try {
      setLanguage('de')
      expect(t('Reply')).toBe('Antworten')
      expect(t('Reply', undefined, 'menu')).toBe('Beantworten')
      expect(t('Reply', undefined, 'nowhere')).toBe('Reply')
    } finally {
      delete GERMAN['menu|Reply']
    }
  })

  // What main.ts, desktop/ and the server say themselves, marked t('…'), tn(n, '…', '…') or phrase('…'), bookpage.ts's
  // through a `t` of its own; keys.ts's shortcuts, foldercolors.ts's colours, mail/providers.ts's contacts, voice/providers.ts's labels
  // and feeds/spanning.ts's folders are named by the window alone.
  const SOURCES = [
    ['main.ts', readFileSync(new URL('../../main.ts', import.meta.url), 'utf8')],
    ...readdirSync(new URL('../../desktop', import.meta.url))
      .filter((file) => !file.endsWith('.test.ts'))
      .map((file) => [`desktop/${file}`, readFileSync(new URL(`../../desktop/${file}`, import.meta.url), 'utf8')]),
    // With / between folders on Windows too, where readdirSync gives \.
    ...readdirSync(new URL('..', import.meta.url), { recursive: true })
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => file.endsWith('.ts') && !/\.test\.ts$|\.d\.ts$|(^|\/)(words|rolldown\.config)\.ts$|^keys\.ts$|^mail\/foldercolors\.ts$|^(mail|voice)\/providers\.ts$|^feeds\/spanning\.ts$|\/data\//.test(file))
      .map((file) => [file, readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')]),
  ]
  const QUOTED = String.raw`'((?:[^'\\]|\\.)+)'`
  // A context closing the call, as in t('Save', undefined, 'file'), as ui/src/i18n.test.ts reads it.
  const CONTEXT = String.raw`(?:\s*,\s*(?:undefined|\w+|\{[^{}]*\})\s*,\s*'(\w+)'\s*\))?`
  const keyOf = (text: string, context?: string) => (context ? `${context}|${text}` : text)
  const said = new Set(
    SOURCES.flatMap(([, source]) => [
      ...[...source.matchAll(new RegExp(String.raw`\b(?:t\(|phrase\(|words\(\w+\)\(|standard\('\w+',)\s*${QUOTED}${CONTEXT}`, 'g'))].map((m) => keyOf(m[1], m[2])),
      ...[...source.matchAll(new RegExp(String.raw`\btn\([^,]+,\s*${QUOTED},\s*${QUOTED}${CONTEXT}`, 'g'))].flatMap((m) => [keyOf(m[1], m[3]), keyOf(m[2], m[3])]),
    ]),
  )

  it('has German for every text main.ts and the server say', () => {
    for (const text of said) expect(GERMAN, text).toHaveProperty([text])
    for (const [english, german] of Object.entries(GERMAN)) {
      expect(said, english).toContain(english)
      const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
      expect(holes(german), english).toEqual(holes(english))
    }
  })

  it('says what the window says for the same text', () => {
    const differing = Object.entries(TABLES).flatMap(([file, table]) =>
      Object.entries(table).filter(([english, german]) => english in GERMAN && GERMAN[english] !== german).map(([english, german]) => `${english}: ${GERMAN[english]} ≠ ${german} (${file})`),
    )
    expect(differing).toEqual([])
  })

  // Windows and Linux have no Dock: the Window menu there, which macOS's German names for it, says its own.
  it('names the Dock only in the Mac’s menu', () => {
    const offMac = new Map(SOURCES).get('desktop/menu.ts').match(/\n\s*: \[standard\('minimize', '([^']+)'\)/)?.[1]
    expect(offMac).toBeDefined()
    setLanguage('de')
    expect(t(offMac)).not.toMatch(/Dock/)
  })

  // A notice shows in the window, and an alert as a notification, as the server words it: never in English alone.
  it('words every notice through t', () => {
    const bare = SOURCES.flatMap(([file, source]) =>
      [...source.matchAll(/(?:type: 'notice', text: |\b(?:tell|notice)\(\s*)(['"`])/g)].map((m) => `${file}: ${source.slice(m.index, m.index + 80)}`),
    )
    expect(bare).toEqual([])
  })

  // An Error's message, and the error a route answers with, reach the window: the UI shows them as they come, so they are
  // said through t too. What is written as it stands is a sentence or a phrase with a space in it; a single word is a code
  // (`{ error: 'taken' }`). The few left in English are listed here, with why.
  const INTERNAL = new Set([
    // Startup errors of the Docker image's server, for whoever runs it, in its log.
    'sealing.ts: No key to seal passwords with',
    'sealing.ts: The key is ${bytes.length} bytes',
    // A server started without what runs it, or called for what it hasn't, mistakes in Dispatch's own code.
    'platform.ts: The server was started without its platform',
    'remote.ts: Nothing called ${message.call} here.',
    'mail/cacheDb.ts: The copy of mail is closed',
    // The server's process gone, which the app quits for, saying so in its log.
    'desktop/server.ts: The server stopped',
    // What ImapFlow says for a connection gone, which reach.ts knows it by.
    'mail/changes.ts: Connection not available',
    // Caught where it is thrown.
    'trust/smime.ts: not signed data',
    // A sync of an account taken away ends with it, caught in the syncer, and never shown.
    'mail/syncConnection.ts: The sync was stopped.',
    // The page people book through asks for its times; bookpage.ts speaks to them, in their browser's language.
    'calendar/bookingapp.ts: This link is closed.',
  ])
  it('words every error the server gives through t', () => {
    const bare = SOURCES.flatMap(([file, source]) =>
      [...source.matchAll(/(?:\bnew Error\(|\b(?:error|problem|warning): |\bproblem\()\s*(['"`])((?:(?!\1)[^\\]|\\.)*)\1/g)]
        .filter((m) => /\s|^\$\{/.test(m[2]) && ![...INTERNAL].some((known) => `${file}: ${m[2]}`.startsWith(known)))
        .map((m) => `${file}: ${m[2].slice(0, 80)}`),
    )
    expect(bare).toEqual([])
  })
})
