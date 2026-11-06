/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { english, setLanguage, t, tn, tx } from './i18n'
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

  it('translates the same text another way in a context, keyed context|text', () => {
    GERMAN['file|Save'] = 'Herunterladen'
    try {
      expect(t('Save', undefined, 'file')).toBe('Save')
      setLanguage('de')
      expect(t('Save')).toBe('Speichern')
      expect(t('Save', undefined, 'file')).toBe('Herunterladen')
      expect(t('Save', undefined, 'nowhere')).toBe('Save')
      expect(english('Herunterladen')).toBe('Save')
    } finally {
      delete GERMAN['file|Save']
    }
  })
})

describe('the document’s language', () => {
  it('is the one shown from the first frame, not only once it changes', async () => {
    localStorage.setItem('dispatch.language', '"de"')
    document.documentElement.lang = 'en'
    vi.resetModules()
    await import('./i18n')
    expect(document.documentElement.lang).toBe('de')
    localStorage.removeItem('dispatch.language')
  })
})

// Every text the app marks for translating, from its source: t('…'), tn(n, '…', '…'), tx('…'), named('…'), phrase('…'). Read from
// the disk rather than through import.meta.glob, whose list Vitest's cache keeps after a file is added.
const SRC = join(process.cwd(), 'ui/src/')
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === 'locales' ? [] : files(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  )
// Named with / between folders on Windows too, as the lists below name them.
const OWN = Object.fromEntries(files(SRC).map((file) => [file.slice(SRC.length).replaceAll('\\', '/'), readFileSync(file, 'utf8')]))
// And the server's modules the app imports, whose words it says too, as foldernames.ts's refusals; not its types alone,
// as events.d.ts's.
const SHARED = [...new Set(Object.entries(OWN).flatMap(([file, source]) => [...source.matchAll(/^import (?!type )[^']*from '((?:\.\.\/)+server\/[^']+\.ts)'/gm)].map((m) => join(SRC, dirname(file), m[1]))))]
const SOURCES = { ...OWN, ...Object.fromEntries(SHARED.map((file) => [relative(SRC, file).replaceAll('\\', '/'), readFileSync(file, 'utf8')])) }
const LITERAL = String.raw`'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|\x60((?:[^\x60\\$]|\\.)*)\x60`
// A context closing the call, as in t('Save', undefined, 'file'). A vars object with braces inside it hides one, and the table's
// entry for it then shows as one the app no longer shows.
const CONTEXT = String.raw`(?:\s*,\s*(?:undefined|\w+|\{[^{}]*\})\s*,\s*'(\w+)'\s*\))?`
const unescape = (s: string) => s.replace(/\\(.)/g, '$1')
const keyOf = (text: string, context?: string) => (context ? `${context}|${unescape(text)}` : unescape(text))
const marked = new Map<string, string>() // text → the file that has it
for (const [file, source] of Object.entries(SOURCES)) {
  for (const m of source.matchAll(new RegExp(String.raw`\b(?:t|tx|named|phrase)\(\s*(?:${LITERAL})${CONTEXT}`, 'g')))
    marked.set(keyOf(m[1] ?? m[2] ?? m[3], m[4]), file)
  for (const m of source.matchAll(new RegExp(String.raw`\btn\([^,]+,\s*(?:${LITERAL})\s*,\s*(?:${LITERAL})${CONTEXT}`, 'g'))) {
    marked.set(keyOf(m[1] ?? m[2] ?? m[3], m[7]), file)
    marked.set(keyOf(m[4] ?? m[5] ?? m[6], m[7]), file)
  }
}
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('the German table', () => {
  it('has every text the app marks', () => {
    expect([...marked.keys()].filter((text) => !(text in GERMAN)).map((text) => `${text}  (${marked.get(text)})`)).toEqual([])
  })

  it('shows no heading, label or button written in English alone', () => {
    // Text between tags that isn't marked, as <h2>AI</h2> once was; names that are the same in every language are let through.
    const NAMES = new Set(['Dispatch', 'Whisper', '© 2026 Fynn Starke'])
    const bare = Object.entries(SOURCES).flatMap(([file, source]) =>
      [...source.matchAll(/<(h[1-4]|label|button|summary|legend|th|figcaption|p|span|li)(?:\s[^>]*)?>([^<>{}]*[A-Za-z]{2,}[^<>{}]*)<\/\1>/g)]
        .map((m) => m[2].trim())
        .filter((text) => !NAMES.has(text) && !/^[a-z0-9@:/._ -]+$/.test(text))
        .map((text) => `${text}  (${file})`),
    )
    expect(bare).toEqual([])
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

  // Off the Mac, "this Mac" is "this computer" and there is no Dock: a text that names them goes through `computer`, or is
  // the Mac's own in a by-system map ({ mac: phrase('…'), windows: …, linux: … }) or `mac ? …`, or shows only on a Mac.
  it('names the Mac and the Dock only through the platform’s words', () => {
    const MAC_ONLY = [
      'settings/Settings.tsx: Spotlight finds the mail kept on this Mac, as long as Advanced keeps it, and opens it here. Drafts, Spam and Trash stay out.',
      'voice/Dictation.tsx: {language} needs a download, once, before this Mac can hear it.', // Apple's speech
      'voice/Dictation.tsx: This Mac', // Apple's speech, as an engine
      'voice/Dictation.tsx: On this Mac', // a language Apple's speech has
    ]
    const throughComputer = (source: string, at: number) => {
      // Out through the calls the text is in, to one of `computer`.
      let depth = 0
      for (let i = at - 1; i >= 0 && at - i < 3000; i--) {
        if (source[i] === ')') depth++
        else if (source[i] === '(') {
          if (depth > 0) depth--
          else if (/\bcomputer\s*$/.test(source.slice(Math.max(0, i - 20), i))) return true
        } else if (depth === 0 && (source[i] === ';' || source[i] === '}')) return false
      }
      return false
    }
    const loose = Object.entries(SOURCES).flatMap(([file, source]) =>
      [...source.matchAll(new RegExp(String.raw`\b(?:(?:t|tx|named|phrase)\(|tn\([^,]+,)\s*(?:${LITERAL})`, 'g'))].flatMap((m) => {
        const text = unescape(m[1] ?? m[2] ?? m[3])
        if (!/\b[Tt]his Mac\b|\banother Mac\b|\bDock\b/.test(text)) return []
        const before = source.slice(Math.max(0, m.index - 40), m.index)
        if (/\bmac:\s*$|\bmac\s*\?\s*$/.test(before) || throughComputer(source, m.index) || MAC_ONLY.includes(`${file}: ${text}`)) return []
        return [`${file}: ${text}`]
      }),
    )
    expect(loose).toEqual([])
  })

  it('marks no text built from pieces, which no table could have', () => {
    const built = Object.entries(SOURCES).flatMap(([file, source]) => [...source.matchAll(/\b(?:t|tn|tx|named|phrase)\(\s*`[^`]*\$\{/g)].map(() => file))
    expect(built).toEqual([])
  })
})

