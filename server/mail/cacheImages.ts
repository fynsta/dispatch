import { gunzipSync } from 'node:zlib'
import { decodedUri } from '../net/hosts.ts'
import { counted, database, inTransaction } from './cacheDb.ts'
import { share } from './cacheGmail.ts'

export type Image = { cid: string; type: string; data: Uint8Array }

export function wantingImages(accountId: string, path: string, since: string, limit: number) {
  const rows = database()
    ?.prepare('SELECT uid, html FROM messages WHERE account = ? AND folder = ? AND images IS NULL AND length(html) > 0 AND date >= ? ORDER BY date DESC LIMIT ?')
    .all(accountId, path, since, limit) as { uid: number; html: Uint8Array }[] | undefined
  return (rows ?? []).map(({ uid, html }) => ({ uid, html: gunzipSync(html).toString('utf8') }))
}

export const imageBytes = () => counted(database()?.prepare('SELECT coalesce(sum(length(data)), 0) AS n FROM images').get())

export function putImages(accountId: string, path: string, images: Map<number, Image[]>) {
  const db = database()
  if (!db || !images.size) return
  const find = db.prepare('SELECT rowid FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const clear = db.prepare('DELETE FROM images WHERE message = ?')
  const add = db.prepare('INSERT OR REPLACE INTO images (message, cid, type, data) VALUES (?, ?, ?, ?)')
  const done = db.prepare('UPDATE messages SET images = 1 WHERE rowid = ?')
  inTransaction(() => {
    images.forEach((list, uid) => {
      const row = find.get(accountId, path, uid)
      if (!row) return
      clear.run(row.rowid)
      for (const { cid, type, data } of list) add.run(row.rowid, cid, type, data)
      done.run(row.rowid)
    })
    share(accountId, path, [...images.keys()])
  })
}

export function withImages(html: string, rowid: number) {
  const kept = database()!.prepare('SELECT cid, type, data FROM images WHERE message = ?').all(rowid) as Image[]
  if (!kept.length) return html
  const images = new Map(kept.map((image) => [image.cid, image]))
  return html.replace(/cid:([^"'\s)>]+)/gi, (all, cid) => {
    const image = images.get(decodedUri(cid).toLowerCase())
    return image ? `data:${image.type};base64,${Buffer.from(image.data).toString('base64')}` : all
  })
}
