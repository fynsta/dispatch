import { spawn } from 'node:child_process'
import type { SpawnOptionsWithStdioTuple, StdioPipe } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { listAccounts } from './accounts/accounts.ts'
import { settings } from './settings.ts'
import * as cache from './mail/cache.ts'
import * as log from './log.ts'
import { dataDir, helperPath } from './platform.ts'
import { during } from './stalls.ts'
import { linkOf } from './shortcuts.ts'
import { keptSince } from './mail/sync.ts'
import { t } from './words.ts'

/*
 * Mail in Spotlight, on a Mac, once Settings → General turns it on: the mail Dispatch keeps on this Mac, as long as
 * Settings → Advanced keeps it, goes into Core Spotlight through native/spotlight.swift, built into the app as
 * dispatch-spotlight, by its subject, whom it is from and to, its date and its plain text. Drafts, Spam and Trash stay
 * out. Each item is the dispatch: link that opens its conversation, which Spotlight hands the app when a result is
 * opened (main.ts). Spotlight is brought in step with the copy after syncs change it: what came is added, what went is
 * removed; turned off, everything goes.
 *
 * What is in Spotlight is kept in spotlight.json in the data folder, by link, with what it was indexed as, so only what
 * changed is sent again. DISPATCH_SPOTLIGHT_HELPER runs another helper in its place, as tests and demos do
 * (test/fake-spotlight.ts), or with 'none' none.
 */

type Account = import('./accounts/accounts.ts').Account
type Item = { id: string; domain: string; subject: string; from: { name: string; address: string }; to: string[]; date: string; text: string }

const TIMEOUT = 60_000
// The most Spotlight is given, the newest; and how many go to the helper at once.
const MOST = 20_000
const BATCH = 500
const SKIPPED = ['drafts', 'spam', 'trash']

const helper = () => process.env.DISPATCH_SPOTLIGHT_HELPER || helperPath('dispatch-spotlight')

/** Whether mail can go into Spotlight here: on a Mac, with the helper there. */
export const available = () => (process.env.DISPATCH_SPOTLIGHT_HELPER ? process.env.DISPATCH_SPOTLIGHT_HELPER !== 'none' : process.platform === 'darwin' && existsSync(helper()))

/** Whether it does: on in Settings, and available. */
export const on = () => settings().spotlight === true && available()

/** Starts the helper for `command`. A stand-in written in JavaScript runs through Node, as reminders.ts runs its own. */
function launch(command: string, options: SpawnOptionsWithStdioTuple<StdioPipe, StdioPipe, StdioPipe>) {
  const path = helper()
  if (!path.endsWith('.ts')) return spawn(path, [command], options)
  return spawn(process.execPath, [path, command], { ...options, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
}

/** Runs the helper for `command` with `given` on its stdin; its answer, or its refusal thrown. */
export function run(command: string, given?: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof launch>
    try {
      child = launch(command, { stdio: ['pipe', 'pipe', 'pipe'], timeout: TIMEOUT })
    } catch (error) {
      return reject(new Error(t('Could not reach Spotlight: {error}', { error: (error as Error).message })))
    }
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.on('error', (error) => reject(new Error(t('Could not reach Spotlight: {error}', { error: error.message }))))
    child.on('close', (status) => {
      let answer
      try {
        answer = JSON.parse(out)
      } catch {
        return reject(new Error(status === null ? t('Spotlight took too long to answer.') : t('Spotlight gave no answer.')))
      }
      if (status === 0) resolve(answer)
      else reject(new Error(answer.error ?? t('Spotlight refused.')))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(given === undefined ? '' : JSON.stringify(given))
  })
}

const stateFile = () => join(dataDir(), 'spotlight.json')

/** What is in Spotlight: link → what it was indexed as. */
function indexed() {
  try {
    return new Map(Object.entries(JSON.parse(readFileSync(stateFile(), 'utf8'))))
  } catch {
    return new Map()
  }
}

const save = (state: Map<string, unknown>) => (state.size ? writeFileSync(stateFile(), JSON.stringify(Object.fromEntries(state))) : rmSync(stateFile(), { force: true }))

/** The items Spotlight is to have, by link: the mail kept of `accounts` since `since`, as the helper takes it. */
export function itemsOf(accounts: Account[], since = keptSince()) {
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const skip = accounts.flatMap((a) => (cache.folderList(a.id) ?? []).filter((f) => SKIPPED.includes(f.role ?? '')).map((f) => ({ account: a.id, path: f.path })))
  const items: Map<string, Item> = new Map()
  for (const m of cache.forSpotlight(since, skip, MOST)) {
    const account = byId.get(m.accountId)
    if (!account || !m.messageId) continue
    const id = linkOf(m.messageId, account.email)
    const from = { name: m.from?.name ?? '', address: m.from?.address ?? '' }
    items.set(id, { id, domain: account.id, subject: m.subject, from, to: (m.to ?? []).map((p: { address: string }) => p.address).filter(Boolean), date: new Date(m.date).toISOString(), text: m.text ?? '' })
  }
  return items
}

/** What an item was indexed as: it goes again when this changes, as when its text was fetched after it came. */
const signature = (item: Item) => `${item.date} ${item.subject.length} ${item.text.length}`

const chunks = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH))

/** Brings Spotlight in step with the copy, or empties it when off; resolves to what was added and removed. */
async function step() {
  const state = indexed()
  if (!on()) {
    if (!state.size) return { added: 0, removed: 0 }
    if (available()) await run('clear')
    save(new Map())
    return { added: 0, removed: state.size }
  }
  const wanted = itemsOf(listAccounts())
  const gone = [...state.keys()].filter((id) => !wanted.has(id))
  const changed = [...wanted.values()].filter((item) => state.get(item.id) !== signature(item))
  // Saved after each batch, so a run cut short leaves what was done known.
  for (const ids of chunks(gone)) {
    await run('remove', { ids })
    ids.forEach((id) => state.delete(id))
    save(state)
  }
  for (const items of chunks(changed)) {
    await run('index', { items })
    items.forEach((item) => state.set(item.id, signature(item)))
    save(state)
  }
  if (gone.length || changed.length) log.info('spotlight: brought in step', { added: changed.length, removed: gone.length })
  return { added: changed.length, removed: gone.length }
}

// One run at a time; asked again while one runs, it runs once more after.
let running: Promise<{ added: number; removed: number } | null> | null = null
let again = false

/** Brings Spotlight in step with the copy, after the run under way; resolves once done, and never fails. */
export function update() {
  if (running) {
    again = true
    return running
  }
  running = during('spotlight', async () => {
    let result
    do {
      again = false
      result = await step().catch((error) => (log.warn('spotlight: could not update', { error }), null))
    } while (again)
    running = null
    return result
  })
  return running
}

let timer: NodeJS.Timeout | undefined

/** After a sync changed the copy: in step once the syncs that follow it have settled. */
export function soon(wait = 20_000) {
  if (!on() && !indexed().size) return
  clearTimeout(timer)
  timer = setTimeout(update, wait)
  timer.unref?.()
}

/** Removes everything Dispatch put in Spotlight, as when the copy of mail is removed. */
export async function clear() {
  clearTimeout(timer)
  if (indexed().size && available()) await run('clear').catch((error) => log.warn('spotlight: could not clear', { error }))
  save(new Map())
}
