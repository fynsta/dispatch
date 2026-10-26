// Changes to tasks that wait for an account's server, kept in order and made once it answers again.
import * as caldav from '../calendar/caldav.js'
import * as log from '../log.js'
import { unreachable } from '../mail/reach.js'
import { phrase, t } from '../words.js'
import { REMINDERS, SOURCES, accountOf, data, db, deleteRow, inTransaction, kindOf, listRow, refresh, setFiles, store, taskIdFor, tell, told } from './tasks.js'

// --- What waits for an account's server

export const sourcesWaiting = () => data().prepare('SELECT source FROM waiting GROUP BY source ORDER BY min(seq)').all().map((w) => w.source)

export const waitsFor = (source) => Boolean(data().prepare('SELECT 1 FROM waiting WHERE source = ?').get(source))

export const waitingIn = (listId) => data().prepare('SELECT seq, action FROM waiting WHERE list = ? ORDER BY seq').all(listId).map((w) => ({ seq: w.seq, action: JSON.parse(w.action) }))

export const setWaiting = (seq, action) => data().prepare('UPDATE waiting SET action = ? WHERE seq = ?').run(JSON.stringify(action), seq)

export const unwait = (seq) => data().prepare('DELETE FROM waiting WHERE seq = ?').run(seq)

export const unwaitTask = (id) => data().prepare("DELETE FROM waiting WHERE json_extract(action, '$.task') = ?").run(id)

/** A task's ID at its source, or null for one not there yet, or gone. */
export const remoteOf = (id) => data().prepare('SELECT remote FROM tasks WHERE id = ?').get(id)?.remote ?? null

/** Whose tasks they are, as a notice names them. */
export const ownerOf = (source) => (source === REMINDERS ? t('Reminders') : (accountOf(source)?.email ?? t('An account')))

/** Keeps what is to be done in a list at its account's server, after what waits there already. */
export function wait(list, action) {
  data().prepare('INSERT INTO waiting (source, list, action) VALUES (?, ?, ?)').run(list.source, list.id, JSON.stringify(action))
  log.info('tasks: kept for the server', { list: list.id, kind: action.kind })
}

/**
 * A change to a list (see COPY-FIRST.md): `instead` changes the copy and keeps what is to be done at the account's server,
 * which is done behind, at once; Reminders, which answer on this Mac, do `work` there. Returns what either returned.
 */
export async function reaching(list, work, instead) {
  if (list.source === REMINDERS) return work()
  const result = instead()
  soon(list.source)
  return result
}

/** Does what waits for an account behind the answer (`flush` tells the windows once it is done). */
export const soon = (source) => void flush(source).catch((error) => log.warn('tasks: could not do what waited', { source, error }))

// The accounts whose servers couldn't be reached, which say so once, and once they are back.
const down = new Set()

/** Whether what was changed in an account's lists waits because its server can't be reached, rather than for a moment. */
export const waitsUnreached = (source) => down.has(source) && waitsFor(source)

/** A CalDAV resource changed here, to put once the server answers: in what waits to put it already, if anything does. */
export function putLater(list, href, ics, { etag = null, create = false, title }) {
  inTransaction(() => store(list, { href, etag, ics }))
  const waiting = waitingIn(list.id).find((w) => w.action.href === href)
  if (waiting) setWaiting(waiting.seq, { ...waiting.action, ics })
  else wait(list, { kind: 'put', href, ics, etag, create, title })
}

/** A CalDAV resource deleted here, to delete once the server answers; one made meanwhile was never there. */
export function deleteLater(list, href, etag, title) {
  inTransaction(() => {
    db.prepare('DELETE FROM links WHERE task IN (SELECT id FROM tasks WHERE list = ? AND href = ?)').run(list.id, href)
    db.prepare('DELETE FROM tasks WHERE list = ? AND href = ?').run(list.id, href)
    db.prepare('DELETE FROM resources WHERE list = ? AND href = ?').run(list.id, href)
  })
  const waiting = waitingIn(list.id).find((w) => w.action.href === href)
  if (waiting?.action.create) unwait(waiting.seq)
  else if (waiting) setWaiting(waiting.seq, { kind: 'delete', href, etag: waiting.action.etag, title })
  else wait(list, { kind: 'delete', href, etag, title })
}

// The runs doing what waits, by account: a round and Fetch again at once share one, so nothing is done twice.
export const flushing = new Map()

/**
 * Does what waits for an account, in order: what the server refuses is dropped and told of, and one that can't be reached
 * stops it, to go on next round, saying so once. Its lists are then fetched again, whole after a refusal, so the copy is
 * what the server made of it all. Resolves to whether anything was done.
 */
export function flush(source) {
  // Given more while a run ends, as it fetches the lists again, it runs once more.
  if (flushing.has(source)) return (again.add(source), flushing.get(source))
  const run = flushNow(source).finally(() => {
    flushing.delete(source)
    if (again.delete(source) && waitsFor(source)) soon(source)
  })
  flushing.set(source, run)
  return run
}
const again = new Set()

export async function flushNow(source) {
  const account = accountOf(source)
  let done = 0
  const refused = []
  const renamedNow = {}
  for (let next; (next = data().prepare('SELECT * FROM waiting WHERE source = ? ORDER BY seq LIMIT 1').get(source)); ) {
    const action = JSON.parse(next.action)
    try {
      const list = listRow(next.list)
      if (!list || !account) throw new Error(t('its list is gone'))
      const made = await replay(list, account, action)
      if (action.kind === 'create' && made) renamedNow[action.task] = made
      done++
    } catch (error) {
      if (unreachable(error)) {
        if (!down.has(source)) tell(t('{owner} can’t be reached. Dispatch makes your changes to its tasks once it can.', { owner: ownerOf(source) }))
        down.add(source)
        return done > 0
      }
      log.warn('tasks: the server refused', { list: next.list, kind: action.kind, error })
      refused.push(`${what(action)} (${error.message})`)
      // A task it would not make goes, and what waits to change it with it; a file it would not take goes.
      if (action.kind === 'create') (unwaitTask(action.task), deleteRow(action.task))
      if (action.kind === 'attach') data().prepare('DELETE FROM files WHERE id = ?').run(action.file)
    }
    unwait(next.seq)
  }
  // Refused, a list is fetched whole, as what the copy changed first may not be what its server says has changed.
  if (refused.length) data().prepare('UPDATE lists SET cursor = NULL, checked = NULL WHERE source = ?').run(source)
  for (const { id } of data().prepare('SELECT id FROM lists WHERE source = ?').all(source)) await refresh(id)
  told(Object.keys(renamedNow).length ? renamedNow : undefined)
  log.info('tasks: done what waited', { source, done, refused: refused.length })
  if (refused.length) tell(t('{account} would not do this: {refused}.', { account: ownerOf(source), refused: refused.join('; ') }), true)
  else if (down.has(source)) tell(t('{owner} is back. What you changed in its tasks meanwhile is done.', { owner: ownerOf(source) }))
  down.delete(source)
  return true
}

/** For tests: forgets which accounts couldn't be reached. */
export const forgetDown = () => down.clear()

/** For tests: once what waits now, and can be done, is done. */
export async function settled() {
  while (flushing.size) await Promise.all(flushing.values())
}

/** Does at its server what waited for it. */
export async function replay(list, account, action) {
  const url = action.href && new URL(action.href, list.remote).href
  if (action.kind === 'put') return void (await caldav.put(account, url, action.ics, action.create ? {} : { etag: action.etag, create: false }))
  if (action.kind === 'delete') return void (await caldav.remove(account, url, { etag: action.etag }))
  const source = SOURCES[kindOf(list)]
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
  if (action.kind === 'remove') await source.remove(account, list, { remote: action.remote, parent: action.parent })
  if (action.kind === 'attach' || action.kind === 'detach') {
    const remote = remoteOf(action.task)
    if (!remote) throw new Error(t('it is no longer there'))
    if (action.kind === 'detach') await source.detach(account, list, { remote }, action.remote)
    else {
      const file = data().prepare('SELECT name, type, size, content FROM files WHERE id = ?').get(action.file)
      if (!file) return
      await source.attach(account, list, { remote }, { name: file.name, type: file.type, size: file.size, content: Buffer.from(file.content).toString('base64') })
    }
    const kept = await source.files(account, list, { remote })
    inTransaction(() => setFiles(action.task, kept))
  }
}

// The stand-ins tasks had, and the IDs they have now, for what still asks by the old one.
const renamedIds = new Map()
/** A task's ID now: the made one's, for a stand-in's that has gone. */
export const current = (id) => renamedIds.get(id) ?? id

/** A task made in the copy first takes the ID it has now that its server made it, here and in what waits. */
export function renamed(made, listId, remote) {
  const id = taskIdFor(listId, remote)
  renamedIds.set(made, id)
  inTransaction(() => {
    db.prepare('UPDATE tasks SET id = ?, remote = ? WHERE id = ?').run(id, remote, made)
    for (const [table, column] of [
      ['tasks', 'parent'],
      ['links', 'task'],
      ['files', 'task'],
      ['positions', 'task'],
    ])
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(id, made)
    for (const w of db.prepare('SELECT seq, action FROM waiting').all()) {
      const action = JSON.parse(w.action)
      const swap = (value) => (value === made ? id : value)
      const next = { ...action, task: swap(action.task), parent: swap(action.parent), was: swap(action.was), ...(action.patch && { patch: { ...action.patch, ...('parent' in action.patch && { parent: swap(action.patch.parent) }) } }) }
      if (JSON.stringify(next) !== JSON.stringify(action)) setWaiting(w.seq, next)
    }
  })
  return id
}

/** What waited, as a notice says it. */
export const what = (action) => {
  const kind = action.kind === 'put' ? (action.create ? 'create' : 'update') : action.kind
  const said = { create: phrase('Make “{title}”'), update: phrase('Change “{title}”'), remove: phrase('Delete “{title}”'), delete: phrase('Delete “{title}”'), attach: phrase('Add {file} to “{title}”'), detach: phrase('Take {file} away from “{title}”') }[kind]
  return t(said, { title: action.title, file: action.name })
}
