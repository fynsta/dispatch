import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import * as log from '../log.ts'
import { dataDir } from '../platform.ts'
import * as reach from '../reach.ts'
import * as scheduler from '../scheduler.ts'
import { t } from '../words.ts'

/*
 * Drafts kept on this Mac: what is being written, a moment after each change, in a file of its own per draft
 * (`kept/<id>.json`, { id, draft, open, at, version, error?, quit? }, `version` new with each write of the draft, and `quit`
 * when it was open as Dispatch quit), beside the copy the composer saves to the account's Drafts folder
 * every few seconds. What is typed then outlives a quit, a crash, and a Drafts folder that cannot be reached.
 *
 * A draft stays here while its composer is open (`open`), and goes once it is sent, discarded, or saved to Drafts as it
 * was last written. One closed while Drafts could not take it, or left open when Dispatch quit, is saved to Drafts from
 * here: at once, every half minute, and as soon as its account answers again. Until then ⌘K offers to open it.
 */

export type Draft = import('../api/compose.js').Draft

export type Kept = { id: string; draft: Draft; open: boolean; at: string; version: string; error?: string; quit?: boolean }

const RETRY = 30_000
const dir = () => join(dataDir(), 'kept')
const file = (id: string) => join(dir(), `${id}.json`)
const valid = (id: unknown) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)

/**
 * Writes the file whole or not at all: to a file beside it first, which then takes its place.
 */
function writeWhole(path: string, text: string) {
  mkdirSync(dir(), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${process.pid}.tmp`
  const fd = openSync(temporary, 'w', 0o600)
  try {
    writeSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(temporary, path)
}

function read(id: string): Kept | null {
  try {
    return JSON.parse(readFileSync(file(id), 'utf8'))
  } catch {
    return null
  }
}

/**
 * Every draft kept, newest first; a file that cannot be read is left where it is.
 */
export function list(): Kept[] {
  let names: string[] = []
  try {
    names = readdirSync(dir()).filter((name) => name.endsWith('.json'))
  } catch {
    return []
  }
  return names
    .map((name) => read(name.slice(0, -'.json'.length)))
    .filter((k): k is Kept => Boolean(k?.draft))
    .sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * Keeps `draft` as it is now, while its composer is open or, with `open` false, until Drafts takes it.
 */
export function keep(id: string, draft: Draft, { open = true } = {}) {
  if (!valid(id)) throw new Error(t('A kept draft needs an ID.'))
  writeWhole(file(id), JSON.stringify({ id, draft, open, at: new Date().toISOString(), version: randomUUID() }))
  if (!open) settleSoon()
}

/**
 * Lets a draft go: sent, discarded, or in Drafts as it was last written.
 */
export function forget(id: string) {
  if (valid(id)) rmSync(file(id), { force: true })
}

export type Save = (draft: Draft) => Promise<import('../api/compose.js').Saved>

let store: Save | null = null
let onSaved: (kept: Kept) => void = (): void => {}
let timer: ReturnType<typeof scheduler.every> | null = null
let running: Promise<void> | null = null

/**
 * Starts saving to Drafts what is kept and closed; `save(draft)` saves one as POST /api/drafts does, and `saved(kept)`
 * hears of each that went. What a quit or crash left open was open in a window that is gone, so it is closed now.
 */
export function start(save: Save, saved?: (kept: Kept) => void) {
  store = save
  onSaved = saved ?? (() => {})
  for (const kept of list()) if (kept.open) writeWhole(file(kept.id), JSON.stringify({ ...kept, open: false, quit: true }))
  reach.onChange((accountId: string, up: boolean) => up && list().some((k) => !k.open && k.draft.accountId === accountId) && settleSoon())
  settleSoon()
  timer?.stop()
  timer = scheduler.every(RETRY, settle)
}

export function stop() {
  timer?.stop()
  timer = null
  store = null
}

function settleSoon() {
  if (store) setTimeout(settle, 0).unref?.()
}

/** Saves each closed draft to its account's Drafts, one at a time; what cannot be saved yet stays, with why. */
export function settle() {
  if (!store || running) return running
  running = (async () => {
    for (const kept of list().filter((k) => !k.open)) {
      try {
        const saved = await (store as Save)(kept.draft)
        // Opened again meanwhile: the composer has it now, and saves it itself.
        if (read(kept.id)?.version !== kept.version) continue
        forget(kept.id)
        log.info('kept: saved a draft to Drafts', { account: kept.draft.accountId })
        onSaved({ ...kept, draft: { ...kept.draft, saved } })
      } catch (error) {
        const latest = read(kept.id)
        const why = (error as Error).message
        if (latest?.version === kept.version && latest.error !== why) writeWhole(file(kept.id), JSON.stringify({ ...latest, error: why }))
        if (!reach.unreachable(error)) log.warn('kept: Drafts did not take a draft', { account: kept.draft.accountId, error })
      }
    }
  })().finally(() => (running = null))
  return running
}
