import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { listAccounts } from './accounts/accounts.ts'
import { settings } from './settings.ts'
import * as cache from './mail/cache.ts'
import * as log from './log.ts'
import { dataDir } from './platform.ts'
import { helper } from './helper.ts'
import { during } from './stalls.ts'
import { linkOf } from './shortcuts.ts'
import { keptSince } from './mail/sync.ts'
import { t } from './words.ts'

/*
 * Mail in Spotlight (macOS, when Settings → General turns it on): the mail kept on this Mac (for as long as Settings →
 * Advanced keeps it) is indexed in Core Spotlight through native/spotlight.swift, built as dispatch-spotlight, by
 * subject, sender, recipients, date and plain text. Drafts, Spam and Trash are skipped. Each item is the dispatch: link
 * that opens its conversation, which Spotlight passes to the app when a result is opened (main.ts). After syncs change
 * the copy, Spotlight is updated: new mail is added, removed mail is deleted; turning it off removes everything.
 *
 * What is indexed is recorded in spotlight.json in the data folder, by link with its indexed signature, so only changes
 * are sent again. DISPATCH_SPOTLIGHT_HELPER substitutes another helper (tests and demos use test/fake-spotlight.ts), or
 * 'none' for no helper.
 */

type Account = import('./accounts/accounts.ts').Account
type Item = { id: string; domain: string; subject: string; from: { name: string; address: string }; to: string[]; date: string; text: string }

const TIMEOUT = 60_000
// Spotlight gets at most the newest MOST items; BATCH is how many go to the helper per call.
const MOST = 20_000
const BATCH = 500
const SKIPPED = ['drafts', 'spam', 'trash']

const spotlight = helper(
  'dispatch-spotlight',
  'DISPATCH_SPOTLIGHT_HELPER',
  () => ({
    unreachable: (error) => t('Could not reach Spotlight: {error}', { error }),
    slow: t('Spotlight took too long to answer.'),
    silent: t('Spotlight gave no answer.'),
    refused: t('Spotlight refused.'),
  }),
  TIMEOUT,
)

/** Whether Spotlight indexing is possible here: on a Mac with the helper present (or a substitute helper configured). */
export const available = spotlight.available

/** Whether indexing is active: enabled in Settings and available. */
export const on = () => settings().spotlight === true && available()

export const run = spotlight.run

const stateFile = () => join(dataDir(), 'spotlight.json')

/** What is indexed: link → its signature when indexed. */
function indexed() {
  try {
    return new Map(Object.entries(JSON.parse(readFileSync(stateFile(), 'utf8'))))
  } catch {
    return new Map()
  }
}

const save = (state: Map<string, unknown>) => (state.size ? writeFileSync(stateFile(), JSON.stringify(Object.fromEntries(state))) : rmSync(stateFile(), { force: true }))

/** The items Spotlight should hold, by link: the mail kept for `accounts` since `since`, in the helper's format. */
export function itemsOf(accounts: Account[], since = keptSince()) {
  const byId = new Map(accounts.map((account) => [account.id, account]))
  const skip = accounts.flatMap((account) => (cache.folderList(account.id) ?? []).filter((folder) => SKIPPED.includes(folder.role ?? '')).map((folder) => ({ account: account.id, path: folder.path })))
  const items: Map<string, Item> = new Map()
  for (const message of cache.forSpotlight(since, skip, MOST)) {
    const account = byId.get(message.accountId)
    if (!account || !message.messageId) continue
    const id = linkOf(message.messageId, account.email)
    const from = { name: message.from?.name ?? '', address: message.from?.address ?? '' }
    items.set(id, { id, domain: account.id, subject: message.subject, from, to: (message.to ?? []).map((recipient: { address: string }) => recipient.address).filter(Boolean), date: new Date(message.date).toISOString(), text: message.text ?? '' })
  }
  return items
}

/** What an item was indexed as; the item is sent again when this changes (e.g. its text was fetched after it arrived). */
const signature = (item: Item) => `${item.date} ${item.subject.length} ${item.text.length}`

const chunks = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH))

/** Syncs Spotlight with the copy, or empties it when off; resolves to the counts added and removed. */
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
  // State is saved after each batch so an interrupted run keeps its progress.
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

// One run at a time; a request during a run triggers one more run afterwards.
let running: Promise<{ added: number; removed: number } | null> | null = null
let again = false

/** Syncs Spotlight with the copy once the current run ends; resolves when done and never rejects. */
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

/** Schedules an update after a sync changed the copy, waiting `wait` ms for following syncs to settle. */
export function soon(wait = 20_000) {
  if (!on() && !indexed().size) return
  clearTimeout(timer)
  timer = setTimeout(update, wait)
  timer.unref?.()
}

/** Removes everything Dispatch indexed in Spotlight, e.g. when the mail copy is removed. */
export async function clear() {
  clearTimeout(timer)
  if (indexed().size && available()) await run('clear').catch((error) => log.warn('spotlight: could not clear', { error }))
  save(new Map())
}
