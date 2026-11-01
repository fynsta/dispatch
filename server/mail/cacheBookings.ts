// What each message says of flights and of stays, kept with the copy of mail: those it books and those it cancels, and for
// flights the booking codes it gives and the flights it names, as flights.ts and hotels.ts read them, so that a message's
// card can say what became of them (flightChanges.ts, stayChanges.ts). cache.ts holds the database; a message the copy no
// longer has says nothing.
import { gunzipSync } from 'node:zlib'
import { database } from './cacheDb.ts'

type Flight = import('../api/mail.js').Flight
type Hotel = import('../api/mail.js').Hotel
type TaskMail = import('../api/tasks.js').TaskMail

/**
 * What a message says of flights: those it books, those it cancels (by number, and the day where it gives one), the
 * booking codes it gives and the flights it names by number alone.
 */
export type Said = { booked: Flight[]; cancelled: { airline: string; number: string; departs: string | null }[]; codes: string[]; named: string[] }

/** What a message says of stays: those it books and those it cancels. */
export type SaidOfStays = { booked: Hotel[]; cancelled: Hotel[] }

/**
 * What another message says, as a card that opens it shows it (`mail`), with the address it is from and when it was sent.
 */
export type Besides<S = Said> = S & { mail: TaskMail; address: string; sent: string }

// What each table keeps of a message, besides when it was sent, each as JSON.
const KEPT = { flights: ['booked', 'cancelled', 'codes', 'named'], stays: ['booked', 'cancelled'] } as const
type Table = keyof typeof KEPT

/** Keeps what the message `messageId`, sent at `sent`, says of flights: `booked`, `cancelled`, `codes` and `named`. */
export const keepFlights = (accountId: string, messageId: string | null | undefined, sent: Date | string | null | undefined, said: Said) =>
  keep('flights', accountId, messageId, sent, said)

/** Keeps what the message `messageId`, sent at `sent`, says of stays: `booked` and `cancelled`. */
export const keepStays = (accountId: string, messageId: string | null | undefined, sent: Date | string | null | undefined, said: SaidOfStays) =>
  keep('stays', accountId, messageId, sent, said)

function keep(table: Table, accountId: string, messageId: string | null | undefined, sent: Date | string | null | undefined, said: Record<string, unknown>) {
  const db = database()
  if (!db || !messageId) return
  const columns = KEPT[table]
  db.prepare(`INSERT OR REPLACE INTO ${table} (account, message_id, sent, ${columns.join(', ')}) VALUES (?, ?, ?, ${columns.map(() => '?').join(', ')})`).run(
    accountId,
    messageId,
    iso(sent),
    ...columns.map((k) => JSON.stringify(said[k])),
  )
}

/**
 * What the other messages say of flights, oldest first: each as a card that opens it shows it (`mail`, a TaskMail), the
 * address it is from, when it was sent, and what it books, cancels, gives as codes and names.
 */
export const flightsBesides = (accountId: string, messageId: string) => besides('flights', accountId, messageId) as Besides[]

/** What the other messages say of stays, oldest first, as flightsBesides gives flights: what each books and cancels. */
export const staysBesides = (accountId: string, messageId: string) => besides('stays', accountId, messageId) as Besides<SaidOfStays>[]

function besides(table: Table, accountId: string, messageId: string) {
  const db = database()
  if (!db) return []
  return (
    db
      .prepare(
        `SELECT f.*, m.subject, m.sender FROM ${table} f
       JOIN messages m ON m.rowid = (SELECT rowid FROM messages WHERE account = f.account AND message_id = f.message_id LIMIT 1)
       WHERE f.account = ? AND f.message_id != ? ORDER BY f.sent`,
      )
      .all(accountId, messageId) as Record<string, string>[]
  ).map((r) => {
    const from = JSON.parse(r.sender)
    return {
      mail: { messageId: r.message_id, accountId, subject: r.subject, from: from?.name || from?.address || null, date: r.sent },
      address: from?.address ?? '',
      sent: r.sent,
      ...Object.fromEntries(KEPT[table].map((k) => [k, JSON.parse(r[k])])),
    }
  })
}

/**
 * Up to `most` messages that name one of the flights `numbers` ("QR124"), as "QR124" or "QR 124", whose flights aren't kept
 * yet and whose text or HTML the copy has, newest first: { messageId, date, subject, html, text }.
 */
export function unreadAbout(accountId: string, numbers: string[], most = 30) {
  const phrases = numbers.flatMap((n) => {
    const [, airline, digits] = n.toLowerCase().match(/^(\w\w)(\d+)$/) as RegExpMatchArray
    return [`${airline}${digits}`, `${airline} ${digits}`]
  })
  return unread('flights', accountId, phrases, most)
}

/** Up to `most` messages that give one of the booking numbers `references`, whose stays aren't kept yet, as unreadAbout. */
export const unreadStays = (accountId: string, references: string[], most = 30) => unread('stays', accountId, references, most)

function unread(table: Table, accountId: string, phrases: string[], most: number) {
  const db = database()
  if (!db || !phrases.length) return []
  const match = phrases.map((p) => `"${p.replace(/"/g, '')}"`).join(' OR ')
  type Unread = { message_id: string; date: string; subject: string | null; body: string | null; html: Uint8Array | null }
  return (
    db
      .prepare(
        `SELECT m.message_id, m.date, m.subject, m.body, m.html FROM text JOIN messages m ON m.rowid = text.rowid
       WHERE text MATCH ? AND m.account = ? AND m.message_id IS NOT NULL AND (m.body IS NOT NULL OR length(m.html) > 0)
       AND m.message_id NOT IN (SELECT message_id FROM ${table} WHERE account = ?)
       GROUP BY m.message_id ORDER BY m.date DESC LIMIT ?`,
      )
      .all(match, accountId, accountId, most) as Unread[]
  ).map((r) => {
    const html = r.html?.length ? gunzipSync(r.html).toString('utf8') : /^\s*</.test(r.body ?? '') ? r.body : null
    return { messageId: r.message_id, date: r.date, subject: r.subject, html, text: html ? '' : r.body }
  })
}

const iso = (date: Date | string | null | undefined) => new Date(date ?? Date.now()).toISOString()
