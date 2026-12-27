import type { Item } from './rss.ts'
import { data, inTransaction, type ItemRow } from './store.ts'
import { DAY_MS } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { FEEDS } from '../mail/listed.ts'
import type { To } from '../mail/outboxActions.ts'
import type { Moved } from '../api/mail.ts'

const READ_ITEMS_KEPT_FOR = 30 * DAY_MS

export type Saved = { added: number; edited: number }

export const NOTHING_SAVED: Saved = { added: 0, edited: 0 }

export const newestFirst = (items: Item[]) =>
  items.map((item, i) => ({ item, i })).sort((a, b) => (b.item.date && a.item.date ? b.item.date.localeCompare(a.item.date) : 0) || a.i - b.i).map((entry) => entry.item)

export function saveWithNewestUnread(feedId: string, items: Item[], unread: number) {
  const newest = new Set(newestFirst(items).slice(0, unread))
  saveItems(feedId, items, (item) => !newest.has(item))
}

function keyFinder(feedId: string) {
  const kept = data().prepare('SELECT link FROM items WHERE feed = ? AND key = ?')
  return (item: Item) => {
    if (!item.plain || !item.link) return item.key
    const alt = (item.alt as string)
    if (kept.get(feedId, alt)) return alt
    const existing = (kept.get(feedId, item.plain) as Pick<ItemRow, 'link'> | undefined)
    if (!existing) return item.key
    return existing.link === (item.link ?? null) ? item.plain : alt
  }
}

export function saveItems(feedId: string, items: Item[], read: (item: Item) => boolean = () => false): Saved {
  const db = data()
  const insert = db.prepare(
    `INSERT INTO items (feed, key, title, author, date, link, external, html, text, seen, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (feed, key) DO NOTHING`,
  )
  const change = db.prepare(
    `UPDATE items SET title = :title, author = :author, html = :html, link = :link, external = :external, version = version + 1,
       article = CASE WHEN link IS :link AND html IS :html THEN article END,
       article_checked = CASE WHEN link IS :link AND html IS :html THEN article_checked END,
       text = CASE WHEN link IS :link AND html IS :html AND article IS NOT NULL THEN text ELSE :text END
     WHERE feed = :feed AND key = :key AND forgotten = 0
       AND (title IS NOT :title OR author IS NOT :author OR html IS NOT :html OR link IS NOT :link OR external IS NOT :external)`,
  )
  const keyOf = keyFinder(feedId)
  const now = Date.now()
  const readAt = new Date(now).toISOString()
  const saved = { ...NOTHING_SAVED }
  newestFirst(items).reverse().forEach((listed, i) => {
    const item = { ...listed, key: keyOf(listed) }
    const seen = read(listed)
    const date = item.date ?? new Date(now + i).toISOString()
    const external = item.external ?? null
    const { changes } = insert.run(feedId, item.key, item.title, item.author, date, item.link, external, item.html, item.text, seen ? 1 : 0, seen ? readAt : null)
    if (changes && !seen) saved.added++
    else if (!changes) saved.edited += Number(change.run({ title: item.title, author: item.author, html: item.html, link: item.link, external, text: item.text, feed: feedId, key: item.key }).changes)
  })
  return saved
}

export function forgetOldRead(now = Date.now()) {
  data()
    .prepare("UPDATE items SET forgotten = 1, html = NULL, text = '', article = NULL WHERE forgotten = 0 AND seen = 1 AND starred = 0 AND coalesce(read_at, date) < ?")
    .run(new Date(now - READ_ITEMS_KEPT_FOR).toISOString())
}

export function markSeen(uids: (number | string)[], value: boolean, now = new Date()) {
  const update = data().prepare('UPDATE items SET seen = ?, read_at = CASE WHEN ? = 0 THEN NULL WHEN seen = 1 THEN read_at ELSE ? END WHERE uid = ?')
  inTransaction(() => uids.forEach((uid) => update.run(value ? 1 : 0, value ? 1 : 0, now.toISOString(), Number(uid))))
}

export function star(uids: (number | string)[], value: boolean) {
  const update = data().prepare('UPDATE items SET starred = ? WHERE uid = ?')
  inTransaction(() => uids.forEach((uid) => update.run(value ? 1 : 0, Number(uid))))
}

export function move(path: string, items: { uid: number; messageId?: string | null }[], to: To): Moved {
  if (to.role !== 'trash') throw new Error(t('Feed items can only be marked read or deleted.'))
  const update = data().prepare('UPDATE items SET forgotten = 1 WHERE uid = ?')
  inTransaction(() => items.forEach((item) => update.run(Number(item.uid))))
  return { accountId: FEEDS, from: 'trash', to: path, messages: items.map((item) => ({ was: item.uid, uid: item.uid, messageId: item.messageId ?? null })) }
}

export function restore({ messages }: Moved) {
  const update = data().prepare('UPDATE items SET forgotten = 0 WHERE uid = ?')
  inTransaction(() => messages.forEach((m) => update.run(Number(m.was))))
  return messages.map((m) => ({ was: m.was, uid: m.was }))
}
