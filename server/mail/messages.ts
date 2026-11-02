// Messages as the server gives them: their summaries for lists, their text, HTML and images, their source, and a message as the reader opens it.
import { Splitter } from '@zone-eu/mailsplit'
import { simpleParser } from 'mailparser'
import { pgpIdentities, smimeIdentities } from '../trust/own-keys.ts'
import { woken } from './woken.ts'
import * as cache from './cache.ts'
import { keysOf, learn, learnGossip, learnKey, learnKeyFiles } from '../trust/keys.ts'
import { listIdOf } from './lists.ts'
import * as pgp from '../trust/pgp.ts'
import { originOf } from './forwarded.ts'
import { previewOf } from './preview.ts'
import * as reach from '../reach.ts'
import * as smime from '../trust/smime.ts'
import { t } from '../words.ts'
import { connection, inMailbox, pack } from './imap.ts'

export type MailAccount = import('./imap.ts').MailAccount

export type ImapFlow = import('imapflow').ImapFlow

export type Fetched = import('imapflow').FetchMessageObject

export type Part = import('imapflow').MessageStructureObject

export type ParsedMail = import('mailparser').ParsedMail

/** An attachment as `parse` gives it: `alternative`, a version of the body rather than a file. */
export type Attachment = import('mailparser').Attachment & { alternative?: boolean }

/** A message as `message` parses it: `security` is what S/MIME or PGP found, `offline` that the copy gave it, without `flags`. */
export type Parsed = Omit<ParsedMail, 'attachments'> & { attachments: Attachment[]; security: import('../api/trust.js').Security | null; flags?: Set<string>; offline?: boolean }

export type ImagePart = { cid: string; part: string; type: string; encoding: string; size: number }

export type Image = { cid: string; type: string; data: Buffer }

// The plain text kept of a message, as the sync fetches it and the watcher of new mail too: the start of its body.
export const BODY_MOST = 64 * 1024

export const ROBOT = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?)\b/i

export function references(m: Pick<Fetched, 'headers'>) {
  const header = m.headers?.toString().match(/^references:(.*(?:\r?\n[ \t].*)*)/im)?.[1] ?? ''
  return header.match(/<[^<>\s]+>/g) ?? []
}

export const HTML_MOST = 1024 * 1024 // the most HTML a message's copy keeps, as encoded

export const IMAGE_MOST = 512 * 1024 // the most an image of a message's own parts may be, as encoded, to be kept

export const IMAGES_MOST = 2 * 1024 * 1024 // and all of one message's, as encoded

export const SOURCE_MOST = 50 * 1024 * 1024 // the most a message may be to be kept as it came

const SOURCES_AT_ONCE = 8 * 1024 * 1024 // the most of them fetched together

// Mail that came through a list or that a machine sent, which the split inbox puts under Other.
export const BULK = /^(?:list-id|list-unsubscribe):|^precedence:\s*(?:bulk|list|junk)\b|^auto-submitted:\s*(?!no\b)\S/im

/**
 * Messages as the list shows them. With `full`, as the copy on this Mac keeps them, also with whom they were copied to,
 * and whether they have attachments: a message with attachments is, nearly always, multipart/mixed.
 */
export function summaries(account: MailAccount, folder: string, fetched: Fetched[], { full = false } = {}) {
  const wokeAt = new Map(woken().filter((w) => w.accountId === account.id && w.folder === folder).map((w) => [w.messageId, w.at]))
  const inDrafts = isDrafts(account.id, folder)
  return Promise.all(
    fetched.map(async (m) => ({
      id: `${account.id}:${folder}:${m.uid}`,
      accountId: account.id,
      folder,
      uid: m.uid,
      messageId: m.envelope?.messageId ?? null,
      // The messages this one answers, nearest last; its conversation is found through them.
      parents: [...new Set([...references(m), m.envelope?.inReplyTo].filter((id): id is string => Boolean(id)))],
      threadId: m.threadId ?? null,
      emailId: m.emailId ?? null,
      from: m.envelope?.from?.[0] ?? {},
      to: m.envelope?.to ?? [],
      subject: m.envelope?.subject ?? '',
      // Arrival time, as Gmail shows it: it agrees with the order pages are fetched in, which a sender's Date header need not.
      date: arrivedAt(m),
      // A message back from snoozing sorts by when it came back, as new mail would; it keeps its own date.
      woke: wokeAt.get((m.envelope?.messageId as string)) ?? null,
      seen: m.flags?.has('\\Seen') ?? false,
      starred: m.flags?.has('\\Flagged') ?? false,
      draft: flagsOf(m, inDrafts).has('\\Draft'),
      answered: m.flags?.has('\\Answered') ?? false,
      forwarded: m.flags?.has('$Forwarded') ?? false,
      ...(m.labels && { labels: ownLabels(m.labels) }),
      bulk: isBulk(account, m),
      // The list it came through, by its List-Id, which a muted list is known by.
      ...withList(m),
      ...(await shown(m)),
      ...(full && {
        cc: m.envelope?.cc ?? [],
        bcc: m.envelope?.bcc ?? [],
        replyTo: m.envelope?.replyTo ?? [],
        attachment: /^content-type:\s*multipart\/mixed/im.test(m.headers?.toString() ?? ''),
        zone: zoneIn(m.headers?.toString() ?? ''),
        ...(m.bodyStructure && { meeting: aboutMeeting(m) }),
      }),
    })),
  )
}

/**
 * When a message arrived, as ISO text: the server's INTERNALDATE, which ImapFlow hands on as it came when it is no date it can read,
 * else the Date header, else the start of 1970, so that one such message does not fail the whole fetch it is in.
 */
export const arrivedAt = (m: Pick<Fetched, 'internalDate' | 'envelope'>) => {
  for (const when of [m.internalDate, m.envelope?.date]) {
    const date = new Date(when ?? NaN)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return new Date(0).toISOString()
}

export const withList = (m: Pick<Fetched, 'headers'>) => {
  const list = listIdOf(m.headers?.toString() ?? '')
  return list ? { list } : {}
}

/**
 * A message's flags, with \\Draft for a draft Gmail labels so: in All Mail, where a conversation's messages are found,
 * Gmail gives a draft no \\Draft flag, only its label. In Drafts, `inDrafts`, it gives neither, as a folder's own label
 * is left out: what is there is a draft all the same.
 */
export function flagsOf(m: { flags?: Iterable<string>; labels?: Iterable<string> }, inDrafts = false) {
  const flags = new Set(m.flags ?? [])
  if (inDrafts || [...(m.labels ?? [])].some((l) => l === '\\Draft' || l === '\\Drafts')) flags.add('\\Draft')
  return flags
}

/** Whether `folder` is the account's Drafts, as its folders were last listed. */
export const isDrafts = (accountId: string, folder: string) =>
  (cache.folderList(accountId) ?? []).some((f: import('../api/mail.js').Folder) => f.path === folder && f.role === 'drafts')

/** The labels of the user's own of a Gmail message, by their folders' paths: not Gmail's \\Inbox, \\Important and the like. */
export const ownLabels = (labels: Iterable<string>) => [...labels].filter((l) => !l.startsWith('\\')).sort()

export function isBulk(account: MailAccount, m: Pick<Fetched, 'envelope' | 'headers'>) {
  const from = m.envelope?.from?.[0]?.address?.toLowerCase() ?? ''
  return from !== account.email && (BULK.test(m.headers?.toString() ?? '') || ROBOT.test(from))
}

/**
 * The sender's offset from UTC as their Date header gives it, "+0200", or '' where it gives none: "-0000" says it is
 * unknown, and of the zone names RFC 822 allowed only UT and GMT are still sent, both "+0000".
 */
export function zoneIn(headers: string) {
  const zone = headers.match(/^date:.*\s([+-]\d{4}|UTC?|GMT)\s*(?:\([^)]*\)\s*)?$/im)?.[1]?.toUpperCase() ?? ''
  return zone === '-0000' ? '' : /^[+-]/.test(zone) ? zone : zone && '+0000'
}

/**
 * The list's line of a message, and for a forward, whom the mail it passes on is from.
 */
async function shown(m: Fetched) {
  const text = await bodyText(m)
  const subject = m.envelope?.subject ?? ''
  const origin = originOf(text, subject)
  return { snippet: previewOf(text, '', subject), ...(origin && { origin }) }
}

/**
 * The files a message carries, from its BODYSTRUCTURE: [{ name, size, type }], as the reader lists them, so without
 * the images an HTML part shows inline (the parts of multipart/related after its first) and an invitation's calendar part.
 */
export function filesIn(part: Part | undefined, inline = false): { name: string; size: number; type: string }[] {
  if (!part) return []
  if (part.childNodes) return part.childNodes.flatMap((child, i) => filesIn(child, inline || (part.type === 'multipart/related' && i > 0)))
  const name = part.dispositionParameters?.filename ?? part.parameters?.name
  // Apple Mail sends files as inline parts with a name, which the reader lists too.
  const attached = part.disposition === 'attachment' || (!inline && Boolean(name))
  if (!attached || (!name && part.type === 'text/calendar')) return []
  // A part's size is that of its encoding; base64 takes four bytes for three.
  const size = part.encoding === 'base64' ? Math.floor((part.size ?? 0) * 0.75) : (part.size ?? 0)
  return [{ name: name ?? 'attachment', size, type: part.type }]
}

/**
 * Whether a message is about a meeting (an invitation, an answer to one, a cancelling): it carries a calendar part or an
 * .ics file, or, as Exchange marks one, its Content-Class says so.
 */
export function aboutMeeting(m: Pick<Fetched, 'bodyStructure' | 'headers'>) {
  const calendar = (part: Part): boolean =>
    /^(text\/calendar|application\/ics)$/i.test(part.type) || /\.ics$/i.test(part.dispositionParameters?.filename ?? part.parameters?.name ?? '') || (part.childNodes ?? []).some(calendar)
  return /^content-class:\s*urn:content-classes:calendarmessage/im.test(m.headers?.toString() ?? '') || (m.bodyStructure ? calendar(m.bodyStructure) : false)
}

/**
 * The part of a message that is its HTML, from its BODYSTRUCTURE, or null: in multipart/alternative the HTML one, never an attachment.
 */
export function htmlPart(part: Part | undefined): (Part & { part: string }) | null {
  if (!part || part.disposition === 'attachment') return null
  if (part.childNodes) {
    for (const child of part.childNodes) {
      const found = htmlPart(child)
      if (found) return found
    }
    return null
  }
  // A message that is one part has it as part 1.
  return part.type === 'text/html' ? { ...part, part: part.part ?? '1' } : null
}

/**
 * The HTML of messages on a connection with their folder open, by UID: decoded, without the images it shows from its
 * other parts, and '' for a message without HTML or with more than HTML_MOST of it.
 */
export async function htmlOf(client: ImapFlow, uids: number[]) {
  const html = new Map(uids.map((uid) => [uid, '']))
  const parts: Map<number, Part & { part: string }> = new Map()
  for (const m of await client.fetchAll(pack(uids), { uid: true, bodyStructure: true }, { uid: true })) {
    const part = htmlPart(m.bodyStructure)
    if (part && (part.size ?? 0) <= HTML_MOST) parts.set(m.uid, part)
  }
  // Messages whose HTML is the same part are fetched together.
  const byPart = Map.groupBy(parts.keys(), (uid) => (parts.get(uid) as Part & { part: string }).part)
  for (const [key, list] of byPart) {
    for (const m of await client.fetchAll(pack(list), { uid: true, bodyParts: [{ key, maxLength: HTML_MOST }] }, { uid: true })) {
      const body = m.bodyParts?.values().next().value
      const part = parts.get(m.uid)
      if (!body || !part) continue
      const headers = `Content-Type: text/html; charset="${part.parameters?.charset ?? 'utf-8'}"\r\nContent-Transfer-Encoding: ${part.encoding ?? '7bit'}\r\n\r\n`
      const parsed = await simpleParser(Buffer.concat([Buffer.from(headers), body])).catch(() => null)
      html.set(m.uid, parsed?.html || '')
    }
  }
  return html
}

/** The Content-ID of a part without its angle brackets, in lower case, as `cid:` names it. */
export const contentId = (part: Pick<Part, 'id'>) => part.id?.replace(/^<|>$/g, '').trim().toLowerCase() || null

/**
 * The image parts of a message that its HTML names by `cid:` and mailparser shows (image/png and the like, not image/svg+xml), from its BODYSTRUCTURE, within IMAGE_MOST each and IMAGES_MOST all told.
 */
export function imageParts(part: Part | undefined, html: string) {
  const lower = html.toLowerCase()
  const found: ImagePart[] = []
  const walk: (p: Part) => void = (p): void => {
    if (p.childNodes) return p.childNodes.forEach(walk)
    const cid = contentId(p)
    if (!cid || !/^image\/\w+$/i.test(p.type ?? '') || (p.size ?? 0) > IMAGE_MOST) return
    if (found.some((f) => f.cid === cid) || !(lower.includes(`cid:${cid}`) || lower.includes(`cid:${encodeURIComponent(cid)}`))) return
    found.push({ cid, part: p.part ?? '1', type: p.type, encoding: p.encoding ?? '7bit', size: p.size ?? 0 })
  }
  if (part) walk(part)
  let total = 0
  return found.filter((f) => (total += f.size) <= IMAGES_MOST)
}

/**
 * Messages as they came, by UID, with their BODYSTRUCTURE, on a connection with their folder open, for the copy to keep:
 * { source, bodyStructure }. One larger than SOURCE_MOST is left out, and they are fetched a few MB at a time, as each may be large.
 */
export async function sourcesOf(client: ImapFlow, uids: number[]) {
  const sources: Map<number, { source: Buffer; bodyStructure: Part | undefined }> = new Map()
  const sized = (await client.fetchAll(pack(uids), { uid: true, size: true, bodyStructure: true }, { uid: true })).filter((m) => (m.size as number) <= SOURCE_MOST)
  const structures = new Map(sized.map((m) => [m.uid, m.bodyStructure]))
  const batches: { uids: number[]; bytes: number }[] = []
  for (const m of sized) {
    const size = (m.size as number)
    const last = batches.at(-1)
    if (last && last.bytes + size <= SOURCES_AT_ONCE) (last.uids.push(m.uid), (last.bytes += size))
    else batches.push({ uids: [m.uid], bytes: size })
  }
  for (const { uids: batch } of batches) {
    for (const m of await client.fetchAll(pack(batch), { uid: true, source: true }, { uid: true })) {
      if (m.source) sources.set(m.uid, { source: m.source, bodyStructure: structures.get(m.uid) })
    }
  }
  return sources
}

/**
 * What the copy keeps of a message apart from it, worked out from it as it came, as the fetches of each would give it:
 * `body`, its plain text (bodyText, within BODY_MOST); `html`, without the images of its own parts (htmlOf); `images`,
 * those (imagesOf); and `files`, the names of its attachments (filesIn).
 */
export async function piecesOf({ source, bodyStructure }: { source: Buffer; bodyStructure: Part | undefined }) {
  const parsed = await simpleParser(source, { ...PARSING, keepCidLinks: true }).catch(() => null)
  const part = htmlPart(bodyStructure)
  const html = part && (part.size ?? 0) <= HTML_MOST ? parsed?.html || '' : ''
  const byCid = new Map<string, import('mailparser').Attachment>((parsed?.attachments ?? []).filter((a) => a.cid).map((a) => [(a.cid as string).replace(/^<|>$/g, '').trim().toLowerCase(), a]))
  const images = imageParts(bodyStructure, html).flatMap((p) => {
    const found = byCid.get(p.cid)
    return found ? [{ cid: p.cid, type: p.type, data: found.content }] : []
  })
  return { body: textOf(parsed).slice(0, BODY_MOST), html, images, files: filesIn(bodyStructure) }
}

/**
 * The images the HTML of messages shows from their own parts, on a connection with their folder open: `wanting` is
 * [{ uid, html }], and the answer maps each UID to [{ cid, type, data }], decoded; empty for a message with none.
 * Remote images are not fetched: only parts of the message itself.
 */
export async function imagesOf(client: ImapFlow, wanting: { uid: number; html: string }[]) {
  const images = new Map(wanting.map((w) => [w.uid, ([] as Image[])]))
  const html = new Map(wanting.map((w) => [w.uid, w.html]))
  const parts: Map<number, ImagePart[]> = new Map()
  for (const m of await client.fetchAll(pack(wanting.map((w) => w.uid)), { uid: true, bodyStructure: true }, { uid: true })) {
    const found = imageParts(m.bodyStructure, html.get(m.uid) ?? '')
    if (found.length) parts.set(m.uid, found)
  }
  // Messages with the same parts are fetched together.
  const byParts = Map.groupBy(parts.keys(), (uid) => (parts.get(uid) as ImagePart[]).map((p) => p.part).join(','))
  for (const [keys, list] of byParts) {
    const bodyParts = keys.split(',').map((key) => ({ key }))
    for (const m of await client.fetchAll(pack(list), { uid: true, bodyParts }, { uid: true })) {
      for (const p of parts.get(m.uid) ?? []) {
        const body = m.bodyParts?.get(p.part)
        if (!body) continue
        const data = p.encoding.toLowerCase() === 'base64' ? Buffer.from(body.toString('latin1'), 'base64') : body
        if (data.length <= IMAGE_MOST) (images.get(m.uid) as Image[]).push({ cid: p.cid, type: p.type, data })
      }
    }
  }
  return images
}

/**
 * The plain text of a message fetched with the start of its body, as SUMMARY and BODY fetch it.
 */
export async function bodyText(m: Pick<Fetched, 'bodyParts' | 'headers'>) {
  const text = m.bodyParts?.values().next().value
  if (!text) return ''
  // The content-type headers tell the parser how the truncated body is encoded and split into parts.
  // Some servers leave out the blank line that ends them, without which the body would read as more headers.
  const headers = (m.headers?.toString() ?? '').trimEnd()
  return textOf(await simpleParser(Buffer.concat([Buffer.from(`${headers}\r\n\r\n`), text]), PARSING).catch(() => null))
}

// HTML mail's text names its images and links in brackets, which say nothing; a mailto link's is the bare address.
const textOf = (parsed: ParsedMail | null) => (parsed?.text ?? '').replace(/\[(?:(?:https?|mailto|cid):[^\]]*|[^\s[\]@]+@[^\s[\]]+)\]/g, '')

// A delivery report's part stays an attachment, for bounce.ts, rather than showing as text at the end of the message.
export const PARSING = { keepDeliveryStatus: true }

/**
 * The full message, parsed, with its `flags`, which opening marks as read; a `peek`, fetching it ahead of being opened, does not. Mail signed
 * or encrypted with S/MIME or PGP is parsed as it reads inside, and `security` says what smime.js or pgp.js found; null
 * for other mail. While the server can't be reached, the message as the copy keeps it, if it does, `offline` and without flags,
 * which the outbox marks read.
 */
export function message(account: MailAccount, path: string, uid: number | string, { peek = false } = {}) {
  const offline = async (bytes: Buffer) => Object.assign(await parsed(bytes), { offline: true })
  return orKept(account, path, uid, offline, () =>
    inMailbox(account, path, async (client) => {
      const fetched = await client.fetchOne(String(uid), { source: true, flags: true }, { uid: true })
      if (!fetched || !fetched.source) throw new Error(t('This message is gone; it may have been moved.'))
      if (!peek && !fetched.flags?.has('\\Seen')) {
        await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true })
        cache.setFlag(account.id, path, [Number(uid)], '\\Seen', true)
      }
      // Its flags go with it, which say whether a read receipt was sent for it.
      return parsed(fetched.source, fetched.flags)
    }),
  )
}

/**
 * A message's bytes parsed, as `message` gives it, with `flags`.
 */
async function parsed(bytes: Buffer, flags?: Set<string>): Promise<Parsed> {
  const keys = smimeIdentities()
  const opened = await smime.open(bytes, { keys, anchors: keys.flatMap((k) => k.certificates.slice(1)) })
  // A signature that holds brings the certificate to encrypt mail to its signer with.
  if (opened.signer) learn(opened.signer)
  if (opened.security) return withKeys(Object.assign(await parse(opened.source), { security: opened.security, flags }))
  const own = pgpIdentities()
  const { source, security, autocrypt, gossip } = await pgp.open(bytes, { keys: own.map((k) => k.key), keysFor: (address) => [...keysOf(address), ...own.filter((k) => k.addresses.includes(address)).map((k) => k.publicKey)] })
  // So does an Autocrypt header, for PGP.
  if (autocrypt) await learnKey(autocrypt.address, autocrypt.key)
  // And the keys of the others it went to, which it says in the Autocrypt-Gossip headers inside.
  for (const { address, key } of gossip) await learnGossip(address, key)
  return withKeys(Object.assign(await parse(source), { security, flags }))
}

/**
 * A message's source parsed, with the parts mailparser lists as attachments that are versions of its body, those in
 * multipart/alternative other than its text and HTML (Gmail's AMP one, Apple's for the Watch), marked `alternative`.
 */
export async function parse(source: Buffer): Promise<Omit<ParsedMail, 'attachments'> & { attachments: Attachment[] }> {
  const [mail, versions] = await Promise.all([simpleParser(source, PARSING), alternatives(source)])
  for (const a of mail.attachments as Attachment[]) if (a.partId && versions.has(a.partId)) a.alternative = true
  return mail
}

/** The part numbers of the parts of a message in multipart/alternative, numbered as mailparser's `partId`s are. */
async function alternatives(source: Buffer) {
  const found = new Set<string>()
  const splitter = new Splitter()
  splitter.end(source)
  for await (const chunk of splitter) {
    if (chunk.type !== 'node' || !chunk.parentNode || chunk.parentNode.contentType !== 'multipart/alternative') continue
    found.add((chunk.partNr || []).filter((nr: string | number) => typeof nr === 'number').join('.'))
  }
  return found
}

/**
 * What `fromServer()` gives, or while the server can't be reached, `fromKept(bytes)` of the message as the copy keeps it,
 * if it does; without trying the server while it is known to be down.
 */
async function orKept<T>(account: MailAccount, path: string, uid: number | string, fromKept: (bytes: Buffer) => T | Promise<T>, fromServer: () => Promise<T>): Promise<T> {
  const kept = () => cache.keptSource(account.id, path, Number(uid))
  const known = reach.isDown(account.id) && kept()
  if (known) return fromKept(known)
  try {
    return await fromServer()
  } catch (error) {
    const bytes = reach.unreachable(error) && kept()
    if (!bytes) throw error
    return fromKept(bytes)
  }
}

/**
 * The message, having kept the key a file attached to it, a .asc, brings for its sender.
 */
export async function withKeys<P extends Pick<import('mailparser').ParsedMail, 'from' | 'attachments'>>(parsed: P) {
  await learnKeyFiles(parsed.from?.value?.[0]?.address?.toLowerCase(), parsed.attachments)
  return parsed
}

/**
 * The message as it came, headers and all, without marking it read; as the copy keeps it while the server can't be reached.
 */
export function source(account: MailAccount, path: string, uid: number | string) {
  return orKept(account, path, uid, sourceText, () =>
    inMailbox(account, path, async (client) => {
      const fetched = await client.fetchOne(String(uid), { source: true }, { uid: true })
      if (!fetched || !fetched.source) throw new Error(t('This message is gone; it may have been moved.'))
      return sourceText(fetched.source)
    }),
  )
}

/**
 * One message as it came, as bytes, without marking it read; null for one that is gone. Over the connection requests
 * share, as hosts count each connection against the account: `sources` opens its own, for reading out many.
 */
export function original(account: MailAccount, path: string, uid: number | string) {
  return inMailbox(account, path, async (client) => (await client.fetchOne(String(uid), { source: true }, { uid: true }) || null)?.source ?? null)
}

/**
 * A message's bytes as text to read: UTF-8, or where they are not, as 8-bit mail in an older charset is, Windows-1252, which has ä and é where UTF-8 shows �.
 */
export function sourceText(bytes: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/**
 * Every message in `path`, or those with `uids`, as it came, with `internalDate` and `flags`, and on Gmail with `labels` its
 * labels, without marking them read: over a connection of its own, so that reading out a large folder holds up nothing else.
 */
export async function* sources(account: MailAccount, path: string, uids?: number[], { labels = false } = {}) {
  const client = await connection(account)
  try {
    const lock = await client.getMailboxLock(path, { readOnly: true })
    try {
      if (!client.mailbox || !client.mailbox.exists || uids?.length === 0) return
      yield* client.fetch(uids ? pack(uids) : '1:*', { uid: true, source: true, internalDate: true, flags: true, labels: labels && account.kind === 'google' }, { uid: Boolean(uids) })
    } finally {
      lock.release()
    }
  } finally {
    await client.logout().catch(() => {})
  }
}
