// A task's files (see FILES in db.js): added, taken away and fetched to open.
import { randomUUID } from 'node:crypto'
import * as log from '../log.ts'
import { t } from '../words.ts'
import { data, row } from './db.ts'
import { task } from './reading.ts'
import { writerFor } from './sources.ts'
import { current, reaching, unwait, wait, waitingIn, writeTodo } from './waiting.ts'

/** The most a task can be given in one file, in bytes; a source may take less. */
export const LARGEST = 25_000_000

const megabytes = (bytes: number) => `${Math.round(bytes / 100_000) / 10} MB`

/** A task's file to open or save, with its bytes.
 */
export type Opened = { name: string; type: string; content: Buffer }

/**
 * Adds a file to a task: { filename, contentType, content }, its bytes in base64. This Mac's tasks keep it here, CalDAV's
 * as an ATTACH line, To Do's as a file attachment; Google's and Reminders' keep none, and say so. Returns the task.
 */
export async function attach(id: string, given: import('../api/tasks.js').TaskUpload) {
  id = current(id)
  const before = row(id)
  if (before.parent) throw new Error(t('A step can’t have files.'))
  const { list, account, source } = writerFor(before.list)
  if (source && !source.KEEPS.files) throw new Error(t('{list} keeps no files.', { list: list.name }))
  const content = typeof given.content === 'string' ? given.content : ''
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) throw new Error(t('That file could not be read.'))
  const name = String(given.filename ?? '').replace(/[\\/\r\n"]/g, '_').trim() || 'file'
  const type = typeof given.contentType === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(given.contentType) ? given.contentType : 'application/octet-stream'
  const size = Buffer.from(content, 'base64').length
  const most = Math.min(LARGEST, source?.LARGEST ?? LARGEST)
  if (size > most) throw new Error(t('{file} is too large for {list}, which takes files up to {size}.', { file: name, list: list.name, size: megabytes(most) }))
  const file = { name, type, content, size }
  // Kept here, and for an account's list as being added, until its server has it (see waiting.js).
  if (source || !account) {
    const fileId = source ? `w${randomUUID()}` : randomUUID()
    data().prepare('INSERT INTO files (id, task, remote, name, type, size, content) VALUES (?, ?, NULL, ?, ?, ?, ?)').run(fileId, id, name, type, size, Buffer.from(content, 'base64'))
    if (source) await reaching(list, null, () => wait(list, { kind: 'attach', task: id, file: fileId, name, title: before.title }))
  } else {
    writeTodo(list, before, { attach: file })
  }
  log.info('tasks: file added', { list: list.id })
  return task(id)
}

/**
 * Takes a file away from a task; returns the task.
 */
export async function detach(id: string, fileId: string) {
  id = current(id)
  const before = row(id)
  const file = (data().prepare('SELECT * FROM files WHERE id = ? AND task = ?').get(fileId, id) as import('./db.ts').FileRow | undefined)
  if (!file) throw new Error(t('That file is no longer there.'))
  const { list, account, source } = writerFor(before.list)
  if (source || !account) data().prepare('DELETE FROM files WHERE id = ?').run(fileId)
  if (source) {
    // One still being added is never added.
    const adding = waitingIn(list).find((w) => w.action.kind === 'attach' && w.action.file === fileId)
    if (adding) unwait(adding.seq)
    else await reaching(list, null, () => wait(list, { kind: 'detach', task: id, file: fileId, remote: file.remote, name: file.name, title: before.title }))
  } else if (account) {
    writeTodo(list, before, { detach: file.remote })
  }
  log.info('tasks: file taken away', { list: list.id })
  return task(id)
}

/**
 * A file, as `file` gives it, attached to the task `id` as a copy of its own.
 */
export const attachCopy = (id: string, f: Opened) => attach(id, { filename: f.name, contentType: f.type, content: f.content.toString('base64') })

/**
 * A task's file, to open or save: { name, type, content }, its bytes; null once it has gone.
 */
export async function file(fileId: string): Promise<Opened | null> {
  const found = (data().prepare('SELECT * FROM files WHERE id = ?').get(fileId) as import('./db.ts').FileRow | undefined)
  if (!found) return null
  const content = found.content ? Buffer.from(found.content) : null
  if (content) return { name: found.name, type: found.type, content }
  const before = row(found.task)
  const { list, account, source } = writerFor(before.list)
  if (!source?.download) return null
  return { name: found.name, type: found.type, content: Buffer.from(await source.download(account, list, { remote: (before.remote as string) }, (found.remote as string)), 'base64') }
}
