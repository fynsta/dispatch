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

export type ReplyKind = 'reply' | 'all' | 'list' | 'forward'

type Answering = { group?: Person; members?: Set<string>; isOwn?: (p: Person) => boolean }

export function identityFor(message: Message, account: Account, identities: Identity[]) {
  const found = answeringAs([message.from, ...message.to, ...message.cc], identities)
  return found && found.email !== account.email.toLowerCase() ? found.email : undefined
}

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
// A <head> would leak its styles outside the quote.
const bodyOf = (html: string) => (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html.replace(/<head[\s\S]*?<\/head>/i, '')).replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, '')

type Original = { html?: string; text: string }

function withOriginal(text: string, intro: string[], original: Original, quote: boolean) {
  if (original.html) {
    return { text, quote: `<p>${intro.map(escape).join('<br>')}</p>${quote ? `<blockquote type="cite" style="${QUOTE_STYLE}">${original.html}</blockquote>` : original.html}` }
  }
  const plain = plainAsMarkdown(original.text)
  const lines = quote ? plain.split('\n').map((line) => `> ${line}`).join('\n') : `\n${plain}`
  return { text: `${text}\n\n${plainAsMarkdown(intro.join('\n'))}\n${lines}` }
}

const asHtml = (text: string) => `<div style="white-space:pre-wrap">${escape(text)}</div>`

const originalOf = (message: Message, part?: string): Original =>
  part ? { text: part, ...(message.html && { html: asHtml(part) }) } : { text: message.text, ...(message.html && { html: bodyOf(message.html) }) }

const forwardedHeader = (message: Message) => [
  t('From: {from}', { from: formatPerson(message.from) }),
  t('Date: {date}', { date: when(message) }),
  t('Subject: {subject}', { subject: message.subject }),
  t('To: {to}', { to: list(message.to) }),
]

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

function repliedTo(message: Message, own: (p: Person) => boolean): Person[] {
  if (!own(message.from)) return message.replyTo.length ? message.replyTo : [message.from]
  const others = message.to.filter((p) => !own(p))
  return others.length ? others : message.to
}

function answeringOf(kind: ReplyKind, message: Message, own: (p: Person) => boolean): NonNullable<Draft['answering']> {
  const lower = (people: Person[]) => [...new Set(people.map((p) => p.address?.toLowerCase()).filter((a): a is string => Boolean(a)))]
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
  const from = identityFor(message, account, identities) ?? identities.find((i) => i.source === 'shared' && i.email === sharedBy?.toLowerCase())?.email
  return replyDraft(kind, message, account, signatureOf(signatures, account.id, from), from, part, { isOwn: ownBy([account.email, ...identities.map((i) => i.email)]), ...about })
}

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
