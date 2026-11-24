import { answeringAs, entriesIn, firstNameOf, formatPerson, ownBy, peopleOnLine, personIn } from '../../../server/text/addresses.ts'
import { signatureBlock, signatureOf } from './signatures'
import { isFormatted, messageHtml, plainOf, QUOTE_STYLE } from '../../../server/mail/markdown.ts'
import { forwardSubject, replySubject } from '../../../server/mail/subjects.ts'
import { t } from '../i18n'
import { keptTime } from '../times'
import { plainAsMarkdown } from './rich'
import { escapeHtml as escape } from '../../../server/text/escape.ts'
import type { Account, Identity } from '../../../server/api/accounts.js'
import type { Draft } from '../../../server/api/compose.js'
import type { Message, Person, Summary } from '../../../server/api/mail.js'

/** `list` replies to the mailing list's List-Post address. */
export type ReplyKind = 'reply' | 'all' | 'list' | 'forward'

/**
 * Who a reply leaves out or goes to: `group`, the group address the message came through, which a list reply goes to when
 * no list takes replies; `members`, known members of a group address it went to, whom Reply all leaves out since the
 * group reaches them; and `isOwn`, who is the user, left out like the account's own address.
 */
type Answering = { group?: Person; members?: Set<string>; isOwn?: (p: Person) => boolean }

/**
 * The identity's address to answer `message` from: the sender if it is one of the user's identities, else the first
 * identity among the recipients. Undefined for the account's own address, or when no identity was addressed (e.g. via a list).
 */
export function identityFor(message: Message, account: Account, identities: Identity[]) {
  const found = answeringAs([message.from, ...message.to, ...message.cc], identities)
  return found && found.email !== account.email.toLowerCase() ? found.email : undefined
}

/** `text` with each {first_name} replaced by the first name of the first recipient in `to`. */
export function withFirstName(text: string, to: string) {
  const name = firstNameOf(personIn(entriesIn(to)[0] ?? ''))
  return text.replace(/\{first_name\}/g, () => name)
}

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
const prefixed = (prefix: 'Re:' | 'Fwd:', subject: string) => ((prefix === 'Re:' ? replySubject : forwardSubject)(subject) ? subject : `${prefix} ${subject}`)
const when = (message: Message) => keptTime(new Date(message.date))
/** A message's <body> contents without <head> (its styles would leak outside the quote) or scripts. */
const bodyOf = (html: string) => (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html.replace(/<head[\s\S]*?<\/head>/i, '')).replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, '')

/** The quoted original of a reply or forward: its text, and its HTML if it is formatted mail. */
type Original = { html?: string; text: string }

/**
 * Appends the original below `text` after the intro lines. Formatted mail goes in as HTML (keeping its formatting);
 * plain text goes into the text as Markdown, with each line prefixed by `>` when `quote` is set.
 */
function withOriginal(text: string, intro: string[], original: Original, quote: boolean) {
  if (original.html) {
    return { text, quote: `<p>${intro.map(escape).join('<br>')}</p>${quote ? `<blockquote type="cite" style="${QUOTE_STYLE}">${original.html}</blockquote>` : original.html}` }
  }
  // Escape Markdown so a line starting with "2." or "#", or a word in stars, isn't rendered as a list, heading or italics.
  const plain = plainAsMarkdown(original.text)
  const lines = quote ? plain.split('\n').map((line) => `> ${line}`).join('\n') : `\n${plain}`
  return { text: `${text}\n\n${plainAsMarkdown(intro.join('\n'))}\n${lines}` }
}

/** Plain text as HTML that preserves line breaks. */
const asHtml = (text: string) => `<div style="white-space:pre-wrap">${escape(text)}</div>`

/** The quoted content: all of `message`, or only the selected `part`, which in formatted mail becomes line-preserving HTML. */
const originalOf = (message: Message, part?: string): Original =>
  part ? { text: part, ...(message.html && { html: asHtml(part) }) } : { text: message.text, ...(message.html && { html: bodyOf(message.html) }) }

/** The header lines above a forwarded message (From, Date, Subject, To), in the UI language. */
const forwardedHeader = (message: Message) => [
  t('From: {from}', { from: formatPerson(message.from) }),
  t('Date: {date}', { date: when(message) }),
  t('Subject: {subject}', { subject: message.subject }),
  t('To: {to}', { to: list(message.to) }),
]

/**
 * A reply, reply to all or forward of `message`, with the signature above the quote. Quotes all of the message or
 * only the selected `part`. `from` is the identity to send from.
 * Replies to or forwards of encrypted mail start encrypted when the account can encrypt, so the text doesn't go out readable.
 */
export function replyDraft(
  kind: ReplyKind,
  message: Message,
  account: Account,
  signature?: string,
  from?: string,
  part?: string,
  { group, members, isOwn: own = ownBy([account.email, from]) }: Answering = {},
): Draft {
  const draft = { ...blankDraft(account.id, signature), ...(from && { from }), ...(message.security?.encrypted?.ok && (account.smime || account.pgp) && { encrypt: true }) }
  if (kind === 'forward') {
    // Plain text is also turned into line-preserving HTML so the composer shows it below the text like formatted mail.
    const original = originalOf(message, part)
    return {
      ...draft,
      subject: prefixed('Fwd:', message.subject),
      ...withOriginal(draft.text, [t('---------- Forwarded message ----------'), ...forwardedHeader(message)], { ...original, html: original.html ?? asHtml(original.text) }, false),
      ...(message.messageId && { forwarding: message.messageId }),
      forward: true,
    }
  }
  const sender =
    kind === 'list' && message.list?.post ? [{ name: message.list.name, address: message.list.post }] : kind === 'list' && group ? [group] : repliedTo(message, own)
  // Everyone else, deduplicated by address, except members of a group address that already reaches them.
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

/** Who a plain Reply to `message` goes to: its other recipients if the user wrote it, else its Reply-To, else its sender. */
function repliedTo(message: Message, own: (p: Person) => boolean): Person[] {
  if (!own(message.from)) return message.replyTo.length ? message.replyTo : [message.from]
  const others = message.to.filter((p) => !own(p))
  return others.length ? others : message.to
}

/**
 * Who `message` was between, for the nudges shown before the reply goes. `sender` is who a plain Reply goes to
 * (the From address if that is the list; empty if the list sends as itself). A list reply targets the list on purpose;
 * any other reply may reach it where the list takes replies.
 */
function answeringOf(kind: ReplyKind, message: Message, own: (p: Person) => boolean): NonNullable<Draft['answering']> {
  const lower = (people: Person[]) => [...new Set(people.map((p) => p.address?.toLowerCase()).filter((a): a is string => Boolean(a)))]
  // A list that takes replies sets Reply-To to itself; a Reply-To that is the author's address is the author's own.
  const author = message.from.address?.toLowerCase()
  const listed = message.list ? lower([...(message.list.post ? [{ name: '', address: message.list.post }] : []), ...message.replyTo]).filter((a) => a !== author || a === message.list?.post?.toLowerCase()) : []
  const onList = (p: Person) => listed.includes(p.address?.toLowerCase() ?? '')
  const replied = repliedTo(message, own)
  const sender = replied.filter((p) => !onList(p)).length ? replied.filter((p) => !onList(p)) : [message.from].filter((p) => !onList(p) && !own(p))
  return {
    sender: list(sender),
    people: lower([message.from, ...message.to, ...message.cc]),
    ...(message.list && kind !== 'list' && { list: { name: message.list.name, addresses: listed } }),
  }
}

/**
 * A forward of a whole conversation: `messages` oldest first, each below its own header. HTML if any message is
 * formatted (plain ones keep their lines); encrypted if any was and the account can encrypt.
 */
export function forwardAllDraft(messages: Message[], account: Account, signature?: string, from?: string): Draft {
  const newest = messages.at(-1)!
  const encrypted = messages.some((m) => m.security?.encrypted?.ok) && (account.smime || account.pgp)
  const draft = { ...blankDraft(account.id, signature), ...(from && { from }), ...(encrypted && { encrypt: true }) }
  const intro = [t('---------- Forwarded conversation ----------'), t('Subject: {subject}', { subject: newest.subject })]
  const formatted = messages.some((m) => m.html)
  const blocks = messages.map((m) => {
    const header = forwardedHeader(m)
    return formatted
      ? `<p>${header.map(escape).join('<br>')}</p>${m.html ? bodyOf(m.html) : asHtml(m.text)}`
      : `${header.join('\n')}\n\n${m.text}`
  })
  const original = formatted ? { text: '', html: blocks.join('<hr>') } : { text: blocks.join('\n\n') }
  return {
    ...draft,
    subject: prefixed('Fwd:', newest.subject),
    ...withOriginal(draft.text, intro, original, false),
    ...(newest.messageId && { forwarding: newest.messageId }),
    forward: true,
  }
}

/** `replyDraft` from the identity the message was addressed to (or the shared mailbox), with that identity's signature. */
export function replyAs(
  kind: ReplyKind,
  message: Message,
  account: Account,
  identities: Identity[],
  signatures: Record<string, string>,
  part?: string,
  about: Answering = {},
  sharedBy?: string,
) {
  // Mail in a shared folder is answered as the sharing mailbox, unless it was sent to one of the user's identities.
  const from = identityFor(message, account, identities) ?? identities.find((i) => i.source === 'shared' && i.email === sharedBy?.toLowerCase())?.email
  return replyDraft(kind, message, account, signatureOf(signatures, account.id, from), from, part, { isOwn: ownBy([account.email, ...identities.map((i) => i.email)]), ...about })
}

/**
 * A draft as its conversation shows it while it is on its way, before the copy in Sent arrives: `summary` under `id`,
 * and `message` its body.
 */
export function sentAs(draft: Draft, account: Account, identities: Identity[], id: string): { summary: Summary; message: Message } {
  const address = draft.from ?? account.email
  const from = { name: identities.find((i) => i.email === address.toLowerCase())?.name ?? account.name, address }
  const to = peopleOnLine(draft.to)
  const date = new Date().toISOString()
  const references = draft.references ?? []
  return {
    summary: { id, accountId: draft.accountId, folder: '', uid: 0, messageId: null, parents: references, threadId: null, from, to, subject: draft.subject, date, woke: null, seen: true, starred: false, draft: true, snippet: '' },
    message: { subject: draft.subject, from, replyTo: [], to, cc: peopleOnLine(draft.cc), bcc: peopleOnLine(draft.bcc), date, references, html: isFormatted(draft.text, draft.quote) ? messageHtml(draft.text, draft.quote) : null, text: plainOf(draft.text), attachments: [], unsubscribe: false },
  }
}
