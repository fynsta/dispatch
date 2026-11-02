import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import * as log from '../log.ts'
import { dataDir } from '../platform.ts'
import * as reach from '../reach.ts'
import * as scheduler from '../scheduler.ts'
import { t } from '../words.ts'

/*
 * Local draft store: each draft is written shortly after every change to `kept/<id>.json` as
 * { id, draft, open, at, version, error?, quit? } (`version` changes on every write; `quit` marks a draft that was open
 * when Dispatch quit). This is separate from the copy the composer saves to the account's Drafts folder every few
 * seconds, so typed text survives a quit, a crash, or an unreachable Drafts folder.
 *
 * A draft stays here while its composer is open (`open`) and is removed once sent, discarded, or saved to Drafts exactly
 * as last written. A draft closed while Drafts couldn't take it, or left open at quit, is saved to Drafts from here:
 * immediately, every 30 seconds, and as soon as its account is reachable again. Until then ⌘K offers to reopen it.
 */

export type Draft = import('../api/compose.js').Draft

export type Kept = { id: string; draft: Draft; open: boolean; at: string; version: string; error?: string; quit?: boolean }

const RETRY = 30_000
const dir = () => join(dataDir(), 'kept')
const file = (id: string) => join(dir(), `${id}.json`)
const valid = (id: unknown) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)

/** Atomic write: writes a temporary file, fsyncs it, then renames it over `path`. */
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

/** Every kept draft, newest first; unreadable files are skipped and left in place. */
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

/** Stores `draft` while its composer is open or, with `open` false, until Drafts takes it. */
export function keep(id: string, draft: Draft, { open = true } = {}) {
  if (!valid(id)) throw new Error(t('A kept draft needs an ID.'))
  writeWhole(file(id), JSON.stringify({ id, draft, open, at: new Date().toISOString(), version: randomUUID() }))
  if (!open) settleSoon()
}

/** Removes a draft that was sent, discarded, or saved to Drafts as last written. */
export function forget(id: string) {
  if (valid(id)) rmSync(file(id), { force: true })
}

export type Save = (draft: Draft) => Promise<import('../api/compose.js').Saved>

let store: Save | null = null
let onSaved: (kept: Kept) => void = (): void => {}
let timer: ReturnType<typeof scheduler.every> | null = null
let running: Promise<void> | null = null

/**
 * Starts saving closed kept drafts to Drafts. `save(draft)` does what POST /api/drafts does; `saved(kept)` is called
 * for each draft saved. Drafts left open by a quit or crash belong to a window that no longer exists, so they are marked closed.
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

/** Saves each closed draft to its account's Drafts, one at a time; drafts that fail stay, with the error recorded. */
export function settle() {
  if (!store || running) return running
  running = (async () => {
    for (const kept of list().filter((k) => !k.open)) {
      try {
        const saved = await (store as Save)(kept.draft)
        // Reopened in the meantime: the composer owns it and saves it itself.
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
