import { addressIn, isAddress } from '../../../server/mail/addresses.ts'
import { escapeHtml as escape } from '../../../server/mail/markdown.ts'
import { formatPerson, type Account, type Draft, type Identity, type Message, type Person } from '../api'
import { locale, t } from '../i18n'
import { plainAsMarkdown } from './rich'

/** `list` answers the mailing list a message came through, at its List-Post address. */
export type ReplyKind = 'reply' | 'all' | 'list' | 'forward'

/** A signature below what is written, after the line that marks it as one. */
export const signatureBlock = (signature?: string) => (signature?.trim() ? `\n\n-- \n${signature.trim()}` : '')

/** Puts the signature of the account a draft is now from in place of the one before, if the draft still has it. */
export function swapSignature(text: string, before?: string, after?: string) {
  const old = signatureBlock(before)
  // Nothing written yet takes the new one, though the one before had none.
  if (!text.trim()) return signatureBlock(after)
  // A reply or forward with nothing written above what it quotes takes the new one there, as it would have had it.
  if (!old) return text.startsWith('\n\n') ? signatureBlock(after) + text : text
  // The new one goes in as it is: a replacement string would read a $ in it.
  return text.includes(old) ? text.replace(old, () => signatureBlock(after)) : text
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

/** A recipient cut after its <address> where more follows with no comma, as in Jonas <j@example.com> Anna <a@example.com>: one each. */
function afterAddress(part: string): string[] {
  let quoted = false
  for (let i = 0; i < part.length; i++) {
    if (part[i] === '\\' && quoted) i++
    else if (part[i] === '"') quoted = !quoted
    else if (part[i] === '>' && !quoted && /^\s+[^\s(]/.test(part.slice(i + 1))) return [part.slice(0, i + 1), ...afterAddress(part.slice(i + 1).trim())]
  }
  return [part]
}

/**
 * The recipients in a To, Cc or Bcc line, as typed: split at commas and semicolons, but not those in quotes, nor one in a
 * name before its <address>, as in Weber, Jonas <jonas@example.com>.
 */
export function recipients(line: string) {
  const parts = (line.match(/(?:"(?:[^"\\]|\\.)*"|<[^>]*>|[^,;])+/g)?.map((p) => p.trim()).filter(Boolean) ?? []).flatMap(afterAddress)
  const found: string[] = []
  for (const part of parts) {
    const last = found.at(-1)
    if (last && !/[@<]/.test(last) && part.includes('<')) found[found.length - 1] = `${last}, ${part}`
    else found.push(part)
  }
  return found
}

/** The addresses in a To, Cc or Bcc line, in lower case. */
export const addressesIn = (line: string) => recipients(line).map(addressIn)

/** An address nobody reads, as noreply@github.com or do-not-reply@shop.example (as `NO_REPLY` in server/contacts/together.ts). */
export const takesNoReplies = (address: string) => /(^|[.@_+-])(no-?reply|do-?not-?reply)([.@_+-]|$)/i.test(address)

/** An address alone, or a name and its <address>. */
export const isRecipient = (entry: string) => isAddress(addressIn(entry))

const TITLE = /^(?:dr|prof|mag|dipl|ing|med|herr|frau|mr|mrs|ms|mx|sir)\.?$|^(?:dr|prof)\.[\p{L}.]*$/iu

/** The first recipient's first name, from their name or else their address, for a snippet's {first_name}. */
export function firstName(to: string) {
  const first = recipients(to)[0] ?? ''
  const named = first.match(/^"?([^"<]+?)"?\s*</)?.[1]
  // "Weber, Jonas" is written surname first.
  const name = named ? (named.split(',')[1] ?? named) : first.split('@')[0].split(/[._-]/)[0]
  // Titles before a name are no first name: "Dr. Anna Müller" is Anna.
  const words = name.trim().split(/\s+/)
  while (words.length > 1 && TITLE.test(words[0])) words.shift()
  const word = words[0] ?? ''
  return word && word[0].toUpperCase() + word.slice(1)
}

/** `text` with each {first_name} in it the first name of the first recipient in `to`, as it is. */
export const withFirstName = (text: string, to: string) => text.replace(/\{first_name\}/g, () => firstName(to))

export const blankDraft =(accountId: string, signature?: string): Draft => ({
  accountId,
  to: '',
  cc: '',
  bcc: '',
  subject: '',
  text: signatureBlock(signature),
  attachments: [],
})

const list = (people: Person[]) => people.map(formatPerson).join(', ')
// What mail apps put before the subject of a reply or a forward, in English, German and a few others, which another is not put before.
const PREFIXES = { 'Re:': 'Re|AW|Antw|Antwort|SV|R', 'Fwd:': 'Fwd|Fw|WG|TR' }
const prefixed = (prefix: keyof typeof PREFIXES, subject: string) =>
  new RegExp(`^\\s*(?:${PREFIXES[prefix]})\\s*(?:\\[\\d+\\])?\\s*:`, 'i').test(subject) ? subject : `${prefix} ${subject}`
const when = (message: Message) => new Date(message.date).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })
/** What is inside a message's <body>, without the <head> whose styles would reach beyond the quote. */
const bodyOf = (html: string) => (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html.replace(/<head[\s\S]*?<\/head>/i, '')).replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, '')
const QUOTE_STYLE = 'margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex'

/** What a reply or forward quotes: the original's HTML, where it is formatted mail, and its text. */
type Original = { html?: string; text: string }

/**
 * The original below `text`: formatted mail as its HTML, after the lines that introduce it, which keeps its formatting;
 * plain text in the text itself, as Markdown that reads as it was written, where `quote` marks each of its lines.
 */
function withOriginal(text: string, intro: string[], original: Original, quote: boolean) {
  if (original.html) {
    return { text, quote: `<p>${intro.map(escape).join('<br>')}</p>${quote ? `<blockquote type="cite" style="${QUOTE_STYLE}">${original.html}</blockquote>` : original.html}` }
  }
  // As it was written: a line that starts 2. or #, or a word between stars, is no list, heading or italics in a reply.
  const plain = plainAsMarkdown(original.text)
  const lines = quote ? plain.split('\n').map((line) => `> ${line}`).join('\n') : `\n${plain}`
  return { text: `${text}\n\n${plainAsMarkdown(intro.join('\n'))}\n${lines}` }
}

/** Text as HTML that keeps its lines. */
const asHtml = (text: string) => `<div style="white-space:pre-wrap">${escape(text)}</div>`

/**
 * What of `message` is quoted: all of it, or only `part`, the text chosen in it, which in formatted mail keeps its lines
 * as HTML rather than taking the formatting of the page it was chosen on.
 */
const originalOf = (message: Message, part?: string): Original =>
  part ? { text: part, ...(message.html && { html: asHtml(part) }) } : { text: message.text, ...(message.html && { html: bodyOf(message.html) }) }

/** The lines above a forwarded message: who it was from and to, when, and its subject. In the language shown, as Mail writes them in the user's. */
const forwardedHeader = (message: Message) => [
  t('From: {from}', { from: formatPerson(message.from) }),
  t('Date: {date}', { date: when(message) }),
  t('Subject: {subject}', { subject: message.subject }),
  t('To: {to}', { to: list(message.to) }),
]

/**
 * A reply, reply to all or forward of `message`, from the identity `from` if given, the signature above what it quotes:
 * the whole message, or only `part` of its text, as chosen in it; `addresses` are the account's others, which a reply
 * to all copies no more than the account's own.
 * What answers or passes on encrypted mail starts encrypted, where the account can encrypt, so its text doesn't go out readable.
 * `group` is the group address it came through, which a reply to the list goes to where no list takes replies; `members`
 * are those known to be in a group address it went to, whom Reply all leaves out, as the group reaches them.
 */
export function replyDraft(
  kind: ReplyKind,
  message: Message,
  account: Account,
  signature?: string,
  from?: string,
  part?: string,
  addresses: string[] = [],
  { group, members }: { group?: Person; members?: Set<string> } = {},
): Draft {
  const draft = { ...blankDraft(account.id, signature), ...(from && { from }), ...(message.security?.encrypted?.ok && (account.smime || account.pgp) && { encrypt: true }) }
  if (kind === 'forward') {
    // Plain text goes as HTML that keeps its lines too, so that the composer shows it below what is written, as it does formatted mail.
    const original = originalOf(message, part)
    return {
      ...draft,
      subject: prefixed('Fwd:', message.subject),
      ...withOriginal(draft.text, [t('---------- Forwarded message ----------'), ...forwardedHeader(message)], { ...original, html: original.html ?? asHtml(original.text) }, false),
      ...(message.messageId && { forwarding: message.messageId }),
      forward: true,
    }
  }
  const mine = new Set([account.email, from, ...addresses].filter((a): a is string => !!a).map((a) => a.toLowerCase()))
  const own = (p: Person) => mine.has(p.address?.toLowerCase() ?? '')
  // Answering your own message writes again to the people it went to.
  const sender =
    kind === 'list' && message.list?.post
      ? [{ name: message.list.name, address: message.list.post }]
      : kind === 'list' && group
        ? [group]
        : own(message.from)
          ? message.to
          : message.replyTo.length
            ? message.replyTo
            : [message.from]
  // Everyone else, each once, as the first of their lines names them, but for those a group it goes to reaches.
  const seen = new Set(sender.map((p) => p.address?.toLowerCase()))
  const inGroup = (p: Person) => Boolean(p.address && members?.has(p.address.toLowerCase()))
  const others = [...message.to, ...message.cc].filter((p) => p.address && !own(p) && !inGroup(p) && !seen.has(p.address?.toLowerCase()) && seen.add(p.address?.toLowerCase()))
  return {
    ...draft,
    to: list(sender),
    cc: kind === 'all' ? list(others) : '',
    subject: prefixed('Re:', message.subject),
    ...withOriginal(draft.text, [t('On {date}, {name} wrote:', { date: when(message), name: formatPerson(message.from) })], originalOf(message, part), true),
    inReplyTo: message.messageId,
    references: [...message.references, message.messageId].filter((id): id is string => Boolean(id)),
    answering: answeringOf(kind, message, own),
  }
}

/**
 * Whom `message` was between, for the questions before its reply goes: the sender is whom Reply goes to, or its From
 * where that is the list, and none where the list sends as itself. A reply to the list was asked for; any other may
 * reach it where the list takes replies.
 */
function answeringOf(kind: ReplyKind, message: Message, own: (p: Person) => boolean): NonNullable<Draft['answering']> {
  const lower = (people: Person[]) => [...new Set(people.map((p) => p.address?.toLowerCase()).filter((a): a is string => Boolean(a)))]
  // A list that takes replies sets Reply-To to itself; one set to the author is theirs.
  const author = message.from.address?.toLowerCase()
  const listed = message.list ? lower([...(message.list.post ? [{ name: '', address: message.list.post }] : []), ...message.replyTo]).filter((a) => a !== author || a === message.list?.post?.toLowerCase()) : []
  const onList = (p: Person) => listed.includes(p.address?.toLowerCase() ?? '')
  const replied = own(message.from) ? message.to.filter((p) => !own(p)) : message.replyTo.length ? message.replyTo : [message.from]
  const sender = replied.filter((p) => !onList(p)).length ? replied.filter((p) => !onList(p)) : [message.from].filter((p) => !onList(p) && !own(p))
  return {
    sender: list(sender),
    people: lower([message.from, ...message.to, ...message.cc]),
    ...(message.list && kind !== 'list' && { list: { name: message.list.name, addresses: listed } }),
  }
}

/**
 * A forward of a whole conversation, `messages` oldest first, each below its own header, as Gmail forwards one. Formatted
 * as HTML if any of them is, with the plain ones keeping their lines. Encrypted, as a forward of one is, where any was.
 */
export function forwardAllDraft(messages: Message[], account: Account, signature?: string, from?: string): Draft {
  const newest = messages.at(-1)!
  const encrypted = messages.some((m) => m.security?.encrypted?.ok) && (account.smime || account.pgp)
  const draft = { ...blankDraft(account.id, signature), ...(from && { from }), ...(encrypted && { encrypt: true }) }
  const intro = [t('---------- Forwarded conversation ----------'), t('Subject: {subject}', { subject: newest.subject })]
  const formatted = messages.some((m) => m.html)
  const each = messages.map((m) => {
    const header = forwardedHeader(m)
    return formatted
      ? `<p>${header.map(escape).join('<br>')}</p>${m.html ? bodyOf(m.html) : asHtml(m.text)}`
      : `${header.join('\n')}\n\n${m.text}`
  })
  const original = formatted ? { text: '', html: each.join('<hr>') } : { text: each.join('\n\n') }
  return {
    ...draft,
    subject: prefixed('Fwd:', newest.subject),
    ...withOriginal(draft.text, intro, original, false),
    ...(newest.messageId && { forwarding: newest.messageId }),
    forward: true,
  }
}

/** A reply, reply to all or forward of `message` (or only `part` of its text) from the identity it went to, with that identity's signature. */
export function replyAs(
  kind: ReplyKind,
  message: Message,
  account: Account,
  identities: Identity[],
  signatures: Record<string, string>,
  part?: string,
  groups: { group?: Person; members?: Set<string> } = {},
  sharedBy?: string,
) {
  // Mail in a folder another mailbox shares is answered as that mailbox, unless it was sent to one of the user's others.
  const from = identityFor(message, account, identities) ?? identities.find((i) => i.source === 'shared' && i.email === sharedBy?.toLowerCase())?.email
  return replyDraft(kind, message, account, signatureOf(signatures, account.id, from), from, part, identities.map((i) => i.email), groups)
}
