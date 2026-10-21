import { formatPerson, type Account, type Draft, type Message, type Person } from './api'

export type ReplyKind = 'reply' | 'all' | 'forward'

export const blankDraft = (accountId: string): Draft => ({ accountId, to: '', cc: '', bcc: '', subject: '', text: '', attachments: [] })

const list = (people: Person[]) => people.map(formatPerson).join(', ')
const prefixed = (prefix: string, subject: string) => (subject.toLowerCase().startsWith(prefix.toLowerCase()) ? subject : `${prefix} ${subject}`)
const when = (message: Message) => new Date(message.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function replyDraft(kind: ReplyKind, message: Message, account: Account): Draft {
  const draft = blankDraft(account.id)
  if (kind === 'forward') {
    const header = [`From: ${formatPerson(message.from)}`, `Date: ${when(message)}`, `Subject: ${message.subject}`, `To: ${list(message.to)}`]
    return { ...draft, subject: prefixed('Fwd:', message.subject), text: `\n\n---------- Forwarded message ----------\n${header.join('\n')}\n\n${message.text}` }
  }
  const own = (p: Person) => p.address?.toLowerCase() === account.email.toLowerCase()
  // Answering your own message writes again to the people it went to.
  const sender = own(message.from) ? message.to : message.replyTo.length ? message.replyTo : [message.from]
  const isOwnOrSender = (p: Person) => own(p) || sender.some((s) => s.address?.toLowerCase() === p.address?.toLowerCase())
  const quote = message.text.split('\n').map((line) => `> ${line}`).join('\n')
  return {
    ...draft,
    to: list(sender),
    cc: kind === 'all' ? list([...message.to, ...message.cc].filter((p) => !isOwnOrSender(p))) : '',
    subject: prefixed('Re:', message.subject),
    text: `\n\nOn ${when(message)}, ${formatPerson(message.from)} wrote:\n${quote}`,
    inReplyTo: message.messageId,
    references: [...message.references, message.messageId].filter((id): id is string => Boolean(id)),
  }
}
