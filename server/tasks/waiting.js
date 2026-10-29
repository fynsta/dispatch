// Changes to tasks that wait for an account's server, kept in order and made behind the answer (queue.js).
import * as caldav from '../calendar/caldav.js'
import * as log from '../log.js'
import { queue, standIns } from '../queue.js'
import { phrase, t } from '../words.js'
import { accountOf, refresh, setFiles, store, taskIdFor, tell, told } from './syncing.js'
import { REMINDERS, SOURCES, data, db, deleteRow, inTransaction, kindOf, listRow } from './tasks.js'

// --- What waits for an account's server

export const sourcesWaiting = () => data().prepare('SELECT source FROM waiting GROUP BY source ORDER BY min(seq)').all().map((w) => w.source)

export const waitsFor = (source) => Boolean(data().prepare('SELECT 1 FROM waiting WHERE source = ?').get(source))

/**
 * What waits in a list, but what is being done at its server just now: that is no longer to be changed or called off,
 * and what changes it meanwhile waits after it.
 */
export const waitingIn = (list) =>
  data()
    .prepare('SELECT seq, action FROM waiting WHERE list = ? ORDER BY seq')
    .all(list.id)
    .filter((w) => w.seq !== lines.doing(list.source))
    .map((w) => ({ seq: w.seq, action: JSON.parse(w.action) }))

export const setWaiting = (seq, action) => data().prepare('UPDATE waiting SET action = ? WHERE seq = ?').run(JSON.stringify(action), seq)

export const unwait = (seq) => data().prepare('DELETE FROM waiting WHERE seq = ?').run(seq)

/** Calls off what waits for a task, but what is being done at its server just now. */
export function unwaitTask(id) {
  for (const w of data().prepare("SELECT seq, source FROM waiting WHERE json_extract(action, '$.task') = ?").all(id)) if (lines.doing(w.source) !== w.seq) unwait(w.seq)
}

/** Whether a task made in the copy first is being made at its server just now. */
export function making(source, id) {
  const seq = lines.doing(source)
  const doing = seq != null && data().prepare('SELECT action FROM waiting WHERE seq = ?').get(seq)
  const action = doing && JSON.parse(doing.action)
  return action?.kind === 'create' && action.task === id
}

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

/** Does what waits for an account behind the answer, which tells the windows once it is done. */
export const soon = (source) => lines.soon(source)

/** Whether what was changed in an account's lists waits because its server can't be reached, rather than for a moment. */
export const waitsUnreached = (source) => lines.isDown(source) && waitsFor(source)

/** A CalDAV resource changed here, to put once the server answers: in what waits to put it already, if anything does. */
export function putLater(list, href, ics, { etag = null, create = false, title }) {
  inTransaction(() => store(list, { href, etag, ics }))
  const waiting = waitingIn(list).find((w) => w.action.href === href)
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
  const waiting = waitingIn(list).find((w) => w.action.href === href)
  if (waiting?.action.create) unwait(waiting.seq)
  else if (waiting) setWaiting(waiting.seq, { kind: 'delete', href, etag: waiting.action.etag, title })
  else wait(list, { kind: 'delete', href, etag, title })
}

/**
 * What waits for each account, done in order by queue.js: what the server refuses is dropped and told of, and one that
 * can't be reached stops it, to go on a little later or next round, saying so once. Its lists are then fetched again, whole
 * after a refusal, so the copy is what the server made of it all.
 */
const lines = queue({
  name: 'tasks',
  next(source) {
    const next = data().prepare('SELECT * FROM waiting WHERE source = ? ORDER BY seq LIMIT 1').get(source)
    return next && { id: next.seq, list: next.list, action: JSON.parse(next.action) }
  },
  lines: sourcesWaiting,
  drop: unwait,
  begin: (source) => ({ account: accountOf(source), renamed: {} }),
  async apply({ list: listId, action }, run) {
    const list = listRow(listId)
    if (!list || !run.account) throw new Error(t('its list is gone'))
    const made = await replay(list, run.account, action)
    if (action.kind === 'create' && made) run.renamed[action.task] = made
  },
  // A task it would not make goes, and what waits to change it with it; a file it would not take goes.
  refuse({ action }) {
    if (action.kind === 'create') (unwaitTask(action.task), deleteRow(action.task))
    if (action.kind === 'attach') data().prepare('DELETE FROM files WHERE id = ?').run(action.file)
  },
  async end(source, { refused, stopped, run }) {
    if (stopped) return
    // Refused, a list is fetched whole, as what the copy changed first may not be what its server says has changed.
    if (refused.length) data().prepare('UPDATE lists SET cursor = NULL, checked = NULL WHERE source = ?').run(source)
    for (const { id } of data().prepare('SELECT id FROM lists WHERE source = ?').all(source)) await refresh(id)
    told(Object.keys(run.renamed).length ? run.renamed : undefined)
  },
  owner: ownerOf,
  describe: (action) => what(action),
  notice: (text, alert) => tell(text, alert),
  words: {
    down: phrase('{owner} can’t be reached. Dispatch makes your changes to its tasks once it can.'),
    back: phrase('{owner} is back. What you changed in its tasks meanwhile is done.'),
    refused: phrase('{account} would not do this: {refused}.'),
  },
})

/**
 * Does what waits for an account, unless it is being done already: a round and Fetch again at once share one, so nothing
 * is done twice. Resolves to whether anything was done.
 */
export const flush = (source) => lines.start(source).then(({ done, stopped }) => !stopped || done.length > 0)

/** For tests: forgets which accounts couldn't be reached. */
export const forgetDown = () => lines.reset()

/** For tests: once what waits now, and can be done, is done. */
export const settled = lines.settled

/** Does at its server what waited for it. */
export async function replay(list, account, action) {
  const url = action.href && new URL(action.href, list.remote).href
  if (action.kind === 'put') {
    const { etag } = await caldav.put(account, url, action.ics, action.create ? {} : { etag: action.etag, create: false })
    // What changes it next changes it as it is now.
    for (const w of waitingIn(list).filter((w) => w.action.href === action.href)) setWaiting(w.seq, { ...w.action, etag })
    data().prepare('UPDATE resources SET etag = ? WHERE list = ? AND href = ?').run(etag, list.id, action.href)
    return
  }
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
    if (action.kind === 'detach') {
      // A file whose adding was refused was never there.
      if (!action.remote) return
      await source.detach(account, list, { remote }, action.remote)
    } else {
      const file = data().prepare('SELECT name, type, size, content FROM files WHERE id = ?').get(action.file)
      if (!file) return
      const added = await source.attach(account, list, { remote }, { name: file.name, type: file.type, size: file.size, content: Buffer.from(file.content).toString('base64') })
      // Taken away while it was being added, it is taken away by the ID it has there now.
      for (const w of waitingIn(list).filter((w) => w.action.kind === 'detach' && w.action.file === action.file)) setWaiting(w.seq, { ...w.action, remote: added })
    }
    const kept = await source.files(account, list, { remote })
    inTransaction(() => setFiles(action.task, kept))
  }
}

const ids = standIns()
/** A task's ID now: the made one's, for a stand-in's that has gone. */
export const current = ids.current

/** A task made in the copy first takes the ID it has now that its server made it, here and in what waits. */
export function renamed(made, listId, remote) {
  const id = taskIdFor(listId, remote)
  ids.renamed(made, id)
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
      const next = {
        ...action,
        task: swap(action.task),
        parent: swap(action.parent),
        was: swap(action.was),
        ...(action.patch && { patch: { ...action.patch, ...('parent' in action.patch && { parent: swap(action.patch.parent) }) } }),
        // Deleted while it was being made, it is deleted by the ID its server gave it.
        ...(action.kind === 'remove' && action.task === made && { remote }),
      }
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
