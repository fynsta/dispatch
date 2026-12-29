import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from '../wholeFile.ts'
import * as log from '../log.ts'
import { dataDir } from '../platform.ts'
import * as reach from '../net/reach.ts'
import * as scheduler from '../scheduler.ts'
import { t } from '../text/words.ts'
import type { Draft, KeptDraft, Saved } from '../api/compose.ts'
import { SECOND_MS } from '../text/dates.ts'

export type Kept = { id: string; draft: Draft; open: boolean; page?: string; at: string; version: string; error?: string; quit?: boolean }

const RETRY = 30 * SECOND_MS
const dir = () => join(dataDir(), 'kept')
const file = (id: string) => join(dir(), `${id}.json`)
const valid = (id: unknown) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)

const write = (kept: Kept) => writeWhole(file(kept.id), JSON.stringify(kept))

function read(id: string): Kept | null {
  try {
    return JSON.parse(readFileSync(file(id), 'utf8'))
  } catch {
    return null
  }
}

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

export const closed = (): KeptDraft[] =>
  list()
    .filter((entry) => !entry.open)
    .map(({ id, draft, at, error }) => ({ id, accountId: draft.accountId, to: draft.to ?? '', subject: draft.subject ?? '', at, error: error ?? null }))

export function keep(id: string, draft: Draft, { open = true, page }: { open?: boolean; page?: string } = {}) {
  if (!valid(id)) throw new Error(t('A kept draft needs an ID.'))
  write({ id, draft, open, page, at: new Date().toISOString(), version: randomUUID() })
  if (!open) settleSoon()
}

export function closeLeftBy(page: string) {
  const left = list().filter((kept) => kept.open && kept.page === page)
  for (const kept of left) write({ ...kept, open: false })
  if (left.length) settleSoon()
  return left.length > 0
}

export function forget(id: string) {
  if (valid(id)) rmSync(file(id), { force: true })
}

export type Save = (draft: Draft) => Promise<Saved>

let store: Save | null = null
let onSaved: (kept: Kept) => void = (): void => {}
let timer: ReturnType<typeof scheduler.every> | null = null
let running: Promise<void> | null = null

export function start(save: Save, saved?: (kept: Kept) => void) {
  store = save
  onSaved = saved ?? (() => {})
  for (const kept of list()) if (kept.open) write({ ...kept, open: false, quit: true })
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
  if (store) scheduler.after(0, settle)
}

export function settle() {
  if (!store || running) return running
  running = (async () => {
    for (const kept of list().filter((k) => !k.open)) {
      try {
        const saved = await (store as Save)(kept.draft)
        if (read(kept.id)?.version !== kept.version) continue
        forget(kept.id)
        log.info('kept: saved a draft to Drafts', { account: kept.draft.accountId })
        onSaved({ ...kept, draft: { ...kept.draft, saved } })
      } catch (error) {
        const latest = read(kept.id)
        const why = (error as Error).message
        if (latest?.version === kept.version && latest.error !== why) write({ ...latest, error: why })
        if (!reach.unreachable(error)) log.warn('kept: Drafts did not take a draft', { account: kept.draft.accountId, error })
      }
    }
  })().finally(() => (running = null))
  return running
}
