
import { quotedMails, type QuotedMail } from '../../../server/mail/quotedmail.ts'
import type { Message, Summary } from '../../../server/api/mail.js'

/*
 * Messages of a conversation that the user never got, read out of the quote of a later reply that they did get. The
 * reply's References name them, last the one it answers, so each quoted mail in turn takes the next Message-ID back
 * until one the conversation holds; a reply to one of them then threads as if it had arrived.
 */

/** A message read out of the quote of `quoted.in`, the `index`th it quotes; `date` is the quote's when it can't be read. */
export type QuotedSummary = Summary & { quoted: { in: Summary; index: number; date: string | null } }

export const isQuoted = (m: Summary): m is QuotedSummary => 'quoted' in m

/** The reply whose quote a message was read from; null for one that arrived. */
export const quotedBy = (m: Summary | undefined): Summary | null => (m && isQuoted(m) ? m.quoted.in : null)

// A sent time this close to a held message's from the same sender is that message, whatever References say.
const SAME_MAIL_MS = 10 * 60_000

const read = new WeakMap<Message, QuotedMail[]>()

/** The mails a reply's quote holds, read once per body; out of plain text, as plain text. */
function mailsIn(reply: Summary, message: Message): QuotedMail[] {
  if (!read.has(message)) {
    const mails = quotedMails(documentOf(message), reply.subject, new Date(reply.date))
    read.set(message, message.html ? mails : mails.map((mail) => ({ ...mail, html: '', text: unquoted(mail.text) })))
  }
  return read.get(message)!
}

/** A message's HTML as a document, or its text as one, a line break for each of its lines. */
function documentOf(message: Message): Document {
  if (message.html) return new DOMParser().parseFromString(message.html, 'text/html')
  const document = window.document.implementation.createHTMLDocument('')
  const lines = document.body.appendChild(document.createElement('div'))
  message.text.split('\n').forEach((line, i) => lines.append(...(i ? [document.createElement('br')] : []), line))
  return document
}

/** A mail quoted in plain text without the > its lines were quoted with. */
const unquoted = (text: string) => (text.split('\n').every((line) => !line.trim() || line.startsWith('>')) ? text.replace(/^> ?/gm, '') : text)

const heldIds = (list: Summary[]) => new Set(list.flatMap((m) => (m.messageId ? [m.messageId] : [])))

/** The replies in `list` that answer a message it doesn't hold, whose quote may hold it. */
export const answeringMissing = (list: Summary[]): Summary[] => {
  const held = heldIds(list)
  return list.filter((m) => !m.draft && !isQuoted(m) && m.parents.length > 0 && !held.has(m.parents.at(-1)!))
}

const sameMail = (a: Summary, sent: string | null, address: string | undefined) =>
  Boolean(sent && address && a.from.address?.toLowerCase() === address && Math.abs(Date.parse(a.date) - Date.parse(sent)) < SAME_MAIL_MS)

/**
 * `list` (oldest first) with the messages its replies quote that it doesn't hold, in their place by date. `bodyOf` gives
 * the bodies already loaded; a reply whose body isn't is read once it is.
 */
export function withQuoted(list: Summary[], bodyOf: (m: Summary) => Message | undefined): Summary[] {
  const held = heldIds(list)
  const added: QuotedSummary[] = []
  for (const reply of answeringMissing(list)) {
    const message = bodyOf(reply)
    if (!message) continue
    let date = Date.parse(reply.date)
    for (const [index, mail] of mailsIn(reply, message).entries()) {
      const at = reply.parents.length - 1 - index
      const messageId = reply.parents[at]
      const address = mail.from.address?.toLowerCase()
      if (at < 0 || held.has(messageId) || [...list, ...added].some((m) => sameMail(m, mail.sent, address))) break
      held.add(messageId)
      // Each is older than the reply and than the mail it answers, whatever time zone its date was written in.
      date = Math.min(mail.sent ? Date.parse(mail.sent) : date, date - 1000)
      added.push({
        ...reply,
        id: `${reply.id}/quoted/${index}`,
        messageId,
        parents: reply.parents.slice(0, at),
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
        quoted: { in: reply, index, date: mail.sent ? null : mail.date },
      })
    }
  }
  return added.length ? [...list, ...added].toSorted((a, b) => a.date.localeCompare(b.date)) : list
}

const made = new WeakMap<Message, Map<string, Message>>()

/** The body of a quoted message, from the body of the reply that quotes it; the same object for the same reply's body. */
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
