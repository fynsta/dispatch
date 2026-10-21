import { formatPerson, type Account, type Draft, type Message, type Person } from './api'

export type ReplyKind = 'reply' | 'all' | 'forward'

/** A signature below what is written, after the line that marks it as one. */
export const signatureBlock = (signature?: string) => (signature?.trim() ? `\n\n-- \n${signature.trim()}` : '')

/** Puts the signature of the account a draft is now from in place of the one before, if the draft still has it. */
export function swapSignature(text: string, before?: string, after?: string) {
  const old = signatureBlock(before)
  if (!old) return text
  return text.includes(old) ? text.replace(old, signatureBlock(after)) : text
}

export const blankDraft = (accountId: string, signature?: string): Draft => ({
  accountId,
  to: '',
  cc: '',
  bcc: '',
  subject: '',
  text: signatureBlock(signature),
  attachments: [],
})

const list = (people: Person[]) => people.map(formatPerson).join(', ')
const prefixed = (prefix: string, subject: string) => (subject.toLowerCase().startsWith(prefix.toLowerCase()) ? subject : `${prefix} ${subject}`)
const when = (message: Message) => new Date(message.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** A reply, reply to all or forward of `message`, the signature above what it quotes. */
export function replyDraft(kind: ReplyKind, message: Message, account: Account, signature?: string): Draft {
  const draft = blankDraft(account.id, signature)
  if (kind === 'forward') {
    const header = [`From: ${formatPerson(message.from)}`, `Date: ${when(message)}`, `Subject: ${message.subject}`, `To: ${list(message.to)}`]
    return {
      ...draft,
      subject: prefixed('Fwd:', message.subject),
      text: `${draft.text}\n\n---------- Forwarded message ----------\n${header.join('\n')}\n\n${message.text}`,
    }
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
    text: `${draft.text}\n\nOn ${when(message)}, ${formatPerson(message.from)} wrote:\n${quote}`,
    inReplyTo: message.messageId,
    references: [...message.references, message.messageId].filter((id): id is string => Boolean(id)),
  }
}
