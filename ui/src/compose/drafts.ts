import { addressKey, answeringAs, entriesIn, firstNameOf, formatPerson, ownBy, peopleOnLine, personIn } from '../../../server/text/addresses.ts'
import { signatureBlock, signatureOf } from './signatures'
import { QUOTE_STYLE } from '../../../server/text/markdownToHtml.ts'
import { htmlIfFormatted } from '../../../server/mail/messageHtml.ts'
import { withoutEscapes } from '../../../server/text/markdown.ts'
import { prefixed } from '../../../server/mail/subjects.ts'
import { t } from '../i18n'
import { keptTime } from '../times'
import { plainAsMarkdown } from './editor/serialize'
import { escapeHtml as escape } from '../../../server/text/escape.ts'
import type { Account, Identity } from '../../../server/api/accounts.ts'
import type { Draft } from '../../../server/api/compose.ts'
import type { Message, Summary } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'

export type ReplyKind = 'reply' | 'all' | 'list' | 'forward'

type Answering = { group?: Person; members?: Set<string>; isOwn?: (p: Person) => boolean }

export function identityFor(message: Message, account: Account, identities: Identity[]) {
  const found = answeringAs([message.from, ...message.to, ...message.cc, ...(message.deliveredTo ? [message.deliveredTo] : [])], identities)
  return found && found.email !== addressKey(account.email) ? found.email : undefined
}

export function withFirstName(text: string, to: string) {
  const [first] = entriesIn(to)
  return first ? text.replaceAll('{first_name}', () => firstNameOf(personIn(first))) : text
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
const when = (message: Message) => keptTime(new Date(message.date))
// A <head> would leak its styles outside the quote.
const bodyOf = (html: string) => (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html.replace(/<head[\s\S]*?<\/head>/i, '')).replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, '')

type Original = { html?: string; text: string }

const headerHtml = (lines: string[]) => `<p>${lines.map(escape).join('<br>')}</p>`

const withQuoted = (text: string, intro: string, { html, text: plain }: Original) =>
  html
    ? { text, quote: `${headerHtml([intro])}<blockquote type="cite" style="${QUOTE_STYLE}">${html}</blockquote>` }
    : { text: `${text}\n\n${plainAsMarkdown(intro)}\n${plainAsMarkdown(plain).split('\n').map((line) => `> ${line}`).join('\n')}` }

const withForwarded = (text: string, header: string[], { html, text: plain }: Original) =>
  html ? { text, quote: headerHtml(header) + html } : { text: `${text}\n\n${plainAsMarkdown([...header, '', plain].join('\n'))}` }

const asHtml = (text: string) => `<div style="white-space:pre-wrap">${escape(text)}</div>`

const originalOf = (message: Message, part?: string): Original =>
  part ? { text: part, ...(message.html && { html: asHtml(part) }) } : { text: message.text, ...(message.html && { html: bodyOf(message.html) }) }

const forwardedHeader = (message: Message) => [
  t('From: {from}', { from: formatPerson(message.from) }),
  t('Date: {date}', { date: when(message) }),
  t('Subject: {subject}', { subject: message.subject }),
  t('To: {to}', { to: list(message.to) }),
]

const draftAbout = (messages: Message[], account: Account, signature?: string, from?: string): Draft => ({
  ...blankDraft(account.id, signature),
  ...(from && { from }),
  ...((account.smime || account.pgp) && messages.some((m) => m.security?.encrypted?.ok) && { encrypt: true }),
})

export function replyDraft(
  kind: Exclude<ReplyKind, 'forward'>,
  message: Message,
  account: Account,
  signature?: string,
  from?: string,
  part?: string,
  { group, members, isOwn = ownBy([account.email, from]) }: Answering = {},
): Draft {
  const draft = draftAbout([message], account, signature, from)
  const sender =
    kind === 'list' && message.list?.post ? [{ name: message.list.name, address: message.list.post }] : kind === 'list' && group ? [group] : repliedTo(message, isOwn)
  const seen = new Set(sender.map((p) => addressKey(p.address)))
  const inGroup = (p: Person) => Boolean(p.address && members?.has(addressKey(p.address)))
  const others = [...message.to, ...message.cc].filter((p) => p.address && !isOwn(p) && !inGroup(p) && !seen.has(addressKey(p.address)) && seen.add(addressKey(p.address)))
  return {
    ...draft,
    to: list(sender),
    cc: kind === 'all' ? list(others) : '',
    subject: prefixed('Re:', message.subject),
    ...withQuoted(draft.text, t('On {date}, {name} wrote:', { date: when(message), name: formatPerson(message.from) }), originalOf(message, part)),
    inReplyTo: message.messageId,
    references: [...message.references, message.messageId].filter((id): id is string => Boolean(id)),
    answering: answeringOf(kind, message, isOwn),
  }
}

function repliedTo(message: Message, isOwn: (p: Person) => boolean): Person[] {
  if (!isOwn(message.from)) return message.replyTo.length ? message.replyTo : [message.from]
  const others = message.to.filter((p) => !isOwn(p))
  return others.length ? others : message.to
}

function answeringOf(kind: ReplyKind, message: Message, isOwn: (p: Person) => boolean): NonNullable<Draft['answering']> {
  const lower = (people: Person[]) => [...new Set(people.map((p) => addressKey(p.address)).filter(Boolean))]
  const author = addressKey(message.from.address)
  const listed = message.list ? lower([...(message.list.post ? [{ name: '', address: message.list.post }] : []), ...message.replyTo]).filter((a) => a !== author || a === addressKey(message.list?.post)) : []
  const onList = (p: Person) => listed.includes(addressKey(p.address))
  const replied = repliedTo(message, isOwn)
  const sender = replied.filter((p) => !onList(p)).length ? replied.filter((p) => !onList(p)) : [message.from].filter((p) => !onList(p) && !isOwn(p))
  return {
    sender: list(sender),
    people: lower([message.from, ...message.to, ...message.cc]),
    ...(message.list && kind !== 'list' && { list: { name: message.list.name, addresses: listed } }),
  }
}

function forwardOf(messages: Message[], header: string[], original: Original, account: Account, signature?: string, from?: string): Draft {
  const draft = draftAbout(messages, account, signature, from)
  const { subject, messageId } = messages.at(-1)!
  return { ...draft, subject: prefixed('Fwd:', subject), ...withForwarded(draft.text, header, original), ...(messageId && { forwarding: messageId }), forward: true }
}

export function forwardDraft(message: Message, account: Account, signature?: string, from?: string, part?: string): Draft {
  const { text, html = asHtml(text) } = originalOf(message, part)
  return forwardOf([message], [t('---------- Forwarded message ----------'), ...forwardedHeader(message)], { text, html }, account, signature, from)
}

export function forwardAllDraft(messages: Message[], account: Account, signature?: string, from?: string): Draft {
  const header = [t('---------- Forwarded conversation ----------'), t('Subject: {subject}', { subject: messages.at(-1)!.subject })]
  const original = messages.some((m) => m.html)
    ? { text: '', html: messages.map((m) => headerHtml(forwardedHeader(m)) + (m.html ? bodyOf(m.html) : asHtml(m.text))).join('<hr>') }
    : { text: messages.map((m) => [...forwardedHeader(m), '', m.text].join('\n')).join('\n\n') }
  return forwardOf(messages, header, original, account, signature, from)
}

export function replyAs(
  kind: ReplyKind,
  message: Message,
  account: Account,
  identities: Identity[],
  signatures: Record<string, string>,
  part: string | undefined,
  about: Answering & Required<Pick<Answering, 'isOwn'>>,
  sharedBy?: string,
) {
  const from = identityFor(message, account, identities) ?? identities.find((i) => i.source === 'shared' && i.email === addressKey(sharedBy))?.email
  const signature = signatureOf(signatures, account.id, from)
  return kind === 'forward' ? forwardDraft(message, account, signature, from, part) : replyDraft(kind, message, account, signature, from, part, about)
}

export function sentAs(draft: Draft, account: Account, identities: Identity[], id: string): { summary: Summary; message: Message } {
  const address = draft.from ?? account.email
  const from = { name: identities.find((i) => i.email === addressKey(address))?.name ?? account.name, address }
  const to = peopleOnLine(draft.to)
  const date = new Date().toISOString()
  const references = draft.references ?? []
  return {
    summary: { id, accountId: draft.accountId, folder: '', uid: 0, messageId: null, parents: references, threadId: null, from, to, subject: draft.subject, date, woke: null, seen: true, starred: false, draft: true, snippet: '' },
    message: { subject: draft.subject, from, replyTo: [], to, cc: peopleOnLine(draft.cc), bcc: peopleOnLine(draft.bcc), date, references, html: htmlIfFormatted(draft.text, draft.quote), text: withoutEscapes(draft.text), attachments: [], unsubscribe: 'none' },
  }
}
