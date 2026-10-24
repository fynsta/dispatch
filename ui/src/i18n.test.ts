/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage, t, tn, tx } from './i18n'
import { GERMAN, TABLES } from './locales/de'

afterEach(() => setLanguage('en'))

describe('t', () => {
  it('shows English as written, and German from its table', () => {
    expect(t('Inbox')).toBe('Inbox')
    setLanguage('de')
    expect(t('Inbox')).toBe('Posteingang')
    expect(t('Nothing like this was ever written')).toBe('Nothing like this was ever written')
  })

  it('fills in the names, and counts', () => {
    expect(t('{a} and {b}', { a: 1, b: 'two' })).toBe('1 and two')
    expect(tn(1, '{n} message', '{n} messages')).toBe('1 message')
    expect(tn(3, '{n} message', '{n} messages')).toBe('3 messages')
    expect(tx('Press {key} now', { key: 'K' })).toEqual(['Press ', 'K', ' now'])
  })
})

// Every text the app marks for translating, from its source: t('…'), tn(n, '…', '…'), tx('…'), named('…'), phrase('…'). Read from
// the disk rather than through import.meta.glob, whose list Vitest's cache keeps after a file is added.
const SRC = join(process.cwd(), 'ui/src/')
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === 'locales' ? [] : files(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  )
const SOURCES = Object.fromEntries(files(SRC).map((file) => [file.slice(SRC.length), readFileSync(file, 'utf8')]))
const LITERAL = String.raw`'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|\x60((?:[^\x60\\$]|\\.)*)\x60`
const unescape = (s: string) => s.replace(/\\(.)/g, '$1')
const marked = new Map<string, string>() // text → the file that has it
for (const [file, source] of Object.entries(SOURCES)) {
  for (const m of source.matchAll(new RegExp(String.raw`\b(?:t|tx|named|phrase)\(\s*(?:${LITERAL})`, 'g')))
    marked.set(unescape(m[1] ?? m[2] ?? m[3]), file)
  for (const m of source.matchAll(new RegExp(String.raw`\btn\([^,]+,\s*(?:${LITERAL})\s*,\s*(?:${LITERAL})`, 'g'))) {
    marked.set(unescape(m[1] ?? m[2] ?? m[3]), file)
    marked.set(unescape(m[4] ?? m[5] ?? m[6]), file)
  }
}
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('the German table', () => {
  it('has every text the app marks', () => {
    expect([...marked.keys()].filter((text) => !(text in GERMAN)).map((text) => `${text}  (${marked.get(text)})`)).toEqual([])
  })

  it('has nothing the app no longer shows', () => {
    expect(Object.keys(GERMAN).filter((text) => !marked.has(text))).toEqual([])
  })

  it('gives a text the same German in every table that has it', () => {
    const differ = Object.keys(GERMAN).flatMap((text) => {
      const each = Object.entries(TABLES).filter(([, table]) => text in table)
      return new Set(each.map(([, table]) => table[text])).size > 1 ? [`${text}: ${each.map(([file, table]) => `${file} ${table[text]}`).join(', ')}`] : []
    })
    expect(differ).toEqual([])
  })

  it('fills in the same names as the English', () => {
    expect(Object.entries(GERMAN).filter(([en, de]) => names(en).join() !== names(de).join())).toEqual([])
  })

  it('shows no toast in English alone', () => {
    const bare = Object.entries(SOURCES).flatMap(([file, source]) => [...source.matchAll(/\bnotify\(\s*(?:'([^']*)'|"([^"]*)")\s*[,)]/g)].map((m) => `${file}: ${m[1] ?? m[2]}`))
    expect(bare).toEqual([])
  })

  it('marks no text built from pieces, which no table could have', () => {
    const built = Object.entries(SOURCES).flatMap(([file, source]) => [...source.matchAll(/\b(?:t|tn|tx|named|phrase)\(\s*`[^`]*\$\{/g)].map(() => file))
    expect(built).toEqual([])
  })
})

