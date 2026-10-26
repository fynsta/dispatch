// Changes to tasks that wait for an account's server, kept in order and made once it answers again.
import * as caldav from '../calendar/caldav.js'
import * as log from '../log.js'
import { unreachable } from '../mail/reach.js'
import { phrase, t } from '../words.js'
import { REMINDERS, SOURCES, accountOf, create, data, db, deleteRow, inTransaction, kindOf, listRow, refresh, store, taskIdFor, tell } from './tasks.js'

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

/** Keeps what is to be done in a list once its account's server answers; the first to wait says so. */
export function wait(list, action) {
  const first = !waitsFor(list.source)
  data().prepare('INSERT INTO waiting (source, list, action) VALUES (?, ?, ?)').run(list.source, list.id, JSON.stringify(action))
  log.info('tasks: kept until the server answers', { list: list.id, kind: action.kind })
  if (first) tell(t('{owner} can’t be reached. Dispatch makes your changes to its tasks once it can.', { owner: ownerOf(list.source) }))
}

/**
 * Does `work` against a list's server, unless something waits for its account already; then, or when the server can't be
 * reached, `instead`, which changes the copy and keeps what is to be done. Returns what either returned.
 */
export async function reaching(list, work, instead) {
  if (!waitsFor(list.source)) {
    try {
      return await work()
    } catch (error) {
      if (!unreachable(error)) throw error
      log.warn('tasks: the server can’t be reached', { list: list.id, error })
    }
  }
  return instead()
}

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
 * Does what waits for an account, in order, once its server answers: what the server refuses is dropped and told of, and
 * one that can't be reached again stops it, to go on next round. Its lists are then fetched whole, so the copy is what the
 * server made of it all. Resolves to whether anything was done.
 */
export function flush(source) {
  if (!flushing.has(source)) flushing.set(source, flushNow(source).finally(() => flushing.delete(source)))
  return flushing.get(source)
}

export async function flushNow(source) {
  const account = accountOf(source)
  let done = 0
  const refused = []
  for (let next; (next = data().prepare('SELECT * FROM waiting WHERE source = ? ORDER BY seq LIMIT 1').get(source)); ) {
    const action = JSON.parse(next.action)
    try {
      const list = listRow(next.list)
      if (!list || !account) throw new Error(t('its list is gone'))
      await replay(list, account, action)
      done++
    } catch (error) {
      if (unreachable(error)) return done > 0
      log.warn('tasks: the server refused', { list: next.list, kind: action.kind, error })
      refused.push(`${what(action)} (${error.message})`)
      // A task it would not make goes, and what waits to change it with it.
      if (action.kind === 'create') (unwaitTask(action.task), deleteRow(action.task))
    }
    unwait(next.seq)
  }
  data().prepare('UPDATE lists SET cursor = NULL, checked = NULL WHERE source = ?').run(source)
  for (const { id } of data().prepare('SELECT id FROM lists WHERE source = ?').all(source)) await refresh(id)
  log.info('tasks: done what waited', { source, done, refused: refused.length })
  if (refused.length) tell(t('{owner} is back, but would not take all you changed in its tasks: {refused}.', { owner: ownerOf(source), refused: refused.join('; ') }), true)
  else tell(t('{owner} is back. What you changed in its tasks meanwhile is done.', { owner: ownerOf(source) }))
  return true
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
}

/** A task made while its account couldn't be reached takes the ID it has now that it is there, here and in what waits. */
export function renamed(made, listId, remote) {
  const id = taskIdFor(listId, remote)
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
}

/** What waited, as a notice says it. */
export const what = (action) => {
  const kind = action.kind === 'put' ? (action.create ? 'create' : 'update') : action.kind
  const said = { create: phrase('Make “{title}”'), update: phrase('Change “{title}”'), remove: phrase('Delete “{title}”'), delete: phrase('Delete “{title}”') }[kind]
  return t(said, { title: action.title })
}
