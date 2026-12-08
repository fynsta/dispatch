import type { DatabaseSync } from 'node:sqlite'
import type { Person } from '../api/mail.js'
import { database, inTransaction } from './cacheDb.ts'
import { recipientsOf } from './cacheReading.ts'
import { SAME_MAIL_MS, mailAnswered } from './quotedmail.ts'
import { bareSubject, replySubject } from './subjects.ts'
import { addressKey } from '../text/addresses.ts'

export type UnlinkedReply = { rowid: number; sender: string; subject: string; date: string }

type Candidate = { message_id: string; sender: string; recipients: string; cc_text: string; subject: string }

const addressOf = (person: Person) => addressKey(person.address)

const participants = (m: Pick<Candidate, 'sender' | 'recipients' | 'cc_text'>) =>
  new Set([JSON.parse(m.sender) as Person, ...(JSON.parse(m.recipients) as Person[]), ...recipientsOf(m.cc_text)].map(addressOf))

const shiftedBy = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString()

export function replyLinker(db: DatabaseSync) {
  const sentAround = db.prepare(
    `SELECT message_id, sender, recipients, cc_text, subject FROM messages
     WHERE account = ? AND lower(json_extract(sender, '$.address')) = ? AND date BETWEEN ? AND ? AND message_id IS NOT NULL`,
  )
  const setParent = db.prepare('UPDATE messages SET parents = ? WHERE rowid = ?')
  const addRef = db.prepare('INSERT INTO refs (message, account, ref) VALUES (?, ?, ?)')
  const parentOf = (accountId: string, reply: UnlinkedReply, body: string) => {
    if (!replySubject(reply.subject)) return null
    const answered = mailAnswered(body, new Date(reply.date))
    if (!answered) return null
    const replier = addressOf(JSON.parse(reply.sender))
    const candidates = sentAround.all(accountId, answered.address, shiftedBy(answered.sent, -SAME_MAIL_MS), shiftedBy(answered.sent, SAME_MAIL_MS)) as Candidate[]
    return candidates.find((m) => bareSubject(m.subject) === bareSubject(reply.subject) && participants(m).has(replier))?.message_id ?? null
  }
  return (accountId: string, reply: UnlinkedReply, body: string) => {
    const parent = parentOf(accountId, reply, body)
    if (!parent) return
    setParent.run(JSON.stringify([parent]), reply.rowid)
    addRef.run(reply.rowid, accountId, parent)
  }
}

export function linkRepliesByQuote(accountId: string, path: string, bodies: Map<number, string>) {
  const db = database()
  if (!db) return
  const unlinked = db.prepare(`SELECT rowid, sender, subject, date FROM messages WHERE account = ? AND folder = ? AND uid = ? AND parents = '[]'`)
  const link = replyLinker(db)
  inTransaction(() => {
    bodies.forEach((body, uid) => {
      const reply = unlinked.get(accountId, path, uid) as UnlinkedReply | undefined
      if (reply) link(accountId, reply, body)
    })
  })
}
