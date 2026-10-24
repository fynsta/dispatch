import { formatPerson, type Account, type Draft, type Identity, type Message, type Person } from './api'
import { locale, t } from './i18n'

/** `list` answers the mailing list a message came through, at its List-Post address. */
export type ReplyKind = 'reply' | 'all' | 'list' | 'forward'

/** A signature below what is written, after the line that marks it as one. */
export const signatureBlock = (signature?: string) => (signature?.trim() ? `\n\n-- \n${signature.trim()}` : '')

/** What is written above the signature, if there is one: the text before its `-- ` line. */
export const aboveSignature = (text: string) => text.split(/(?:^|\n)-- \n/)[0]

/** Puts the signature of the account a draft is now from in place of the one before, if the draft still has it. */
export function swapSignature(text: string, before?: string, after?: string) {
  const old = signatureBlock(before)
  // Nothing written yet takes the new one, though the one before had none.
  if (!text.trim()) return signatureBlock(after)
  if (!old) return text
  return text.includes(old) ? text.replace(old, signatureBlock(after)) : text
}

/** The signature of the identity a draft goes from, or, without one of its own, its account's. */
export const signatureOf = (signatures: Record<string, string>, accountId: string, from?: string) =>
  (from && signatures[`${accountId} ${from}`]?.trim()) || signatures[accountId]

/**
 * The identity to answer `message` from, by address: the one it was from, if it is the user's, or else the first it was
 * addressed to. Undefined for the account's own address, or when it went to none of them, as through a list.
 */
export function identityFor(message: Message, account: Account, identities: Identity[]) {
  const people = [message.from, ...message.to, ...message.cc]
  const found = people.map((p) => identities.find((i) => i.email === p.address?.toLowerCase())).find(Boolean)
  return found && found.email !== account.email.toLowerCase() ? found.email : undefined
}

/**
 * The recipients in a To, Cc or Bcc line, as typed: split at commas and semicolons, but not those in quotes, nor one in a
 * name before its <address>, as in Weber, Jonas <jonas@example.com>.
 */
export function recipients(line: string) {
  const parts = line.match(/(?:"[^"]*"|<[^>]*>|[^,;])+/g)?.map((p) => p.trim()).filter(Boolean) ?? []
  const found: string[] = []
  for (const part of parts) {
    const last = found.at(-1)
    if (last && !/[@<]/.test(last) && part.includes('<')) found[found.length - 1] = `${last}, ${part}`
    else found.push(part)
  }
  return found
}

/** An address alone, or a name and its <address>. */
export const isAddress = (entry: string) => /^[^\s@<>",]+@[^\s@<>",]+$/.test(entry.match(/<([^>]*)>\s*$/)?.[1].trim() ?? entry)

/** The first recipient's first name, from their name or else their address, for a snippet's {first_name}. */
export function firstName(to: string) {
  const first = to.split(',')[0].trim()
  const name = first.match(/^"?([^"<]+?)"?\s*</)?.[1] ?? first.split('@')[0].split(/[._-]/)[0]
  const word = name.trim().split(/\s+/)[0] ?? ''
  return word && word[0].toUpperCase() + word.slice(1)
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
const when = (message: Message) => new Date(message.date).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })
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

/**
 * A reply, reply to all or forward of `message`, from the identity `from` if given, the signature above what it quotes.
 * What answers or passes on encrypted mail starts encrypted, where the account can encrypt, so its text doesn't go out readable.
 */
export function replyDraft(kind: ReplyKind, message: Message, account: Account, signature?: string, from?: string): Draft {
  const draft = { ...blankDraft(account.id, signature), ...(from && { from }), ...(message.security?.encrypted?.ok && (account.smime || account.pgp) && { encrypt: true }) }
  if (kind === 'forward') {
    // In the language shown, as Mail writes them in the user's.
    const header = [
      t('From: {from}', { from: formatPerson(message.from) }),
      t('Date: {date}', { date: when(message) }),
      t('Subject: {subject}', { subject: message.subject }),
      t('To: {to}', { to: list(message.to) }),
    ]
    return {
      ...draft,
      subject: prefixed('Fwd:', message.subject),
      ...withOriginal(draft.text, [t('---------- Forwarded message ----------'), ...header], message, false),
      ...(message.messageId && { forwarding: message.messageId }),
    }
  }
  const own = (p: Person) => [account.email.toLowerCase(), from].includes(p.address?.toLowerCase())
  // Answering your own message writes again to the people it went to.
  const sender = kind === 'list' && message.list?.post ? [{ name: message.list.name, address: message.list.post }] : own(message.from) ? message.to : message.replyTo.length ? message.replyTo : [message.from]
  const isOwnOrSender = (p: Person) => own(p) || sender.some((s) => s.address?.toLowerCase() === p.address?.toLowerCase())
  return {
    ...draft,
    to: list(sender),
    cc: kind === 'all' ? list([...message.to, ...message.cc].filter((p) => !isOwnOrSender(p))) : '',
    subject: prefixed('Re:', message.subject),
    ...withOriginal(draft.text, [t('On {date}, {name} wrote:', { date: when(message), name: formatPerson(message.from) })], message, true),
    inReplyTo: message.messageId,
    references: [...message.references, message.messageId].filter((id): id is string => Boolean(id)),
  }
}
