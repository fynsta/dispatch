import { SAME_MAIL_MS, quotedMails, type QuotedMail } from '../../../server/mail/quotedmail.ts'
import { answeringMissing } from '../../../server/mail/answering.ts'
import type { Message, Person, Summary } from '../../../server/api/mail.js'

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

const heldIds = (list: Summary[]) => new Set(list.flatMap((m) => (m.messageId ? [m.messageId] : [])))

const sameMail = (a: Summary, sent: string | null, address: string | undefined) =>
  Boolean(sent && address && a.from.address?.toLowerCase() === address && Math.abs(Date.parse(a.date) - Date.parse(sent)) < SAME_MAIL_MS)

export function withQuoted(list: Summary[], bodyOf: (m: Summary) => Message | undefined): Summary[] {
  const held = heldIds(list)
  const added: QuotedSummary[] = []
  for (const reply of answeringMissing(list)) {
    const message = bodyOf(reply)
    if (!message) continue
    let date = Date.parse(reply.date)
    for (const [index, mail] of mailsIn(reply, message).entries()) {
      const unreferenced = !reply.parents.length
      const at = reply.parents.length - 1 - index
      const messageId = unreferenced ? null : reply.parents[at]
      const address = mail.from.address?.toLowerCase()
      if ((at < 0 && !unreferenced) || (messageId && held.has(messageId)) || [...list, ...added].some((m) => sameMail(m, mail.sent, address))) break
      if (messageId) held.add(messageId)
      date = Math.min(mail.sent ? Date.parse(mail.sent) : date, date - 1000)
      added.push({
        ...reply,
        id: `${reply.id}/quoted/${index}`,
        messageId,
        parents: unreferenced ? [] : reply.parents.slice(0, at),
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
      })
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
    unsubscribe: false,
  }
}
