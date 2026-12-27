import { fromMail } from '../contacts/saved-names.ts'
import { listedId, withFiles } from './listed.ts'
import type { Summary } from '../api/mail.ts'
import type { Person } from '../api/person.ts'

export type File = { name: string; size: number; type: string }

export type MessageRow = {
  rowid?: number; account: string; folder: string; uid: number; message_id: string | null; thread_id: string | null
  parents: string; sender: string; recipients: string; from_text: string; to_text: string; cc_text: string; bcc_text: string
  people: string; subject: string; date: string; seen: number; starred: number; draft: number; answered: number
  forwarded: number; bulk: number; attachment: number; snippet: string; body: string | null; headers: Uint8Array | null; files: string | null
  labels: string | null; html: Uint8Array | null; zone: string | null; action: string | null; images: number | null
  reply_to: string | null; source: string | null; source_bytes: number | null; file_text: string | null; email_id: string | null; origin: string | null
  meeting: number | null; list: string | null
}

export type Summarised = {
  uid: number; messageId?: string | null; threadId?: string | null; parents?: string[]; from: Person; to?: Person[]
  cc?: Person[]; bcc?: Person[]; replyTo?: Person[]; subject?: string; date: string; seen?: boolean; starred?: boolean
  draft?: boolean; answered?: boolean; forwarded?: boolean; bulk?: boolean; attachment?: boolean; snippet?: string
  body?: string | null; files?: File[] | null; labels?: string[] | null; zone?: string | null; emailId?: string | null
  origin?: Person | null; meeting?: boolean; list?: string
}

const recipientsText = (list: { name?: string; address?: string }[] = []) =>
  list.map((p) => [p.name, p.address && `<${p.address}>`].filter(Boolean).join(' ')).filter(Boolean).join(', ')

export function recipientsOf(text: string) {
  return text
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .split(/(?<=>)\s*,\s*/)
    .flatMap((entry) => {
      const found = entry.match(/^([^<>]*)<([^<>\s]+@[^<>\s]+)>$/)
      return found ? [{ name: found[1].trim(), address: found[2].toLowerCase() }] : []
    })
}

export function peopleColumns({ from, to = [], cc, bcc }: { from?: Person; to?: Person[]; cc?: Person[]; bcc?: Person[] }) {
  const texts = { from_text: recipientsText([from ?? {}]), to_text: recipientsText(to), cc_text: recipientsText(cc), bcc_text: recipientsText(bcc) }
  return { sender: JSON.stringify(from ?? {}), recipients: JSON.stringify(to), ...texts, people: Object.values(texts).filter(Boolean).join(', ') }
}

const jsonOrNull = (value: unknown) => (value ? JSON.stringify(value) : null)

export const columnsOf = (m: Summarised) => ({
  message_id: m.messageId ?? null,
  thread_id: m.threadId ?? null,
  parents: JSON.stringify(m.parents ?? []),
  ...peopleColumns(m),
  subject: m.subject ?? '',
  date: m.date,
  seen: Number(m.seen ?? false),
  starred: Number(m.starred ?? false),
  draft: Number(m.draft ?? false),
  answered: Number(m.answered ?? false),
  forwarded: Number(m.forwarded ?? false),
  bulk: Number(m.bulk ?? false),
  attachment: Number(m.attachment ?? false),
  snippet: m.snippet ?? '',
  body: m.body ?? null,
  files: jsonOrNull(m.files),
  labels: jsonOrNull(m.labels),
  zone: m.zone ?? null,
  reply_to: jsonOrNull(m.replyTo),
  email_id: m.emailId === undefined ? null : (m.emailId ?? ''),
  origin: jsonOrNull(m.origin),
  meeting: m.meeting === undefined ? null : Number(m.meeting),
  list: m.list ?? '',
})

export function summary(row: MessageRow): Summary {
  return {
    id: listedId({ accountId: row.account, folder: row.folder, uid: row.uid }),
    accountId: row.account,
    folder: row.folder,
    uid: row.uid,
    messageId: row.message_id,
    parents: JSON.parse(row.parents),
    threadId: row.thread_id,
    from: fromMail(JSON.parse(row.sender)),
    to: JSON.parse(row.recipients).map(fromMail),
    subject: row.subject,
    date: row.date,
    woke: null,
    seen: Boolean(row.seen),
    starred: Boolean(row.starred),
    draft: Boolean(row.draft),
    answered: Boolean(row.answered),
    forwarded: Boolean(row.forwarded),
    bulk: Boolean(row.bulk),
    ...(row.labels != null && { labels: JSON.parse(row.labels) }),
    snippet: row.snippet,
    ...withFiles(row.files ? JSON.parse(row.files) : []),
    ...(row.origin && { origin: JSON.parse(row.origin) }),
    ...(row.action && { action: JSON.parse(row.action) }),
  }
}
