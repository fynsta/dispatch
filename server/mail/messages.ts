import { Splitter, type MimeNode } from '@zone-eu/mailsplit'
import { bareId, isRobot, ownBy, peopleIn } from '../text/addresses.ts'
import { addressesOf, ownAddresses } from './identities.ts'
import { fromMail } from '../contacts/saved-names.ts'
import { simpleParser, type Attachment as ParsedAttachment, type ParsedMail } from 'mailparser'
import { pgpIdentities, smimeIdentities } from '../trust/own-keys.ts'
import { withWoke } from './woken.ts'
import * as cache from './cache.ts'
import * as cacheSources from './cacheSources.ts'
import * as cached from './cacheReading.ts'
import { keysOf, learn, learnGossip, learnKey, learnKeyFiles } from '../trust/keys.ts'
import { listIdOf } from './lists.ts'
import { isCalendarFile } from './filekinds.ts'
import { markdownToHtml } from '../text/markdownToHtml.ts'
import { entity, headerIn, headOf, senderOf, textOfBytes } from '../text/mime.ts'
import { Incoming } from '../trust/incoming.ts'
import * as pgp from '../trust/pgp.ts'
import { originOf } from './forwarded.ts'
import { previewOf } from './preview.ts'
import * as reach from '../net/reach.ts'
import * as smime from '../trust/smime.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { connection, fetchUid, inMailbox, logOut, pack, type MailAccount } from './imap.ts'
import { labelsAreFolders } from './providers.ts'
import { listedId, withFiles } from './listed.ts'
import type { FetchMessageObject, ImapFlow, MessageStructureObject } from 'imapflow'
import type { Security } from '../api/mail.ts'

export type Fetched = FetchMessageObject

export type Part = MessageStructureObject

export type Attachment = ParsedAttachment & { alternative?: boolean }

export type Parsed = Omit<ParsedMail, 'attachments'> & { attachments: Attachment[]; security: Security | null; flags?: Set<string>; kept?: boolean; offline?: boolean }

type ImagePart = { cid: string; part: string; type: string; encoding: string; size: number }

export type Image = { cid: string; type: string; data: Buffer }

export const BODY_MOST = 64 * 1024

export function references(m: Pick<Fetched, 'headers'>) {
  return headerIn(m.headers?.toString() ?? '', 'references')?.match(/<[^<>\s]+>/g) ?? []
}

const HTML_MOST = 1024 * 1024

const IMAGE_MOST = 512 * 1024

const IMAGES_MOST = 2 * 1024 * 1024

const SOURCE_MOST = 50 * 1024 * 1024

const SOURCES_AT_ONCE = 8 * 1024 * 1024

export const BULK_HEADERS: { name: string; values?: string[]; not?: string }[] = [
  { name: 'list-id' },
  { name: 'list-unsubscribe' },
  { name: 'precedence', values: ['bulk', 'list', 'junk'] },
  { name: 'auto-submitted', not: 'no' },
]

const BULK = new RegExp(BULK_HEADERS.map(({ name, values, not }) => `^${name}:${values ? `\\s*(?:${values.join('|')})\\b` : not ? `\\s*(?!${not}\\b)\\S` : ''}`).join('|'), 'im')

export const ATTACHED = 'multipart/mixed'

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
      parents: [...new Set([...references(m), m.envelope?.inReplyTo].filter((id): id is string => Boolean(id)))],
      threadId: m.threadId ?? null,
      emailId: m.emailId ?? null,
      from: fromMail(m.envelope?.from?.[0] ?? {}),
      to: (m.envelope?.to ?? []).map(fromMail),
      subject: m.envelope?.subject ?? '',
      date: arrivedAt(m),
      ...flagFieldsOf(flagsOf(m, inDrafts)),
      ...(m.labels && { labels: ownLabels(m.labels) }),
      bulk: isBulk(isOwn, m),
      ...withList(m),
      ...(await shown(m, flagsOf(m, inDrafts).has('\\Draft'))),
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

// ImapFlow passes INTERNALDATE through as text when it can't parse it.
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

// In All Mail Gmail sets no \Draft flag, only the label; in Drafts it gives neither, since a folder's own label is omitted.
export function flagsOf(m: { flags?: Iterable<string>; labels?: Iterable<string> }, inDrafts = false) {
  const flags = new Set(m.flags ?? [])
  if (inDrafts || [...(m.labels ?? [])].some((l) => l === '\\Draft' || l === '\\Drafts')) flags.add('\\Draft')
  return flags
}

export const isDrafts = (accountId: string, folder: string) => cached.folderList(accountId)?.byRole('drafts')?.path === folder

export const ownLabels = (labels: Iterable<string>) => [...labels].filter((l) => !l.startsWith('\\')).sort()

function isBulk(isOwn: (p: { address?: string }) => boolean, m: Pick<Fetched, 'envelope' | 'headers'>) {
  const from = m.envelope?.from?.[0]?.address?.toLowerCase() ?? ''
  return !isOwn({ address: from }) && (BULK.test(m.headers?.toString() ?? '') || isRobot(from))
}

// "-0000" means unknown, and of RFC 822's zone names only UT and GMT are still sent, both "+0000".
export function zoneIn(headers: string) {
  const zone = headers.match(/^date:.*\s([+-]\d{4}|UTC?|GMT)\s*(?:\([^)]*\)\s*)?$/im)?.[1]?.toUpperCase() ?? ''
  return zone === '-0000' ? '' : /^[+-]/.test(zone) ? zone : zone && '+0000'
}

async function shown(m: Fetched, isDraft: boolean) {
  const text = await bodyText(m)
  const subject = m.envelope?.subject ?? ''
  const origin = originOf(text, subject)
  return { snippet: isDraft ? previewOf('', markdownToHtml(text), subject) : previewOf(text, '', subject), ...(origin && { origin }) }
}

const nameOf = (part: Part) => part.dispositionParameters?.filename ?? part.parameters?.name

export function filePartsIn(part: Part | undefined, inline = false): Part[] {
  if (!part) return []
  if (part.childNodes) return part.childNodes.flatMap((child, i) => filePartsIn(child, inline || (part.type === 'multipart/related' && i > 0)))
  const name = nameOf(part)
  // Apple Mail sends files as named inline parts.
  const attached = part.disposition === 'attachment' || (!inline && Boolean(name))
  return attached && (name || !isCalendarFile({ contentType: part.type })) ? [part] : []
}

export function fileOf(part: Part) {
  const size = part.encoding === 'base64' ? Math.floor((part.size ?? 0) * 0.75) : (part.size ?? 0)
  return { name: nameOf(part) ?? 'attachment', size, type: part.type }
}

export const filesIn = (part: Part | undefined) => filePartsIn(part).map(fileOf)

export function aboutMeeting(m: Pick<Fetched, 'bodyStructure' | 'headers'>) {
  const calendar = (part: Part): boolean =>
    isCalendarFile({ contentType: part.type, filename: nameOf(part) }) || (part.childNodes ?? []).some(calendar)
  return /^content-class:\s*urn:content-classes:calendarmessage/im.test(m.headers?.toString() ?? '') || (m.bodyStructure ? calendar(m.bodyStructure) : false)
}

function htmlPart(part: Part | undefined): (Part & { part: string }) | null {
  if (!part || part.disposition === 'attachment') return null
  if (part.childNodes) {
    for (const child of part.childNodes) {
      const found = htmlPart(child)
      if (found) return found
    }
    return null
  }
  return part.type === 'text/html' ? { ...part, part: part.part ?? '1' } : null
}

export async function htmlOf(client: ImapFlow, uids: number[]) {
  const html = new Map(uids.map((uid) => [uid, '']))
  const parts: Map<number, Part & { part: string }> = new Map()
  for (const m of await client.fetchAll(pack(uids), { uid: true, bodyStructure: true }, { uid: true })) {
    const part = htmlPart(m.bodyStructure)
    if (part && (part.size ?? 0) <= HTML_MOST) parts.set(m.uid, part)
  }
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

export const contentId = (part: Pick<Part, 'id'>) => (part.id && bareId(part.id).trim().toLowerCase()) || null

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

export async function imagesOf(client: ImapFlow, wanting: { uid: number; html: string }[]) {
  const images = new Map(wanting.map((w) => [w.uid, ([] as Image[])]))
  const html = new Map(wanting.map((w) => [w.uid, w.html]))
  const parts: Map<number, ImagePart[]> = new Map()
  for (const m of await client.fetchAll(pack(wanting.map((w) => w.uid)), { uid: true, bodyStructure: true }, { uid: true })) {
    const found = imageParts(m.bodyStructure, html.get(m.uid) ?? '')
    if (found.length) parts.set(m.uid, found)
  }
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

export async function bodyText(m: Pick<Fetched, 'bodyParts' | 'headers'>) {
  const text = m.bodyParts?.values().next().value
  if (!text) return ''
  // Some servers omit the blank line that ends the headers, without which the body would be parsed as more headers.
  const headers = (m.headers?.toString() ?? '').trimEnd()
  return textOf(await simpleParser(Buffer.concat([Buffer.from(`${headers}\r\n\r\n`), text]), PARSING).catch(() => null))
}

export const textAndHead = async (m: Pick<Fetched, 'bodyParts' | 'headers'>) => ({ body: (await bodyText(m)).slice(0, BODY_MOST), headers: headOf(m.headers?.toString() ?? '') })

// The text of HTML mail renders images and links with bracketed text that carries no information.
const textOf = (parsed: ParsedMail | null) => (parsed?.text ?? '').replace(/\[(?:(?:https?|mailto|cid):[^\]]*|[^\s[\]@]+@[^\s[\]]+)\]/g, '')

const PARSING = { keepDeliveryStatus: true }

export function message(account: MailAccount, path: string, uid: number | string) {
  const fromCopy = async (bytes: Buffer): Promise<Parsed> => {
    const message = await parsed(account, bytes)
    const flags = message.headers.has('disposition-notification-to') ? await serverFlags(account, path, uid).catch(() => undefined) : undefined
    return Object.assign(message, { kept: true, flags })
  }
  return keptFirst(account, path, uid, fromCopy, (given) =>
    inMailbox(account, path, async (client) => {
      const fetched = await fetchUid(client, given, { source: true, flags: true })
      if (!fetched || !fetched.source) throw new Error(t('This message is gone; it may have been moved.'))
      return parsed(account, fetched.source, fetched.flags)
    }),
  )
}

async function parsed(account: MailAccount, bytes: Buffer, flags?: Set<string>): Promise<Parsed> {
  const forged = isForged(account, bytes)
  const { source, security, autocrypt, gossip } = await opened(bytes, forged)
  const mail = Object.assign(await parse(source), { security, flags })
  if (forged) return mail
  if (autocrypt) await learnKey(autocrypt.address, autocrypt.key)
  for (const { address, key } of gossip) await learnGossip(address, key)
  await learnKeyFiles(peopleIn(mail.from)[0]?.address?.toLowerCase(), mail.attachments)
  return mail
}

function isForged(account: MailAccount, bytes: Buffer) {
  const { headers } = entity(bytes)
  return Incoming.headed(headers.join('\r\n'), { address: senderOf(headers) }, account, ownAddresses()).check() === 'failed'
}

async function opened(bytes: Buffer, forged: boolean): ReturnType<typeof pgp.open> {
  const keys = smimeIdentities()
  const { source, security, signer } = await smime.open(bytes, { keys, anchors: keys.flatMap((k) => k.certificates.slice(1)) })
  if (signer) learn(signer)
  if (security) return { source, security, autocrypt: null, gossip: [] }
  const own = pgpIdentities()
  return pgp.open(bytes, { keys: own.map((k) => k.key), keysFor: (address) => [...keysOf(address), ...own.filter((k) => k.addresses.includes(address)).map((k) => k.publicKey)], forged })
}

export async function parse(source: Buffer): Promise<Omit<ParsedMail, 'attachments'> & { attachments: Attachment[] }> {
  const [mail, versions] = await Promise.all([simpleParser(source, PARSING), alternatives(source)])
  for (const a of mail.attachments as Attachment[]) if (a.partId && versions.has(a.partId)) a.alternative = true
  return mail
}

async function alternatives(source: Buffer) {
  const found = new Set<string>()
  const splitter = new Splitter()
  splitter.end(source)
  for await (const chunk of splitter) {
    if (chunk.type !== 'node' || !chunk.parentNode || chunk.parentNode.contentType !== 'multipart/alternative') continue
    found.add(partNumberOf(chunk))
  }
  return found
}

export const partNumberOf = ({ partNr }: Pick<MimeNode, 'partNr'>) => (partNr || []).filter((nr) => typeof nr === 'number').join('.')

let givenUid = async (_accountId: string, _path: string, uid: number): Promise<number | null> => uid
export const findGivenUids = (find: typeof givenUid) => void (givenUid = find)

async function keptFirst<T>(account: MailAccount, path: string, uid: number | string, fromKept: (bytes: Buffer) => T | Promise<T>, fromServer: (given: number) => Promise<T>): Promise<T> {
  const kept = cacheSources.keptSource(account.id, path, Number(uid))
  if (kept) return fromKept(kept)
  const given = reach.isDown(account.id) ? Number(uid) : await givenUid(account.id, path, Number(uid))
  if (given === null) throw new Error(t('This message is gone; it may have been moved.'))
  if (given < 0 || reach.isDown(account.id)) throw Object.assign(new Error(t('{account} can’t be reached.', { account: accountName(account) })), { code: 'ENOTFOUND' })
  return fromServer(given)
}

const serverFlags = (account: MailAccount, path: string, uid: number | string) =>
  inMailbox(account, path, async (client) => (await fetchUid(client, uid, { flags: true }))?.flags)

export async function source(account: MailAccount, path: string, uid: number | string) {
  const bytes = await original(account, path, uid)
  if (!bytes) throw new Error(t('This message is gone; it may have been moved.'))
  return textOfBytes(bytes)
}

export function original(account: MailAccount, path: string, uid: number | string) {
  return keptFirst(account, path, uid, (bytes) => bytes, (given) =>
    inMailbox(account, path, async (client) => (await fetchUid(client, given, { source: true }))?.source ?? null),
  )
}

export async function* sources(account: MailAccount, path: string, uids?: number[], { labels = false } = {}) {
  const client = await connection(account)
  try {
    const lock = await client.getMailboxLock(path, { readOnly: true })
    try {
      if (!client.mailbox || !client.mailbox.exists || uids?.length === 0) return
      const about = { uid: true, internalDate: true, flags: true, labels: labels && labelsAreFolders(account) } as const
      const unkept: number[] = []
      for (const m of await client.fetchAll(uids ? pack(uids) : '1:*', about, { uid: Boolean(uids) })) {
        const source = cacheSources.keptSource(account.id, path, m.uid)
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
