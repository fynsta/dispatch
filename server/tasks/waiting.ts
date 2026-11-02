// Queue of task changes waiting for an account's server: stored in order and sent in the background (see queue.ts).
import * as caldav from '../calendar/caldav.ts'
import * as log from '../log.ts'
import { queue, standIns } from '../queue.ts'
import { phrase, t } from '../words.ts'
import { data, deleteRow, inTransaction, listRow, waitsFor } from './db.ts'
import { refresh, setFiles, store, taskIdFor } from './fetching.ts'
import { REMINDERS, SOURCES, accountOf, kindOf } from './sources.ts'
import { changeTodo } from './todos.ts'

export type ListRow = import('./db.ts').ListRow
export type WaitingRow = import('./db.ts').WaitingRow
export type SourceFields = import('./sources.ts').SourceFields
/** A queued change (see WAITING in db.ts) with its task's `title`. The optional fields let callers read them from any action. */
export type Action = ({ kind: 'put'; href: string; ics: string; etag: string|null; create: boolean} |
{ kind: 'delete'; href: string; etag: string|null} |
{ kind: 'create'; task: string; fields: SourceFields; parent: string|null; mail: { messageId: string; subject: string|null} |null} |
{ kind: 'update'; task: string; was: string|null; patch: SourceFields} |
{ kind: 'remove'; task: string; remote: string|null; parent: string|null} |
{ kind: 'attach'; task: string; file: string; name: string} |
{ kind: 'detach'; task: string; file: string; remote: string|null; name: string} )&{ title: string; href?: string; etag?: string|null; create?: boolean; name?: string; ics?: string; remote?: string|null} 
export type Waiting = { seq: number; action: Action }

let notify: ((renamed?: Record<string, string>) => void) | null = null
let tell: (text: string, alert?: boolean) => void = (): void => {}
/** Tells the windows the local copy changed; `renamed` maps placeholder task IDs to their real IDs once created. */
export const told = (renamed?: Record<string, string>) => notify?.(renamed)
/** Registers the listener `told` calls (see start in syncing.ts). */
export const onTold = (listener: (renamed?: Record<string, string>) => void) => (notify = listener)
/** Registers the listener for notices about queued changes: that they are waiting, and what happened once the server answered. */
export function onNotice(listener: (text: string, alert?: boolean) => void) {
  tell = listener
}

// --- Queued changes

export const sourcesWaiting = () => (data().prepare('SELECT source FROM waiting GROUP BY source ORDER BY min(seq)').all() as Pick<WaitingRow, 'source'>[]).map((w) => w.source)

/** Queued changes in a list, excluding the one being sent now, which can no longer be edited or cancelled. */
export const waitingIn = (list: Pick<ListRow, 'id' | 'source'>): Waiting[] =>
  (data().prepare('SELECT seq, action FROM waiting WHERE list = ? ORDER BY seq').all(list.id) as Pick<WaitingRow, 'seq' | 'action'>[])
    .filter((w) => w.seq !== lines.doing(list.source))
    .map((w) => ({ seq: w.seq, action: JSON.parse(w.action) }))

export const setWaiting = (seq: number, action: Action) => data().prepare('UPDATE waiting SET action = ? WHERE seq = ?').run(JSON.stringify(action), seq)

export const unwait = (seq: number) => data().prepare('DELETE FROM waiting WHERE seq = ?').run(seq)

/** Cancels a task's queued changes, except the one being sent now. */
export function unwaitTask(id: string) {
  for (const w of (data().prepare("SELECT seq, source FROM waiting WHERE json_extract(action, '$.task') = ?").all(id) as Pick<WaitingRow, 'seq' | 'source'>[])) if (lines.doing(w.source) !== w.seq) unwait(w.seq)
}

/** Whether the server is creating this locally created task right now. */
export function making(source: string, id: string) {
  const seq = lines.doing(source)
  const doing = seq != null && (data().prepare('SELECT action FROM waiting WHERE seq = ?').get(seq) as Pick<WaitingRow, 'action'> | undefined)
  const action: Action | undefined = doing && JSON.parse(doing.action)
  return action?.kind === 'create' && action.task === id
}

/** A task's ID at its source; null when it isn't there yet or is gone. */
export const remoteOf = (id: string) => (data().prepare('SELECT remote FROM tasks WHERE id = ?').get(id) as Pick<import('./db.ts').TaskRow, 'remote'> | undefined)?.remote ?? null

/** The account's display name for notices. */
export const ownerOf = (source: string) => (source === REMINDERS ? t('Reminders') : ((accountOf(source) as import('./sources.ts').Account | null)?.email ?? t('An account')))

/** Queues a change for the list's account server, after those already queued. */
export function wait(list: Pick<ListRow, 'id' | 'source'>, action: Action) {
  data().prepare('INSERT INTO waiting (source, list, action) VALUES (?, ?, ?)').run(list.source, list.id, JSON.stringify(action))
  log.info('tasks: kept for the server', { list: list.id, kind: action.kind })
}

/**
 * Applies a change to a list (see COPY-FIRST.md). For account lists, `instead` updates the local copy and queues the
 * server change, which is sent in the background immediately. Reminders is local to the Mac, so `work` runs directly.
 * Returns whichever returned. `work` may be null only for a change Reminders can't take.
 */
export async function reaching<T>(list: Pick<ListRow, 'source'>, work: (() => T | Promise<T>) | null, instead: () => T): Promise<T> {
  if (list.source === REMINDERS) return (work as () => T | Promise<T>)()
  const result = instead()
  soon(list.source)
  return result
}

/** Sends the account's queued changes in the background, then tells the windows. */
export const soon = (source: string) => lines.soon(source)

/** Whether queued changes are waiting because the server can't be reached, not just because they haven't been sent yet. */
export const waitsUnreached = (source: string) => lines.isDown(source) && waitsFor(source)

/** Queues a changed CalDAV resource for upload, folding it into an already queued put for the same href. */
export function putLater(list: ListRow, href: string, ics: string, { etag = null, create = false, title }: { etag?: string | null; create?: boolean; title: string }) {
  inTransaction(() => store(list, { href, etag, ics }))
  const waiting = waitingIn(list).find((w) => w.action.href === href)
  if (waiting) setWaiting(waiting.seq, { ...waiting.action, ics })
  else wait(list, { kind: 'put', href, ics, etag, create, title })
}

/** Queues a CalDAV resource delete; a resource whose create is still queued was never on the server, so both are dropped. */
export function deleteLater(list: ListRow, href: string, etag: string | null, title: string) {
  inTransaction(() => {
    data().prepare('DELETE FROM links WHERE task IN (SELECT id FROM tasks WHERE list = ? AND href = ?)').run(list.id, href)
    data().prepare('DELETE FROM tasks WHERE list = ? AND href = ?').run(list.id, href)
    data().prepare('DELETE FROM resources WHERE list = ? AND href = ?').run(list.id, href)
  })
  const waiting = waitingIn(list).find((w) => w.action.href === href)
  if (waiting?.action.create) unwait(waiting.seq)
  else if (waiting) setWaiting(waiting.seq, { kind: 'delete', href, etag: (waiting.action.etag as string | null), title })
  else wait(list, { kind: 'delete', href, etag, title })
}

/** Applies `patch` (see todos.ts) to a CalDAV task's resource locally and queues the upload; the server rejects it if the resource changed elsewhere (ETag). */
export function writeTodo(list: ListRow, before: import('./db.ts').TaskRow, patch: import('./todos.ts').Patch) {
  const href = (before.href as string)
  const resource = (data().prepare('SELECT etag, ics FROM resources WHERE list = ? AND href = ?').get(list.id, href) as Pick<import('./db.ts').ResourceRow, 'etag' | 'ics'> | undefined)
  if (!resource?.ics) throw new Error(t('That task is no longer there.'))
  putLater(list, href, changeTodo(resource.ics, (before.uid as string), patch), { etag: resource.etag, title: before.title })
  soon(list.source)
}

/**
 * Processes each account's queued changes in order (see queue.ts). A change the server refuses is dropped and reported;
 * an unreachable server pauses the queue until a later retry, and says so once. Afterwards the lists are refetched, in
 * full after a refusal, so the copy matches the server.
 */
export type Entry = { id: number; list: string; action: Action }
export type Run = { account: import('./sources.ts').TaskAccount | null; renamed: Record<string, string> }
const lines = queue({
  name: 'tasks',
  next(source: string) {
    const next = (data().prepare('SELECT * FROM waiting WHERE source = ? ORDER BY seq LIMIT 1').get(source) as WaitingRow | undefined)
    return next && { id: next.seq, list: next.list, action: JSON.parse(next.action) }
  },
  lines: sourcesWaiting,
  drop: unwait,
  begin: (source: string) => ({ account: accountOf(source), renamed: {} }),
  async apply({ list: listId, action }: Entry, run: Run) {
    const list = listRow(listId)
    if (!list || !run.account) throw new Error(t('its list is gone'))
    const made = await replay(list, run.account, action)
    if (action.kind === 'create' && made) run.renamed[action.task] = made
  },
  // A refused create removes the local task and its queued changes; a refused attach removes the local file.
  refuse({ action }: Entry) {
    if (action.kind === 'create') (unwaitTask(action.task), deleteRow(action.task))
    if (action.kind === 'attach') data().prepare('DELETE FROM files WHERE id = ?').run(action.file)
  },
  async end(source: string, { refused, stopped, run }: import('../queue.ts').Ran<Entry> & { run: Run | undefined }) {
    if (stopped || !run) return
    // After a refusal, refetch lists in full: the local copy may differ from what the server now holds.
    if (refused.length) data().prepare('UPDATE lists SET cursor = NULL, checked = NULL WHERE source = ?').run(source)
    for (const { id } of (data().prepare('SELECT id FROM lists WHERE source = ?').all(source) as Pick<ListRow, 'id'>[])) await refresh(id)
    told(Object.keys(run.renamed).length ? run.renamed : undefined)
  },
  owner: ownerOf,
  describe: (action: Action) => what(action),
  notice: (text: string, alert: boolean) => tell(text, alert),
  words: {
    down: phrase('{owner} can’t be reached. Dispatch makes your changes to its tasks once it can.'),
    back: phrase('{owner} is back. What you changed in its tasks meanwhile is done.'),
    refused: phrase('{account} would not do this: {refused}.'),
  },
})

/** Sends the account's queued changes unless a run is already in progress (a scheduled round and a manual refresh share one, so nothing is sent twice). Resolves to whether anything was sent. */
export const flush = (source: string) => lines.start(source).then(({ done, stopped }) => !stopped || done.length > 0)

/** For tests: forgets which accounts couldn't be reached. */
export const forgetDown = () => lines.reset()

/** For tests: resolves once every change that can be sent has been. */
export const settled = lines.settled

/** Sends a queued change to its server; returns the new remote ID for a create. */
export async function replay(list: ListRow, account: import('./sources.ts').TaskAccount, action: Action): Promise<string | undefined> {
  const url = action.href && new URL(action.href, (list.remote as string)).href
  // Only CalDAV puts and deletes resources at a URL.
  const dav = (account as import('./sources.ts').Account)
  if (action.kind === 'put') {
    const { etag } = await caldav.put(dav, (url as string), action.ics, action.create ? {} : { etag: action.etag, create: false })
    // Later queued puts for this resource must use the new ETag.
    for (const w of waitingIn(list).filter((w) => w.action.href === action.href)) setWaiting(w.seq, { ...w.action, etag })
    data().prepare('UPDATE resources SET etag = ? WHERE list = ? AND href = ?').run(etag, list.id, action.href)
    return
  }
  if (action.kind === 'delete') return void (await caldav.remove(dav, (url as string), { etag: action.etag }))
  const source = SOURCES[(kindOf(list) as string)]
  if (!source) throw new Error(t('{name} cannot be changed from Dispatch', { name: list.name }))
  if (action.kind === 'create') {
    const parent = action.parent ? remoteOf(action.parent) : null
    if (action.parent && !parent) throw new Error(t('the task it is a step of is not there'))
    const remote = await source.create(account, list, { ...action.fields, parent, messageId: action.mail?.messageId ?? null, subject: action.mail?.subject ?? null })
    return renamed(action.task, list.id, remote)
  }
  if (action.kind === 'update') {
    const remote = remoteOf(action.task)
    if (!remote) throw new Error(t('it is no longer there'))
    const patch = { ...action.patch }
    if ('parent' in patch) patch.parent = patch.parent ? remoteOf(patch.parent) : null
    return void (await source.update(account, list, { remote, parent: action.was ? remoteOf(action.was) : null }, patch))
  }
  if (action.kind === 'remove') await source.remove(account, list, { remote: (action.remote as string), parent: action.parent })
  if (action.kind === 'attach' || action.kind === 'detach') {
    const remote = remoteOf(action.task)
    if (!remote) throw new Error(t('it is no longer there'))
    // Only sources that keep files queue attach and detach.
    const keeper = (source as Required<import('./sources.ts').Source>)
    if (action.kind === 'detach') {
      // A file whose attach was refused never reached the server.
      if (!action.remote) return
      await keeper.detach(account, list, { remote }, action.remote)
    } else {
      const file = (data().prepare('SELECT name, type, size, content FROM files WHERE id = ?').get(action.file) as Pick<import('./db.ts').FileRow, 'name' | 'type' | 'size' | 'content'> | undefined)
      if (!file) return
      const added = await keeper.attach(account, list, { remote }, { name: file.name, type: file.type, size: file.size, content: Buffer.from((file.content as Uint8Array)).toString('base64') })
      // A detach queued while the attach was in flight must use the file's new remote ID.
      for (const w of waitingIn(list).filter((w) => w.action.kind === 'detach' && w.action.file === action.file)) setWaiting(w.seq, { ...w.action, remote: added })
    }
    const kept = await keeper.files(account, list, { remote })
    inTransaction(() => setFiles(action.task, kept))
  }
}

const ids = standIns()
/** A task's current ID: the real ID when a placeholder ID has been replaced. */
export const current = ids.current

/** Replaces a locally created task's placeholder ID with the ID derived from its remote ID, in the tables and the queue. */
export function renamed(made: string, listId: string, remote: string) {
  const id = taskIdFor(listId, remote)
  ids.renamed(made, id)
  inTransaction(() => {
    data().prepare('UPDATE tasks SET id = ?, remote = ? WHERE id = ?').run(id, remote, made)
    for (const [table, column] of [
      ['tasks', 'parent'],
      ['links', 'task'],
      ['files', 'task'],
      ['positions', 'task'],
    ])
      data().prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(id, made)
    for (const w of (data().prepare('SELECT seq, action FROM waiting').all() as Pick<WaitingRow, 'seq' | 'action'>[])) {
      const action = JSON.parse(w.action)
      const swap = (value: unknown) => (value === made ? id : value)
      const next = {
        ...action,
        task: swap(action.task),
        parent: swap(action.parent),
        was: swap(action.was),
        ...(action.patch && { patch: { ...action.patch, ...('parent' in action.patch && { parent: swap(action.patch.parent) }) } }),
        // A remove queued while the create was in flight needs the remote ID the server assigned.
        ...(action.kind === 'remove' && action.task === made && { remote }),
      }
      if (JSON.stringify(next) !== JSON.stringify(action)) setWaiting(w.seq, next)
    }
  })
  return id
}

/** A queued change described for a notice. */
export const what = (action: Action) => {
  const kind = action.kind === 'put' ? (action.create ? 'create' : 'update') : action.kind
  const template = { create: phrase('Make “{title}”'), update: phrase('Change “{title}”'), remove: phrase('Delete “{title}”'), delete: phrase('Delete “{title}”'), attach: phrase('Add {file} to “{title}”'), detach: phrase('Take {file} away from “{title}”') }[kind]
  return t(template, { title: action.title, file: action.name })
}
