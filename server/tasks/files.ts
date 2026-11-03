// A task's files (see FILES in db.ts): adding, removing and fetching them.
import { randomUUID } from 'node:crypto'
import * as log from '../log.ts'
import { t } from '../words.ts'
import { data, row, type FileRow } from './db.ts'
import { task } from './reading.ts'
import { writerFor } from './sources.ts'
import { current, reaching, unwait, wait, waitingIn, writeTodo } from './waiting.ts'
import type { TaskUpload } from '../api/tasks.js'

/** Largest file in bytes; a source may allow less. */
export const LARGEST = 25_000_000

const megabytes = (bytes: number) => `${Math.round(bytes / 100_000) / 10} MB`

export type Opened = { name: string; type: string; content: Buffer }

/**
 * Adds a file ({ filename, contentType, content as base64 }) to a task and returns the task. Local tasks store it in
 * the database, CalDAV as an ATTACH line, To Do as a file attachment. Google and Reminders keep no files and throw.
 */
export async function attach(id: string, given: TaskUpload) {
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
  // Stored locally; for source lists, also queued as an attach until the server has it (see waiting.ts).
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

export async function detach(id: string, fileId: string) {
  id = current(id)
  const before = row(id)
  const file = (data().prepare('SELECT * FROM files WHERE id = ? AND task = ?').get(fileId, id) as FileRow | undefined)
  if (!file) throw new Error(t('That file is no longer there.'))
  const { list, account, source } = writerFor(before.list)
  if (source || !account) data().prepare('DELETE FROM files WHERE id = ?').run(fileId)
  if (source) {
    // An attach still queued is cancelled instead of being sent.
    const adding = waitingIn(list).find((w) => w.action.kind === 'attach' && w.action.file === fileId)
    if (adding) unwait(adding.seq)
    else await reaching(list, null, () => wait(list, { kind: 'detach', task: id, file: fileId, remote: file.remote, name: file.name, title: before.title }))
  } else if (account) {
    writeTodo(list, before, { detach: file.remote })
  }
  log.info('tasks: file taken away', { list: list.id })
  return task(id)
}

/** Attaches a copy of an opened file to the task. */
export const attachCopy = (id: string, file: Opened) => attach(id, { filename: file.name, contentType: file.type, content: file.content.toString('base64') })

/** A task's file with its bytes, downloading it when not stored locally; null when it is gone. */
export async function file(fileId: string): Promise<Opened | null> {
  const found = (data().prepare('SELECT * FROM files WHERE id = ?').get(fileId) as FileRow | undefined)
  if (!found) return null
  const content = found.content ? Buffer.from(found.content) : null
  if (content) return { name: found.name, type: found.type, content }
  const before = row(found.task)
  const { list, account, source } = writerFor(before.list)
  if (!source?.download) return null
  return { name: found.name, type: found.type, content: Buffer.from(await source.download(account, list, { remote: (before.remote as string) }, (found.remote as string)), 'base64') }
}
