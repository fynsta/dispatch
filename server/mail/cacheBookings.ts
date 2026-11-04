// Flight and stay bookings each message contains (booked and cancelled; for flights also booking codes and named
// flights), as parsed by flights.ts and hotels.ts, and the meeting an invitation sets, stored alongside the cache. Lets
// a message's card show what became of them (flightChanges.ts, stayChanges.ts, inviteChanges.ts). cache.ts owns the
// database; a message no longer cached contributes nothing.
import { gunzipSync } from 'node:zlib'
import { database } from './cacheDb.ts'
import type { Flight, Hotel } from '../api/mail.js'
import type { TaskMail } from '../api/tasks.js'

/** Flight data in a message: flights booked, flights cancelled (number, plus departure day if given), booking codes, and flights mentioned by number only. */
export type Said = { booked: Flight[]; cancelled: { airline: string; number: string; departs: string | null }[]; codes: string[]; named: string[] }

/** Stay data in a message: stays booked and cancelled. */
export type SaidOfStays = { booked: Hotel[]; cancelled: Hotel[] }

/**
 * The meeting an invitation (or its cancellation) sets: the meeting by UID and occurrence, the organizer's number for
 * this version (SEQUENCE), its time and place, and whether it is called off.
 */
export type SaidOfInvite = { meeting: string; sequence: number; start: string; end: string | null; location: string; cancelled: boolean }

/** Another message's data plus a link to it (`mail`), its sender address and its send time. */
export type Besides<S = Said> = S & { mail: TaskMail; address: string; sent: string }

// Columns of each table besides the send time; each holds JSON.
const KEPT = {
  flights: ['booked', 'cancelled', 'codes', 'named'],
  stays: ['booked', 'cancelled'],
  invites: ['meeting', 'sequence', 'start', 'end', 'location', 'cancelled'],
} as const
type Table = keyof typeof KEPT

/** Stores the flight data (`booked`, `cancelled`, `codes`, `named`) of the message `messageId`, sent at `sent`. */
export const keepFlights = (accountId: string, messageId: string | null | undefined, sent: Date | string | null | undefined, said: Said) =>
  keep('flights', accountId, messageId, sent, said)

/** Stores the stay data (`booked`, `cancelled`) of the message `messageId`, sent at `sent`. */
export const keepStays = (accountId: string, messageId: string | null | undefined, sent: Date | string | null | undefined, said: SaidOfStays) =>
  keep('stays', accountId, messageId, sent, said)

/** Stores the meeting the invitation or cancellation `messageId`, sent at `sent`, sets. */
export const keepInvite = (accountId: string, messageId: string | null | undefined, sent: Date | string | null | undefined, said: SaidOfInvite) =>
  keep('invites', accountId, messageId, sent, said)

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

/** Flight data of the other stored messages, oldest first: link (`mail`, a TaskMail), sender address, send time, and what each books, cancels, codes and names. */
export const flightsBesides = (accountId: string, messageId: string) => besides('flights', accountId, messageId) as Besides[]

/** Flight data of all stored messages, in the shape of flightsBesides. */
export const keptFlights = (accountId: string) => besides('flights', accountId, null) as Besides[]

/** Stay data of the other stored messages, oldest first, in the shape of flightsBesides. */
export const staysBesides = (accountId: string, messageId: string) => besides('stays', accountId, messageId) as Besides<SaidOfStays>[]

/** The other stored mail about the meeting `meeting`, oldest first, in the shape of flightsBesides. */
export const invitesBesides = (accountId: string, messageId: string, meeting: string) => besides('invites', accountId, messageId, meeting) as Besides<SaidOfInvite>[]

/** The stored data of the other messages, oldest first; for invites, those about `meeting` alone. */
function besides(table: Table, accountId: string, messageId: string | null, meeting?: string) {
  const db = database()
  if (!db) return []
  return (
    db
      .prepare(
        `SELECT f.*, m.subject, m.sender FROM ${table} f
       JOIN messages m ON m.rowid = (SELECT rowid FROM messages WHERE account = f.account AND message_id = f.message_id LIMIT 1)
       WHERE f.account = ? AND f.message_id IS NOT ? ${meeting === undefined ? '' : 'AND f.meeting = ?'} ORDER BY f.sent`,
      )
      .all(accountId, messageId, ...(meeting === undefined ? [] : [JSON.stringify(meeting)])) as Record<string, string>[]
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
 * Up to `most` cached messages, newest first, that mention one of the flight `numbers` ("QR124", written "QR124" or
 * "QR 124"), have no stored flight data yet and have text or HTML cached: { messageId, date, subject, html, text }.
 */
export function unreadAbout(accountId: string, numbers: string[], most = 30) {
  const phrases = numbers.flatMap((n) => {
    const [, airline, digits] = n.toLowerCase().match(/^(\w\w)(\d+)$/) as RegExpMatchArray
    return [`${airline}${digits}`, `${airline} ${digits}`]
  })
  return unread('flights', accountId, phrases, most)
}

/** Like unreadAbout, for messages mentioning one of the booking numbers `references` that have no stored stay data yet. */
export const unreadStays = (accountId: string, references: string[], most = 30) => unread('stays', accountId, references, most)

function unread(table: Table, accountId: string, phrases: string[], most: number) {
  const db = database()
  if (!db || !phrases.length) return []
  const match = phrases.map((p) => `"${p.replace(/"/g, '')}"`).join(' OR ')
  type Unread = { message_id: string; date: string; subject: string | null; sender: string; body: string | null; html: Uint8Array | null }
  return (
    db
      .prepare(
        `SELECT m.message_id, m.date, m.subject, m.sender, m.body, m.html FROM text JOIN messages m ON m.rowid = text.rowid
       WHERE text MATCH ? AND m.account = ? AND m.message_id IS NOT NULL AND (m.body IS NOT NULL OR length(m.html) > 0)
       AND m.message_id NOT IN (SELECT message_id FROM ${table} WHERE account = ?)
       GROUP BY m.message_id ORDER BY m.date DESC LIMIT ?`,
      )
      .all(match, accountId, accountId, most) as Unread[]
  ).map((r) => {
    const html = r.html?.length ? gunzipSync(r.html).toString('utf8') : /^\s*</.test(r.body ?? '') ? r.body : null
    return { messageId: r.message_id, date: r.date, subject: r.subject, sender: JSON.parse(r.sender).name ?? null, html, text: html ? '' : r.body }
  })
}

const iso = (date: Date | string | null | undefined) => new Date(date ?? Date.now()).toISOString()
