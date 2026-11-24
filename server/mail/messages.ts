// Reading messages from the server: list summaries, text, HTML, inline images, raw source, and the full parsed message for the reader.
import { Splitter } from '@zone-eu/mailsplit'
import { bareId, isRobot, ownBy, peopleIn } from '../text/addresses.ts'
import { addressesOf } from './identities.ts'
import { fromMail } from '../contacts/saved-names.ts'
import { simpleParser, type Attachment as ParsedAttachment, type ParsedMail } from 'mailparser'
import { pgpIdentities, smimeIdentities } from '../trust/own-keys.ts'
import { withWoke } from './woken.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import { keysOf, learn, learnGossip, learnKey, learnKeyFiles } from '../trust/keys.ts'
import { listIdOf } from './lists.ts'
import { isCalendarFile } from './filekinds.ts'
import { headerIn, headOf, textOfBytes } from '../text/mime.ts'
import * as pgp from '../trust/pgp.ts'
import { originOf } from './forwarded.ts'
import { previewOf } from './preview.ts'
import * as reach from '../net/reach.ts'
import * as smime from '../trust/smime.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { connection, inMailbox, logOut, pack, type MailAccount } from './imap.ts'
import { providerOf } from './providers.ts'
import { listedId, withFiles } from './listed.ts'
import type { FetchMessageObject, ImapFlow, MessageStructureObject } from 'imapflow'
import type { Security } from '../api/trust.js'

export type Fetched = FetchMessageObject

export type Part = MessageStructureObject

/** An attachment as `parse` returns it; `alternative` marks a version of the body rather than a file. */
export type Attachment = ParsedAttachment & { alternative?: boolean }

/** A message as `message` parses it: `security` is the S/MIME or PGP result, `offline` means it came from the cache (without `flags`). */
export type Parsed = Omit<ParsedMail, 'attachments'> & { attachments: Attachment[]; security: Security | null; flags?: Set<string>; kept?: boolean; offline?: boolean }

type ImagePart = { cid: string; part: string; type: string; encoding: string; size: number }

export type Image = { cid: string; type: string; data: Buffer }

// The plain text stored per message, as fetched by the sync and the new-mail watcher: only the start of the body.
export const BODY_MOST = 64 * 1024

export function references(m: Pick<Fetched, 'headers'>) {
  return headerIn(m.headers?.toString() ?? '', 'references')?.match(/<[^<>\s]+>/g) ?? []
}

const HTML_MOST = 1024 * 1024 // maximum encoded HTML size the cache stores per message

const IMAGE_MOST = 512 * 1024 // maximum encoded size of an inline image part to be stored

const IMAGES_MOST = 2 * 1024 * 1024 // maximum encoded size of all stored inline images of one message

const SOURCE_MOST = 50 * 1024 * 1024 // maximum message size for storing its raw source

const SOURCES_AT_ONCE = 8 * 1024 * 1024 // maximum total size of sources fetched in one batch

/**
 * The headers that mark mailing-list or machine-sent mail, which the split inbox files under Other: any value, one of
 * `values`, or any value but `not`.
 */
export const BULK_HEADERS: { name: string; values?: string[]; not?: string }[] = [
  { name: 'list-id' },
  { name: 'list-unsubscribe' },
  { name: 'precedence', values: ['bulk', 'list', 'junk'] },
  { name: 'auto-submitted', not: 'no' },
]

const BULK = new RegExp(BULK_HEADERS.map(({ name, values, not }) => `^${name}:${values ? `\\s*(?:${values.join('|')})\\b` : not ? `\\s*(?!${not}\\b)\\S` : ''}`).join('|'), 'im')

// A message with attachments is almost always multipart/mixed.
export const ATTACHED = 'multipart/mixed'

/**
 * List summaries of messages. With `full` (as stored in the cache) they also carry the Cc recipients and whether there
 * are attachments.
 */
export function summaries(account: MailAccount, folder: string, fetched: Fetched[], { full = false } = {}) {
  const inDrafts = isDrafts(account.id, folder)
  const isOwn = ownBy(addressesOf(account))
  return Promise.all(
    fetched.map(async (m) => ({
      id: listedId({ accountId: account.id, folder, uid: m.uid }),
      accountId: account.id,
      folder,
      uid: m.uid,
      messageId: m.envelope?.messageId ?? null,
      // The messages this one answers, nearest last; the conversation is found through them.
      parents: [...new Set([...references(m), m.envelope?.inReplyTo].filter((id): id is string => Boolean(id)))],
      threadId: m.threadId ?? null,
      emailId: m.emailId ?? null,
      from: fromMail(m.envelope?.from?.[0] ?? {}),
      to: (m.envelope?.to ?? []).map(fromMail),
      subject: m.envelope?.subject ?? '',
      // Arrival time, as Gmail shows it: it matches the order pages are fetched in, which a sender's Date header may not.
      date: arrivedAt(m),
      ...flagFieldsOf(flagsOf(m, inDrafts)),
      ...(m.labels && { labels: ownLabels(m.labels) }),
      bulk: isBulk(isOwn, m),
      // The List-Id of the list it came through; muted lists are matched by it.
      ...withList(m),
      ...(await shown(m)),
      ...withFiles(filesIn(m.bodyStructure)),
      ...(full && {
        cc: (m.envelope?.cc ?? []).map(fromMail),
        bcc: (m.envelope?.bcc ?? []).map(fromMail),
        replyTo: (m.envelope?.replyTo ?? []).map(fromMail),
        attachment: new RegExp(`^content-type:\\s*${ATTACHED}`, 'im').test(m.headers?.toString() ?? ''),
        zone: zoneIn(m.headers?.toString() ?? ''),
        ...(m.bodyStructure && { meeting: aboutMeeting(m) }),
      }),
    })),
  ).then((list) => withWoke(account.id, list))
}

/**
 * Arrival time as an ISO string: the server's INTERNALDATE (ImapFlow passes it through as text when unparseable), else
 * the Date header, else 1970-01-01, so one bad message doesn't fail the whole fetch.
 */
const arrivedAt = (m: Pick<Fetched, 'internalDate' | 'envelope'>) => {
  for (const when of [m.internalDate, m.envelope?.date]) {
    const date = new Date(when ?? NaN)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return new Date(0).toISOString()
}

const withList = (m: Pick<Fetched, 'headers'>) => {
  const list = listIdOf(m.headers?.toString() ?? '')
  return list ? { list } : {}
}

const flagFieldsOf = (flags: Set<string>) => Object.fromEntries(Object.entries(cache.FLAG_FIELDS).map(([flag, field]) => [field, flags.has(flag)])) as Record<cache.FlagField, boolean>

/**
 * A message's flags, adding \\Draft for drafts that Gmail only labels as such: in All Mail (where a conversation's
 * messages are found) Gmail sets no \\Draft flag, only the label. In Drafts (`inDrafts`) it gives neither, since a
 * folder's own label is omitted; everything there is still a draft.
 */
export function flagsOf(m: { flags?: Iterable<string>; labels?: Iterable<string> }, inDrafts = false) {
  const flags = new Set(m.flags ?? [])
  if (inDrafts || [...(m.labels ?? [])].some((l) => l === '\\Draft' || l === '\\Drafts')) flags.add('\\Draft')
  return flags
}

/** Whether `folder` is the account's Drafts folder, per the last folder listing. */
export const isDrafts = (accountId: string, folder: string) => cached.keptFolderFor(accountId, 'drafts') === folder

/** A Gmail message's user-created labels as folder paths, excluding system labels like \\Inbox and \\Important. */
export const ownLabels = (labels: Iterable<string>) => [...labels].filter((l) => !l.startsWith('\\')).sort()

function isBulk(isOwn: (p: { address?: string }) => boolean, m: Pick<Fetched, 'envelope' | 'headers'>) {
  const from = m.envelope?.from?.[0]?.address?.toLowerCase() ?? ''
  return !isOwn({ address: from }) && (BULK.test(m.headers?.toString() ?? '') || isRobot(from))
}

/**
 * The sender's UTC offset from the Date header ("+0200"), or '' if absent: "-0000" means unknown, and of RFC 822's zone
 * names only UT and GMT are still sent, both meaning "+0000".
 */
export function zoneIn(headers: string) {
  const zone = headers.match(/^date:.*\s([+-]\d{4}|UTC?|GMT)\s*(?:\([^)]*\)\s*)?$/im)?.[1]?.toUpperCase() ?? ''
  return zone === '-0000' ? '' : /^[+-]/.test(zone) ? zone : zone && '+0000'
}

/** The list's preview line of a message and, for a forward, the sender of the forwarded mail. */
async function shown(m: Fetched) {
  const text = await bodyText(m)
  const subject = m.envelope?.subject ?? ''
  const origin = originOf(text, subject)
  return { snippet: previewOf(text, '', subject), ...(origin && { origin }) }
}

/**
 * The attachments a message carries, from its BODYSTRUCTURE: [{ name, size, type }]. Excludes inline images shown by an
 * HTML part (parts of multipart/related after its first) and an invitation's calendar part.
 */
export function filesIn(part: Part | undefined, inline = false): { name: string; size: number; type: string }[] {
  if (!part) return []
  if (part.childNodes) return part.childNodes.flatMap((child, i) => filesIn(child, inline || (part.type === 'multipart/related' && i > 0)))
  const name = part.dispositionParameters?.filename ?? part.parameters?.name
  // Apple Mail sends files as named inline parts; those are listed as attachments too.
  const attached = part.disposition === 'attachment' || (!inline && Boolean(name))
  if (!attached || (!name && isCalendarFile({ contentType: part.type }))) return []
  // A part's reported size is its encoded size; base64 uses four bytes per three.
  const size = part.encoding === 'base64' ? Math.floor((part.size ?? 0) * 0.75) : (part.size ?? 0)
  return [{ name: name ?? 'attachment', size, type: part.type }]
}

/**
 * Whether a message concerns a meeting (invitation, reply or cancellation): it has a calendar part or .ics file, or
 * Exchange's Content-Class header says so.
 */
export function aboutMeeting(m: Pick<Fetched, 'bodyStructure' | 'headers'>) {
  const calendar = (part: Part): boolean =>
    isCalendarFile({ contentType: part.type, filename: part.dispositionParameters?.filename ?? part.parameters?.name }) || (part.childNodes ?? []).some(calendar)
  return /^content-class:\s*urn:content-classes:calendarmessage/im.test(m.headers?.toString() ?? '') || (m.bodyStructure ? calendar(m.bodyStructure) : false)
}

/** The HTML part of a message from its BODYSTRUCTURE, or null: in multipart/alternative the HTML alternative, never an attachment. */
function htmlPart(part: Part | undefined): (Part & { part: string }) | null {
  if (!part || part.disposition === 'attachment') return null
  if (part.childNodes) {
    for (const child of part.childNodes) {
      const found = htmlPart(child)
      if (found) return found
    }
    return null
  }
  // A single-part message is addressed as part 1.
  return part.type === 'text/html' ? { ...part, part: part.part ?? '1' } : null
}

/**
 * The decoded HTML of messages by UID, on a connection with their folder open; inline images from other parts are not
 * included. '' for a message without HTML or with more than HTML_MOST of it.
 */
export async function htmlOf(client: ImapFlow, uids: number[]) {
  const html = new Map(uids.map((uid) => [uid, '']))
  const parts: Map<number, Part & { part: string }> = new Map()
  for (const m of await client.fetchAll(pack(uids), { uid: true, bodyStructure: true }, { uid: true })) {
    const part = htmlPart(m.bodyStructure)
    if (part && (part.size ?? 0) <= HTML_MOST) parts.set(m.uid, part)
  }
  // Messages whose HTML is the same part number are fetched in one request.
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

/** A part's Content-ID without angle brackets, lower-cased, matching what `cid:` references use. */
export const contentId = (part: Pick<Part, 'id'>) => (part.id && bareId(part.id).trim().toLowerCase()) || null

/**
 * The image parts that the message's HTML references by `cid:` and mailparser exposes (image/png etc., not
 * image/svg+xml), from its BODYSTRUCTURE, at most IMAGE_MOST each and IMAGES_MOST in total.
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
 * Raw messages by UID with their BODYSTRUCTURE ({ source, bodyStructure }), on a connection with their folder open, for
 * the cache to store. Messages larger than SOURCE_MOST are skipped, and fetching is batched a few MB at a time since
 * each may be large.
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
 * Derives what the cache stores besides the raw source, from the source itself (the same results the individual fetches
 * give): `body`, the plain text (bodyText, up to BODY_MOST); `html` without inline image parts (htmlOf); `images`, those
 * parts (imagesOf); and `files`, the attachment names (filesIn).
 */
export async function piecesOf({ source, bodyStructure }: { source: Buffer; bodyStructure: Part | undefined }) {
  const parsed = await simpleParser(source, { ...PARSING, keepCidLinks: true }).catch(() => null)
  const part = htmlPart(bodyStructure)
  const html = part && (part.size ?? 0) <= HTML_MOST ? parsed?.html || '' : ''
  const byCid = new Map((parsed?.attachments ?? []).map((a) => [contentId({ id: a.cid }), a]))
  const images = imageParts(bodyStructure, html).flatMap((p) => {
    const found = byCid.get(p.cid)
    return found ? [{ cid: p.cid, type: p.type, data: found.content }] : []
  })
  return { body: textOf(parsed).slice(0, BODY_MOST), headers: headOf(source.toString('utf8')), html, images, files: filesIn(bodyStructure) }
}

/**
 * Inline images that messages' HTML references from their own parts, on a connection with their folder open. `wanting`
 * is [{ uid, html }]; the result maps each UID to decoded [{ cid, type, data }] (empty if none). Remote images are not
 * fetched.
 */
export async function imagesOf(client: ImapFlow, wanting: { uid: number; html: string }[]) {
  const images = new Map(wanting.map((w) => [w.uid, ([] as Image[])]))
  const html = new Map(wanting.map((w) => [w.uid, w.html]))
  const parts: Map<number, ImagePart[]> = new Map()
  for (const m of await client.fetchAll(pack(wanting.map((w) => w.uid)), { uid: true, bodyStructure: true }, { uid: true })) {
    const found = imageParts(m.bodyStructure, html.get(m.uid) ?? '')
    if (found.length) parts.set(m.uid, found)
  }
  // Messages with the same part numbers are fetched in one request.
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

/** The plain text of a message fetched with only the start of its body (as the SUMMARY and BODY fetches return it). */
export async function bodyText(m: Pick<Fetched, 'bodyParts' | 'headers'>) {
  const text = m.bodyParts?.values().next().value
  if (!text) return ''
  // The content-type headers tell the parser how the truncated body is encoded and split into parts.
  // Some servers omit the blank line that ends them, without which the body would be parsed as more headers.
  const headers = (m.headers?.toString() ?? '').trimEnd()
  return textOf(await simpleParser(Buffer.concat([Buffer.from(`${headers}\r\n\r\n`), text]), PARSING).catch(() => null))
}

/** What the cache keeps of a message fetched with BODY: the start of its plain text, and its headers. */
export const textAndHead = async (m: Pick<Fetched, 'bodyParts' | 'headers'>) => ({ body: (await bodyText(m)).slice(0, BODY_MOST), headers: headOf(m.headers?.toString() ?? '') })

// For the plain text of HTML mail: images and links are rendered with bracketed text that carries no information, and a mailto link shows only the bare address.
const textOf = (parsed: ParsedMail | null) => (parsed?.text ?? '').replace(/\[(?:(?:https?|mailto|cid):[^\]]*|[^\s[\]@]+@[^\s[\]]+)\]/g, '')

// Keeps a delivery report's part as an attachment for bounce.ts instead of appending it as text to the message.
const PARSING = { keepDeliveryStatus: true }

/**
 * The full parsed message. S/MIME- or PGP-signed or encrypted mail is parsed by its inner content, and `security` carries
 * the smime.ts/pgp.ts result (null for other mail). Reading it leaves it unread. From the server it comes with its
 * `flags`; from the copy (`kept`) only when it asks for a read receipt, which the server is asked for whether one was sent.
 */
export function message(account: MailAccount, path: string, uid: number | string) {
  const fromCopy = async (bytes: Buffer): Promise<Parsed> => {
    const message = await parsed(bytes)
    const flags = message.headers.has('disposition-notification-to') ? await serverFlags(account, path, uid).catch(() => undefined) : undefined
    return Object.assign(message, { kept: true, flags })
  }
  return keptFirst(account, path, uid, fromCopy, () =>
    inMailbox(account, path, async (client) => {
      const fetched = await client.fetchOne(String(uid), { source: true, flags: true }, { uid: true })
      if (!fetched || !fetched.source) throw new Error(t('This message is gone; it may have been moved.'))
      // The flags are fetched with it; they record whether a read receipt was sent.
      return parsed(fetched.source, fetched.flags)
    }),
  )
}

/** Parses a message's raw bytes into the shape `message` returns, with `flags`. */
async function parsed(bytes: Buffer, flags?: Set<string>): Promise<Parsed> {
  const keys = smimeIdentities()
  const opened = await smime.open(bytes, { keys, anchors: keys.flatMap((k) => k.certificates.slice(1)) })
  // A valid signature supplies the signer's certificate, used to encrypt replies to them.
  if (opened.signer) learn(opened.signer)
  if (opened.security) return withKeys(Object.assign(await parse(opened.source), { security: opened.security, flags }))
  const own = pgpIdentities()
  const { source, security, autocrypt, gossip } = await pgp.open(bytes, { keys: own.map((k) => k.key), keysFor: (address) => [...keysOf(address), ...own.filter((k) => k.addresses.includes(address)).map((k) => k.publicKey)] })
  // An Autocrypt header does the same for PGP.
  if (autocrypt) await learnKey(autocrypt.address, autocrypt.key)
  // And the other recipients' keys, carried in the inner Autocrypt-Gossip headers.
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
 * `fromKept(bytes)` of the message as the copy keeps it, which never changes under its UID; `fromServer()` only for a
 * message the copy doesn't keep whole. The server isn't tried while it is known to be down, nor for a placeholder UID (a
 * negative one, of a message moved offline), which it doesn't know yet.
 */
async function keptFirst<T>(account: MailAccount, path: string, uid: number | string, fromKept: (bytes: Buffer) => T | Promise<T>, fromServer: () => Promise<T>): Promise<T> {
  const kept = cache.keptSource(account.id, path, Number(uid))
  if (kept) return fromKept(kept)
  if (Number(uid) < 0 || reach.isDown(account.id)) throw Object.assign(new Error(t('{account} can’t be reached.', { account: accountName(account) })), { code: 'ENOTFOUND' })
  return fromServer()
}

/** A message's flags on the server, without its content. */
const serverFlags = (account: MailAccount, path: string, uid: number | string) =>
  inMailbox(account, path, async (client) => (await client.fetchOne(String(uid), { flags: true }, { uid: true }) || null)?.flags)

/** The message, after storing the sender's public key from an attached .asc file, if any. */
export async function withKeys<P extends Pick<ParsedMail, 'from' | 'attachments'>>(parsed: P) {
  await learnKeyFiles(peopleIn(parsed.from)[0]?.address?.toLowerCase(), parsed.attachments)
  return parsed
}

/** The raw message including headers, without marking it read. */
export async function source(account: MailAccount, path: string, uid: number | string) {
  const bytes = await original(account, path, uid)
  if (!bytes) throw new Error(t('This message is gone; it may have been moved.'))
  return textOfBytes(bytes)
}

/**
 * One raw message as bytes, without marking it read; null if it is gone. Uses the shared connection because hosts count
 * each connection against the account; `sources` opens its own for reading many.
 */
export function original(account: MailAccount, path: string, uid: number | string) {
  return keptFirst(account, path, uid, (bytes) => bytes, () =>
    inMailbox(account, path, async (client) => (await client.fetchOne(String(uid), { source: true }, { uid: true }) || null)?.source ?? null),
  )
}

/**
 * Every message in `path` (or those with `uids`) as raw source with `internalDate` and `flags`, and on Gmail with its
 * `labels`; doesn't mark them read. What the copy keeps whole comes first, from the copy; the server sends the rest. Uses
 * a dedicated connection so reading a large folder doesn't block other requests.
 */
export async function* sources(account: MailAccount, path: string, uids?: number[], { labels = false } = {}) {
  const client = await connection(account)
  try {
    const lock = await client.getMailboxLock(path, { readOnly: true })
    try {
      if (!client.mailbox || !client.mailbox.exists || uids?.length === 0) return
      const about = { uid: true, internalDate: true, flags: true, labels: labels && providerOf(account).labels } as const
      const unkept: number[] = []
      for (const m of await client.fetchAll(uids ? pack(uids) : '1:*', about, { uid: Boolean(uids) })) {
        const source = cache.keptSource(account.id, path, m.uid)
        if (source) yield { ...m, source }
        else unkept.push(m.uid)
      }
      if (unkept.length) yield* client.fetch(pack(unkept), { ...about, source: true }, { uid: true })
    } finally {
      lock.release()
    }
  } finally {
    await logOut(client)
  }
}
