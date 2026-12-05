import { gunzipSync } from 'node:zlib'
import { database } from './cacheDb.ts'
import type { TaskMail } from '../api/tasks.js'
import type { Said } from '../bookings/flightChanges.ts'
import type { SaidOfStays } from '../bookings/stayChanges.ts'
import type { SaidOfInvite } from '../calendar/inviteChanges.ts'
import { displayName } from '../text/addresses.ts'

export type Besides<S = Said> = S & { mail: TaskMail; address: string; sent: string }

const KEPT = {
  flights: ['booked', 'cancelled', 'codes', 'named'],
  stays: ['booked', 'cancelled'],
  invites: ['meeting', 'sequence', 'start', 'end', 'location', 'cancelled', 'repeat', 'lastEnds'],
} as const
type Table = keyof typeof KEPT

export const keepFlights = (accountId: string, messageId: string | null | undefined, sent: Date | string | null | undefined, said: Said) =>
  keep('flights', accountId, messageId, sent, said)

export const keepStays = (accountId: string, messageId: string | null | undefined, sent: Date | string | null | undefined, said: SaidOfStays) =>
  keep('stays', accountId, messageId, sent, said)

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
    ...columns.map((k) => (said[k] === undefined ? null : JSON.stringify(said[k]))),
  )
}

export type SentBetween = { from: string; to: string }

export const flightsBesides = (accountId: string, messageId: string, sent: SentBetween) => besides('flights', accountId, messageId, { sent }) as Besides[]

export const keptFlights = (accountId: string, sent: SentBetween) => besides('flights', accountId, null, { sent }) as Besides[]

export const staysBesides = (accountId: string, messageId: string) => besides('stays', accountId, messageId) as Besides<SaidOfStays>[]

export const invitesBesides = (accountId: string, messageId: string | null, meeting: string) => besides('invites', accountId, messageId, { meeting }) as Besides<SaidOfInvite>[]

export function meetingKept(accountId: string, messageId: string) {
  const row = database()?.prepare('SELECT meeting FROM invites WHERE account = ? AND message_id = ?').get(accountId, messageId) as { meeting: string } | undefined
  return row ? (JSON.parse(row.meeting) as string) : null
}

function besides(table: Table, accountId: string, messageId: string | null, { meeting, sent }: { meeting?: string; sent?: SentBetween } = {}) {
  const db = database()
  if (!db) return []
  const ofMeeting = meeting === undefined ? [] : [['f.meeting = ?', JSON.stringify(meeting)]]
  const sentBetween = sent ? [['f.sent >= ?', sent.from], ['f.sent <= ?', sent.to]] : []
  const narrowed = [...ofMeeting, ...sentBetween]
  return (
    db
      .prepare(
        `SELECT f.*, m.subject, m.sender FROM ${table} f
       JOIN messages m ON m.rowid = (SELECT rowid FROM messages WHERE account = f.account AND message_id = f.message_id LIMIT 1)
       WHERE f.account = ? AND f.message_id IS NOT ? ${narrowed.map(([clause]) => `AND ${clause}`).join(' ')} ORDER BY f.sent`,
      )
      .all(accountId, messageId, ...narrowed.map(([, value]) => value)) as Record<string, string>[]
  ).map((r) => {
    const from = JSON.parse(r.sender)
    return {
      mail: { messageId: r.message_id, accountId, subject: r.subject, from: displayName(from ?? {}) || null, date: r.sent },
      address: from?.address ?? '',
      sent: r.sent,
      ...Object.fromEntries(KEPT[table].map((k) => [k, r[k] == null ? undefined : JSON.parse(r[k])])),
    }
  })
}

export const keptStays = (accountId: string) => besides('stays', accountId, null) as Besides<SaidOfStays>[]

export const unreadFlights = (accountId: string, phrases: string[]) => unread('flights', accountId, phrases)

export const unreadStays = (accountId: string, phrases: string[]) => unread('stays', accountId, phrases)

const UNREAD_MOST = 30

function unread(table: Table, accountId: string, phrases: string[]) {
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
      .all(match, accountId, accountId, UNREAD_MOST) as Unread[]
  ).map((r) => {
    const html = r.html?.length ? gunzipSync(r.html).toString('utf8') : /^\s*</.test(r.body ?? '') ? r.body : null
    return { messageId: r.message_id, date: r.date, subject: r.subject, sender: JSON.parse(r.sender).name ?? null, html, text: html ? '' : r.body }
  })
}

const iso = (date: Date | string | null | undefined) => new Date(date ?? Date.now()).toISOString()
