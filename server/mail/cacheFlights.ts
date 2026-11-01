// What each message says of flights, kept with the copy of mail: those it books and those it cancels, the booking codes it
// gives and the flights it names, as flights.ts reads them, so that a message's card can say what became of its flights
// and what they were before (flightChanges.ts). cache.ts holds the database; a message the copy no longer has says nothing.
import { gunzipSync } from 'node:zlib'
import { database } from './cacheDb.ts'

type Flight = import('../api/mail.js').Flight
type TaskMail = import('../api/tasks.js').TaskMail

/**
 * What a message says of flights: those it books, those it cancels (by number, and the day where it gives one), the
 * booking codes it gives and the flights it names by number alone.
 */
export type Said = { booked: Flight[]; cancelled: { airline: string; number: string; departs: string | null }[]; codes: string[]; named: string[] }

/**
 * What another message says of flights, as a card that opens it shows it (`mail`), with the address it is from and when
 * it was sent.
 */
export type Besides = Said & { mail: TaskMail; address: string; sent: string }

type Row = { message_id: string; sent: string; subject: string | null; sender: string; booked: string; cancelled: string; codes: string; named: string }

/**
 * Keeps what the message `messageId`, sent at `sent`, says of flights: `booked`, `cancelled`, `codes` and `named`.
 */
export function keepFlights(accountId: string, messageId: string | null | undefined, sent: Date | string | null | undefined, { booked, cancelled, codes, named }: Said) {
  const db = database()
  if (!db || !messageId) return
  db.prepare('INSERT OR REPLACE INTO flights (account, message_id, sent, booked, cancelled, codes, named) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    accountId,
    messageId,
    iso(sent),
    JSON.stringify(booked),
    JSON.stringify(cancelled),
    JSON.stringify(codes),
    JSON.stringify(named),
  )
}

/**
 * What the other messages say of flights, oldest first: each as a card that opens it shows it (`mail`, a TaskMail), the
 * address it is from, when it was sent, and what it books, cancels, gives as codes and names.
 */
export function flightsBesides(accountId: string, messageId: string): Besides[] {
  const db = database()
  if (!db) return []
  return (
    db
      .prepare(
        `SELECT f.*, m.subject, m.sender FROM flights f
       JOIN messages m ON m.rowid = (SELECT rowid FROM messages WHERE account = f.account AND message_id = f.message_id LIMIT 1)
       WHERE f.account = ? AND f.message_id != ? ORDER BY f.sent`,
      )
      .all(accountId, messageId) as Row[]
  ).map((r) => {
    const from = JSON.parse(r.sender)
    return {
      mail: { messageId: r.message_id, accountId, subject: r.subject, from: from?.name || from?.address || null, date: r.sent },
      address: from?.address ?? '',
      sent: r.sent,
      booked: JSON.parse(r.booked),
      cancelled: JSON.parse(r.cancelled),
      codes: JSON.parse(r.codes),
      named: JSON.parse(r.named),
    }
  })
}

/**
 * Up to `most` messages that name one of the flights `numbers` ("QR124"), as "QR124" or "QR 124", whose flights aren't kept
 * yet and whose text or HTML the copy has, newest first: { messageId, date, subject, html, text }.
 */
export function unreadAbout(accountId: string, numbers: string[], most = 30) {
  const db = database()
  if (!db || !numbers.length) return []
  const match = numbers
    .flatMap((n) => {
      const [, airline, digits] = n.toLowerCase().match(/^(\w\w)(\d+)$/) as RegExpMatchArray
      return [`"${airline}${digits}"`, `"${airline} ${digits}"`]
    })
    .join(' OR ')
  type Unread = { message_id: string; date: string; subject: string | null; body: string | null; html: Uint8Array | null }
  return (
    db
      .prepare(
        `SELECT m.message_id, m.date, m.subject, m.body, m.html FROM text JOIN messages m ON m.rowid = text.rowid
       WHERE text MATCH ? AND m.account = ? AND m.message_id IS NOT NULL AND (m.body IS NOT NULL OR length(m.html) > 0)
       AND m.message_id NOT IN (SELECT message_id FROM flights WHERE account = ?)
       GROUP BY m.message_id ORDER BY m.date DESC LIMIT ?`,
      )
      .all(match, accountId, accountId, most) as Unread[]
  ).map((r) => {
    const html = r.html?.length ? gunzipSync(r.html).toString('utf8') : /^\s*</.test(r.body ?? '') ? r.body : null
    return { messageId: r.message_id, date: r.date, subject: r.subject, html, text: html ? '' : r.body }
  })
}

const iso = (date: Date | string | null | undefined) => new Date(date ?? Date.now()).toISOString()
