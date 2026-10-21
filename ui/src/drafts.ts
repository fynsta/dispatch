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
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** What is inside a message's <body>, without the <head> whose styles would reach beyond the quote. */
const bodyOf = (html: string) => html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html.replace(/<head[\s\S]*?<\/head>/i, '')
const QUOTE_STYLE = 'margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex'

/**
 * The original below `text`: formatted mail as its HTML, after the lines that introduce it, which keeps its formatting;
 * plain text in the text itself, where `quote` marks each of its lines.
 */
function withOriginal(text: string, intro: string[], message: Message, quote: boolean) {
  if (message.html) {
    const original = bodyOf(message.html)
    return { text, quote: `<p>${intro.map(escape).join('<br>')}</p>${quote ? `<blockquote type="cite" style="${QUOTE_STYLE}">${original}</blockquote>` : original}` }
  }
  const original = quote ? message.text.split('\n').map((line) => `> ${line}`).join('\n') : `\n${message.text}`
  return { text: `${text}\n\n${intro.join('\n')}\n${original}` }
}

/** A reply, reply to all or forward of `message`, the signature above what it quotes. */
export function replyDraft(kind: ReplyKind, message: Message, account: Account, signature?: string): Draft {
  const draft = blankDraft(account.id, signature)
  if (kind === 'forward') {
    const header = [`From: ${formatPerson(message.from)}`, `Date: ${when(message)}`, `Subject: ${message.subject}`, `To: ${list(message.to)}`]
    return {
      ...draft,
      subject: prefixed('Fwd:', message.subject),
      ...withOriginal(draft.text, ['---------- Forwarded message ----------', ...header], message, false),
    }
  }
  const own = (p: Person) => p.address?.toLowerCase() === account.email.toLowerCase()
  // Answering your own message writes again to the people it went to.
  const sender = own(message.from) ? message.to : message.replyTo.length ? message.replyTo : [message.from]
  const isOwnOrSender = (p: Person) => own(p) || sender.some((s) => s.address?.toLowerCase() === p.address?.toLowerCase())
  return {
    ...draft,
    to: list(sender),
    cc: kind === 'all' ? list([...message.to, ...message.cc].filter((p) => !isOwnOrSender(p))) : '',
    subject: prefixed('Re:', message.subject),
    ...withOriginal(draft.text, [`On ${when(message)}, ${formatPerson(message.from)} wrote:`], message, true),
    inReplyTo: message.messageId,
    references: [...message.references, message.messageId].filter((id): id is string => Boolean(id)),
  }
}
