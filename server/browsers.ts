import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readData, writeData } from './files.ts'
import { DAY_MS, HOUR_MS } from './text/dates.ts'
import type { SignedInBrowser } from './api/session.ts'

const FILE = 'browsers.json'
export const SIGNED_IN_UNUSED_FOR = 30 * DAY_MS
const USE_NOTED_EVERY = HOUR_MS

type Kept = Omit<SignedInBrowser, 'here'> & { hash: string }

const hashOf = (key: string) => createHash('sha256').update(key).digest('base64url')

const kept = (now: number) => (readData(FILE, []) as Kept[]).filter((browser) => Date.parse(browser.used) > now - SIGNED_IN_UNUSED_FOR)

// Edge and Opera name Chrome too, Chrome names Safari, and an iPhone names Mac OS X, so the more telling name is looked for first.
const BROWSERS: [RegExp, string][] = [[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']]
const SYSTEMS: [RegExp, string][] = [[/Windows/, 'Windows'], [/Android/, 'Android'], [/iPhone|iPad/, 'iOS'], [/Mac OS X/, 'macOS'], [/Linux/, 'Linux']]

const named = (names: [RegExp, string][], agent: string) => names.find(([pattern]) => pattern.test(agent))?.[1] ?? null

export const browserOf = (agent: string | undefined) => ({ browser: named(BROWSERS, agent ?? ''), system: named(SYSTEMS, agent ?? '') })

export function signIn(agent: string | undefined, now = Date.now()) {
  const key = randomBytes(32).toString('base64url')
  const at = new Date(now).toISOString()
  writeData(FILE, [...kept(now), { id: randomUUID(), hash: hashOf(key), ...browserOf(agent), since: at, used: at }])
  return key
}

export function signedIn(key: string | undefined, now = Date.now()) {
  const browsers = kept(now)
  const browser = key ? browsers.find((b) => b.hash === hashOf(key)) : undefined
  if (!browser) return null
  const renewed = Date.parse(browser.used) <= now - USE_NOTED_EVERY
  if (renewed) writeData(FILE, browsers.map((b) => (b === browser ? { ...b, used: new Date(now).toISOString() } : b)))
  return { id: browser.id, renewed }
}

export const signedInBrowsers = (now = Date.now()): Omit<SignedInBrowser, 'here'>[] => kept(now).map(({ hash, ...browser }) => browser)

export const signOut = (id: string, now = Date.now()) => writeData(FILE, kept(now).filter((browser) => browser.id !== id))
