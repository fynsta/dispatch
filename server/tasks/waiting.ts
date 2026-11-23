// Queue of task changes waiting for an account's server: stored in order and sent in the background (see queue.ts).
import * as log from '../log.ts'
import { queue, REFUSED, SAID, standIns, type Ran } from '../queue.ts'
import { hookable } from '../hookable.ts'
import { t } from '../text/words.ts'
import { data, deleteRow, inTransaction, listRow, waiting, type FileRow, type ListRow, type TaskRow, type WaitingRow } from './db.ts'
import { refresh, setFiles, taskIdFor } from './fetching.ts'
import { REMINDERS, accountOf, sourceOf, type Source, type SourceFields, type TaskAccount } from './sources.ts'
import { phrase } from '../text/i18n.ts'
import { accountName } from '../accounts/names.ts'
import { findAccount } from '../accounts/accounts.ts'

/** A queued change (see WAITING in db.ts) with its task's `title`. The optional fields let callers read them from any action. */
export type Action = ({ kind: 'create'; task: string; fields: SourceFields; parent: string|null; mail: { messageId: string; subject: string|null} |null} |
{ kind: 'update'; task: string; was: string|null; patch: SourceFields} |
{ kind: 'remove'; task: string; remote: string|null; parent: string|null} |
{ kind: 'attach'; task: string; file: string; name: string} |
{ kind: 'detach'; task: string; file: string; remote: string|null; name: string} )&{ title: string; name?: string; remote?: string|null}
export type Waiting = { seq: number; action: Action }

const written = hookable<{ changed: (renamed?: Record<string, string>) => void; notice: (text: string, alert?: boolean) => void }>({ changed: () => {}, notice: () => {} })
const hooks = written.hooks
/**
 * Sets the callbacks: `changed(renamed)` tells the windows (see start in syncing.ts), `notice(text, alert)` reports
 * queued changes: that they are waiting, and what happened once the server answered.
 */
export const onWrite = written.onWrite
/** Tells the windows the local copy changed; `renamed` maps placeholder task IDs to their real IDs once created. */
export const told = (renamed?: Record<string, string>) => hooks.changed(renamed)

// --- Queued changes

/** Queued changes in a list, excluding the one being sent now, which can no longer be edited or cancelled. */
export const waitingIn = (list: Pick<ListRow, 'id' | 'source'>): Waiting[] =>
  (data().prepare('SELECT seq, action FROM waiting WHERE list = ? ORDER BY seq').all(list.id) as Pick<WaitingRow, 'seq' | 'action'>[])
    .filter((w) => w.seq !== lines.doing(list.source))
    .map((w) => ({ seq: w.seq, action: JSON.parse(w.action) }))

/** Cancels a task's queued changes, except the one being sent now. */
export function unwaitTask(id: string) {
  for (const w of (data().prepare("SELECT seq, source FROM waiting WHERE json_extract(action, '$.task') = ?").all(id) as Pick<WaitingRow, 'seq' | 'source'>[])) if (lines.doing(w.source) !== w.seq) waiting.drop(w.seq)
}

/** Whether the server is creating this locally created task right now. */
export function making(source: string, id: string) {
  const seq = lines.doing(source)
  const doing = seq != null && (data().prepare('SELECT action FROM waiting WHERE seq = ?').get(seq) as Pick<WaitingRow, 'action'> | undefined)
  const action: Action | undefined = doing && JSON.parse(doing.action)
  return action?.kind === 'create' && action.task === id
}

/** A task's ID at its source; null when it isn't there yet or is gone. */
export const remoteOf = (id: string) => (data().prepare('SELECT remote FROM tasks WHERE id = ?').get(id) as Pick<TaskRow, 'remote'> | undefined)?.remote ?? null

/** The account's display name for notices. */
const ownerOf = (source: string) => {
  const account = findAccount(source)
  return source === REMINDERS ? t('Reminders') : account ? accountName(account) : t('An account')
}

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
const soon = (source: string) => lines.soon(source)

/** Whether queued changes are waiting because the server can't be reached, not just because they haven't been sent yet. */
export const waitsUnreached = (source: string) => lines.isDown(source) && waiting.has(source)

/**
 * Processes each account's queued changes in order (see queue.ts). A change the server refuses is dropped and reported;
 * an unreachable server pauses the queue until a later retry, and says so once. Afterwards the lists are refetched, in
 * full after a refusal, so the copy matches the server.
 */
export type Entry = { id: number; list: string; action: Action }
export type Run = { account: TaskAccount | null; renamed: Record<string, string> }
const entryOf = (row: { seq: number; list: string; action: Action }): Entry => ({ id: row.seq, list: row.list, action: row.action })

/** Drops what waits; a create takes its local task and what waited on it along, an attach its local file. */
function unqueue({ id, action }: Entry) {
  inTransaction(() => {
    waiting.drop(id)
    if (action.kind === 'create') (unwaitTask(action.task), deleteRow(action.task))
    if (action.kind === 'attach') data().prepare('DELETE FROM files WHERE id = ?').run(action.file)
  })
}

/** Fetches the account's lists again, in full when `whole`, as the copy may differ from what the server holds. */
async function fetchAgain(source: string, whole: boolean, renamed?: Record<string, string>) {
  if (whole) data().prepare('UPDATE lists SET cursor = NULL, checked = NULL WHERE source = ?').run(source)
  for (const { id } of (data().prepare('SELECT id FROM lists WHERE source = ?').all(source) as Pick<ListRow, 'id'>[])) await refresh(id)
  told(renamed && Object.keys(renamed).length ? renamed : undefined)
}

const lines = queue({
  name: 'tasks',
  next(source: string) {
    const next = waiting.first(source)
    return next && entryOf(next)
  },
  lines: waiting.lines,
  drop: waiting.drop,
  begin: (source: string) => ({ account: accountOf(source), renamed: {} }),
  async apply({ list: listId, action }: Entry, run: Run) {
    const list = listRow(listId)
    if (!list || !run.account) throw new Error(t('its list is gone'))
    const made = await replay(list, run.account, action)
    if (action.kind === 'create' && made) run.renamed[action.task] = made
  },
  refuse: unqueue,
  async end(source: string, { refused, stopped, run }: Ran<Entry> & { run: Run | undefined }) {
    if (!stopped && run) await fetchAgain(source, refused.length > 0, run.renamed)
  },
  listed: () => waiting.all().map((row) => ({ line: row.source, entry: entryOf(row) })),
  async callOff(entry: Entry) {
    unqueue(entry)
    await fetchAgain(listRow(entry.list)?.source ?? '', true)
  },
  owner: ownerOf,
  accountOf: (source: string) => source,
  describe: (action: Action) => what(action),
  notice: (text: string, alert: boolean) => hooks.notice(text, alert),
  words: {
    down: phrase('{owner} can’t be reached. Dispatch makes your changes to its tasks once it can.'),
    back: phrase('{owner} is back. What you changed in its tasks meanwhile is done.'),
    refused: REFUSED,
  },
})

/** Sends the account's queued changes unless a run is already in progress (a scheduled round and a manual refresh share one, so nothing is sent twice). Resolves to whether anything was sent. */
export const flush = (source: string) => lines.start(source).then(({ done, stopped }) => !stopped || done.length > 0)

/** For tests: forgets which accounts couldn't be reached. */
export const forgetDown = () => lines.reset()

/** For tests: resolves once every change that can be sent has been. */
export const settled = lines.settled

/** Sends a queued change to its server; returns the new remote ID for a create. */
async function replay(list: ListRow, account: TaskAccount, action: Action): Promise<string | undefined> {
  const source = sourceOf(account)?.source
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
    const keeper = (source as Required<Source>)
    if (action.kind === 'detach') {
      // A file whose attach was refused never reached the server.
      if (!action.remote) return
      await keeper.detach(account, list, { remote }, action.remote)
    } else {
      const file = (data().prepare('SELECT name, type, size, content FROM files WHERE id = ?').get(action.file) as Pick<FileRow, 'name' | 'type' | 'size' | 'content'> | undefined)
      if (!file) return
      const added = await keeper.attach(account, list, { remote }, { name: file.name, type: file.type, size: file.size, content: Buffer.from((file.content as Uint8Array)).toString('base64') })
      // A detach queued while the attach was in flight must use the file's new remote ID.
      for (const w of waitingIn(list).filter((w) => w.action.kind === 'detach' && w.action.file === action.file)) waiting.set(w.seq, { ...w.action, remote: added })
    }
    const kept = await keeper.files(account, list, { remote })
    const queued = waitingIn(list).flatMap((w) => (w.action.kind === 'attach' && w.action.task === action.task ? [w.action.file] : []))
    inTransaction(() => setFiles(action.task, kept, queued))
  }
}

const ids = standIns()
/** A task's current ID: the real ID when a placeholder ID has been replaced. */
export const current = ids.current

/** Replaces a locally created task's placeholder ID with the ID derived from its remote ID, in the tables and the queue. */
function renamed(made: string, listId: string, remote: string) {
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
      if (JSON.stringify(next) !== JSON.stringify(action)) waiting.set(w.seq, next)
    }
  })
  return id
}

/** A queued change described for a notice. */
const what = (action: Action) => {
  const said = { ...SAID, attach: phrase('Add {file} to “{title}”'), detach: phrase('Take {file} away from “{title}”') }[action.kind]
  return t(said, { title: action.title, file: action.name })
}
