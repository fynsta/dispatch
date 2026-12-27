import { quotedMails, sentAt, type QuotedMail } from '../../../server/mail/quotedmail.ts'
import { answeringMissing } from '../../../server/mail/answering.ts'
import type { Message, Summary } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

export type QuotedSummary = Summary & { quoted: { in: Summary; index: number; date: string | null; cc: Person[] } }

export const isQuoted = (m: Summary): m is QuotedSummary => 'quoted' in m

const read = new WeakMap<Message, QuotedMail[]>()

function mailsIn(reply: Summary, message: Message): QuotedMail[] {
  if (!read.has(message)) {
    const mails = quotedMails(documentOf(message), reply.subject, new Date(reply.date), message.attachments.length > 0)
    read.set(message, message.html ? mails : mails.map((mail) => ({ ...mail, html: '', text: unquoted(mail.text) })))
  }
  return read.get(message)!
}

function documentOf(message: Message): Document {
  if (message.html) return new DOMParser().parseFromString(message.html, 'text/html')
  const document = window.document.implementation.createHTMLDocument('')
  const lines = document.body.appendChild(document.createElement('div'))
  message.text.split('\n').forEach((line, i) => lines.append(...(i ? [document.createElement('br')] : []), line))
  return document
}

const unquoted = (text: string) => (text.split('\n').every((line) => !line.trim() || line.startsWith('>')) ? text.replace(/^> ?/gm, '') : text)

const isQuotedMail = (m: Summary, mail: QuotedMail) =>
  Boolean(mail.sent && mail.from.address && m.from.address?.toLowerCase() === mail.from.address.toLowerCase() && sentAt(mail.sent, m.date))

const holds = (list: Summary[], mail: QuotedMail, messageId: string | null) => list.some((m) => (messageId && m.messageId === messageId) || isQuotedMail(m, mail))

const quotedIdOf = (reply: Summary, index: number) => (reply.parents.length ? reply.parents.at(-1 - index) : null)

function quotedSummary(reply: Summary, mail: QuotedMail, index: number, messageId: string | null, date: number): QuotedSummary {
  return {
    ...reply,
    id: `${reply.id}/quoted/${index}`,
    messageId,
    parents: reply.parents.slice(0, -1 - index),
    from: mail.from,
    to: mail.to,
    subject: mail.subject || reply.subject,
    date: new Date(date).toISOString(),
    woke: null,
    seen: true,
    starred: false,
    draft: false,
    answered: false,
    forwarded: false,
    bulk: false,
    labels: undefined,
    snippet: mail.text.replace(/\s+/g, ' ').slice(0, 200),
    origin: undefined,
    action: undefined,
    quoted: { in: reply, index, date: mail.sent ? null : mail.date, cc: mail.cc },
  }
}

export function withQuoted(list: Summary[], bodyOf: (m: Summary) => Message | undefined, trashed: Summary[] = []): Summary[] {
  const added: QuotedSummary[] = []
  for (const reply of answeringMissing(list)) {
    const message = bodyOf(reply)
    if (!message) continue
    let date = Date.parse(reply.date)
    for (const [index, mail] of mailsIn(reply, message).entries()) {
      const messageId = quotedIdOf(reply, index)
      if (messageId === undefined || holds([...list, ...added], mail, messageId)) break
      date = Math.min(mail.sent ? Date.parse(mail.sent) : date, date - SECOND_MS)
      if (!holds(trashed, mail, messageId)) added.push(quotedSummary(reply, mail, index, messageId, date))
    }
  }
  return added.length ? [...list, ...added].toSorted((a, b) => a.date.localeCompare(b.date)) : list
}

const made = new WeakMap<Message, Map<string, Message>>()

export function quotedMessage(m: QuotedSummary, reply: Message): Message {
  const kept = made.get(reply) ?? new Map<string, Message>()
  made.set(reply, kept)
  if (!kept.has(m.id)) kept.set(m.id, messageOf(m, mailsIn(m.quoted.in, reply)[m.quoted.index]))
  return kept.get(m.id)!
}

function messageOf(m: QuotedSummary, mail: QuotedMail | undefined): Message {
  return {
    subject: m.subject,
    from: m.from,
    replyTo: [],
    to: mail?.to ?? m.to,
    cc: mail?.cc ?? [],
    date: m.date,
    messageId: m.messageId ?? undefined,
    references: m.parents,
    html: mail?.html || null,
    text: mail?.text ?? '',
    attachments: [],
    unsubscribe: 'none',
  }
}
