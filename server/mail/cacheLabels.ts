import { database, inTransaction } from './cacheDb.ts'
import type { MessageRow } from './cachePages.ts'

type Conversation = { threadId?: string | null; ids?: string[] }

const sortedLabels = (labels: Iterable<string>) => JSON.stringify([...labels].sort())

export function putLabels(accountId: string, path: string, labels: Map<number, string[]>) {
  const db = database()
  if (!db || !labels.size) return 0
  const set = db.prepare('UPDATE messages SET labels = ? WHERE account = ? AND folder = ? AND uid = ? AND labels IS NOT ?')
  return inTransaction(() => {
    let changed = 0
    for (const [uid, list] of labels) changed += Number(set.run(JSON.stringify(list), accountId, path, uid, JSON.stringify(list)).changes)
    return changed
  })
}

export function putLabelsById(accountId: string, labels: Map<string, string[]>, path?: string) {
  const db = database()
  if (!db) return 0
  const rows = db.prepare('SELECT rowid, message_id, labels FROM messages WHERE account = ? AND (? IS NULL OR folder = ?)')
  const set = db.prepare('UPDATE messages SET labels = ? WHERE rowid = ?')
  return inTransaction(() => {
    let changed = 0
    for (const row of rows.all(accountId, path ?? null, path ?? null) as { rowid: number; message_id: string | null; labels: string | null }[]) {
      const now = JSON.stringify((row.message_id && labels.get(row.message_id)) || [])
      if (now !== (row.labels ?? '[]')) changed += Number(set.run(now, row.rowid).changes)
    }
    return changed
  })
}

export function renameLabel(accountId: string, from: string, to: string | null) {
  const db = database()
  if (!db) return
  const rows = db.prepare('SELECT rowid, labels FROM messages WHERE account = ? AND EXISTS (SELECT 1 FROM json_each(messages.labels) WHERE value = ?)')
  const set = db.prepare('UPDATE messages SET labels = ? WHERE rowid = ?')
  inTransaction(() => {
    for (const row of rows.all(accountId, from) as { rowid: number; labels: string }[]) {
      const now = new Set((JSON.parse(row.labels) as string[]).filter((l) => l !== from))
      if (to) now.add(to)
      set.run(sortedLabels(now), row.rowid)
    }
  })
}

const conversationRows = (accountId: string, { threadId = null, ids = [] }: Conversation) =>
  database()!
    .prepare('SELECT rowid, folder, labels FROM messages WHERE account = ? AND (thread_id = ? OR message_id IN (SELECT value FROM json_each(?)))')
    .all(accountId, threadId, JSON.stringify(ids)) as (Pick<MessageRow, 'folder' | 'labels'> & { rowid: number })[]

export function leaveLabelFolders(accountId: string, conversations: Conversation[], paths: string[]) {
  const db = database()
  if (!db || !paths.length) return
  const drop = db.prepare('DELETE FROM messages WHERE rowid = ?')
  inTransaction(() => {
    for (const conversation of conversations) for (const row of conversationRows(accountId, conversation)) if (paths.includes(row.folder)) drop.run(row.rowid)
  })
}

export function label(accountId: string, conversations: Conversation[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }) {
  const db = database()
  if (!db || !conversations.length) return
  const set = db.prepare('UPDATE messages SET labels = ? WHERE rowid = ?')
  inTransaction(() => {
    for (const conversation of conversations) {
      for (const row of conversationRows(accountId, conversation)) {
        const now: Set<string> = new Set(JSON.parse(row.labels ?? '[]'))
        add.forEach((l) => now.add(l))
        remove.forEach((l) => now.delete(l))
        set.run(sortedLabels(now), row.rowid)
      }
    }
  })
}
