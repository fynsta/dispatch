import { XMLParser } from 'fast-xml-parser'
import MailComposer from 'nodemailer/lib/mail-composer/index.js'
import pst from 'pst-extractor'
import yauzl from 'yauzl'
import type { PSTFolder, PSTMessage } from 'pst-extractor'
import type { ZipFile } from 'yauzl'
import type { FileMessage } from './mailfiles.ts'

/*
 * Outlook's archives, which hold a whole mailbox with its folders: the .pst (and .ost) Outlook for Windows exports, and
 * the .olm Outlook for Mac does. Neither keeps mail as it was sent, so each message is written anew as MIME: with the
 * headers it arrived with where the archive kept them, else with what it says of sender, recipients, date and IDs; its
 * text, its HTML, its files and messages attached to it. Each comes as mailfiles.js gives messages, with `folders`, the
 * names of the folders it was in, from the archive's top, which an import makes again.
 */

const { PSTFile, PSTAttachment } = pst

type Person = string | { name: string; address: string }
type File = { filename: string; content: Buffer; contentType?: string; cid?: string }

/**
 * Whether the start of a file says it is one of Outlook's: a .pst or .ost starts with !BDN, an .olm is a ZIP.
 */
export function archiveKind(head: Buffer): 'pst' | 'olm' | null {
  if (head.length >= 4 && head.toString('latin1', 0, 4) === '!BDN') return 'pst'
  if (head.length >= 4 && head.readUInt32LE(0) === 0x04034b50) return 'olm'
  return null
}

/**
 * The messages of the archive at `path`, of `kind` as archiveKind says.
 */
export function archiveMessages(kind: 'pst' | 'olm', path: string) {
  return kind === 'pst' ? pstMessages(path) : olmMessages(path)
}

// ——— .pst ———

// Message properties pst-extractor has no name for: the sender's SMTP address, where the sender's own is an Exchange one
// (/O=…/OU=…), the flag (2: flagged), and what ties a message to its conversation.
const SENDER_SMTP = 0x5d01
const FLAG_STATUS = 0x1090
const IN_REPLY_TO = 0x1042
const REFERENCES = 0x1039

/**
 * Every message in a .pst or .ost, folder by folder. The archive's folders hang from its root beside search folders,
 * which only point at mail elsewhere, so only the branch holding the most mail is read, as Outlook shows it; folders of
 * calendars, contacts, tasks and notes are left out, and so is what is not mail in the others.
 */
export async function* pstMessages(path: string) {
  const file = new PSTFile(path)
  try {
    const root = file.getRootFolder()
    const branches = subfolders(root)
    const top = branches.length ? branches.reduce((most, b) => (mailIn(b) > mailIn(most) ? b : most)) : root
    yield* folderMessages(top, [])
  } finally {
    file.close()
  }
}

const subfolders: (folder: PSTFolder) => PSTFolder[] = (folder): PSTFolder[] => (folder.hasSubfolders ? folder.getSubFolders() : [])
const isMailFolder = (folder: PSTFolder) => !folder.containerClass || /^IPF\.Note/i.test(folder.containerClass)
const mailIn: (folder: PSTFolder) => number = (folder): number => (isMailFolder(folder) ? folder.contentCount : 0) + subfolders(folder).reduce((n, f) => n + mailIn(f), 0)

async function* folderMessages(folder: PSTFolder, names: string[]): AsyncGenerator<FileMessage> {
  if (isMailFolder(folder) && folder.contentCount > 0) {
    for (let item = folder.getNextChild(); item; item = folder.getNextChild()) {
      if (!/^IPM\.(Note|Schedule|Post)/i.test(item.messageClass ?? '')) continue
      yield { ...(await pstMessage(item)), folders: names }
    }
  }
  for (const child of subfolders(folder)) yield* folderMessages(child, [...names, child.displayName])
}

async function pstMessage(m: PSTMessage): Promise<FileMessage> {
  const flagged = item(m, 'getIntItem', FLAG_STATUS) === 2
  const date = m.clientSubmitTime ?? m.messageDeliveryTime ?? undefined
  const content = { text: m.body || undefined, html: m.bodyHTML || undefined, attachments: await pstAttachments(m) }
  const headers = (m.transportMessageHeaders ?? '').trim()
  let raw
  if (/^[\w-]+:/m.test(headers) && /^from:/im.test(headers)) {
    // Mail that came in keeps the headers it came with; only its body, and what says how it is made, are written anew.
    raw = withHeaders(await compose({ ...content, date }), headers)
  } else {
    const people = (type: number) => recipients(m).filter((r) => r.type === type).map((r) => r.person)
    raw = await compose({
      ...content,
      from: person(m.senderName, item(m, 'getStringItem', SENDER_SMTP) || m.senderEmailAddress),
      to: people(1),
      cc: people(2),
      bcc: people(3),
      subject: m.subject,
      date,
      messageId: m.internetMessageId || undefined,
      inReplyTo: item(m, 'getStringItem', IN_REPLY_TO) || undefined,
      references: item(m, 'getStringItem', REFERENCES) || undefined,
    })
  }
  return { raw, messageId: messageIdIn(raw), seen: m.isRead, flagged, date: date ?? undefined }
}

/**
 * pst-extractor reads every property but names only some; the others are asked for by number.
 */
function item(m: PSTMessage, kind: 'getIntItem' | 'getStringItem', id: number): any {
  try {
    return (m as any)[kind](id)
  } catch {
    return undefined
  }
}

function recipients(m: PSTMessage) {
  const found = []
  for (let i = 0; i < m.numberOfRecipients; i++) {
    const r = m.getRecipient(i)
    if (r) found.push({ type: r.recipientType, person: person(r.displayName, r.smtpAddress || r.emailAddress) })
  }
  return (found.filter((r) => r.person) as { type: number, person: Person }[])
}

/**
 * An Exchange address (/O=ORG/OU=…/CN=…) is no address to write to; then only the name is kept, if it is one.
 */
function person(name: string | undefined, address: string | undefined): Person | null {
  const usable = address && address.includes('@') ? address : null
  if (!usable) return name && name.includes('@') ? name : null
  return name && name !== usable ? { name, address: usable } : usable
}

async function pstAttachments(m: PSTMessage) {
  const files: File[] = []
  for (let i = 0; i < m.numberOfAttachments; i++) {
    const a = m.getAttachment(i)
    const name = a.longFilename || a.filename || `Attachment ${i + 1}`
    if (a.attachMethod === PSTAttachment.ATTACHMENT_METHOD_EMBEDDED && a.embeddedPSTMessage) {
      const inner = await pstMessage(a.embeddedPSTMessage)
      files.push({ filename: `${a.embeddedPSTMessage.subject || name}.eml`, content: inner.raw, contentType: 'message/rfc822' })
      continue
    }
    const stream = a.fileInputStream
    if (!stream) continue
    const content = Buffer.alloc(Number(stream.length))
    stream.readCompletely(content)
    files.push({ filename: name, content, contentType: a.mimeTag || undefined, cid: a.contentId || undefined })
  }
  return files
}

// ——— .olm ———

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (name) => ['email', 'emailAddress', 'messageAttachment'].includes(name),
})
const text = (value: any) => (value == null ? '' : typeof value === 'object' ? String(value['#text'] ?? '') : String(value))

/**
 * Every message in an .olm, a ZIP in which each message is a file of XML under its folder:
 * Accounts/<address>/com.microsoft.__Messages/Inbox/message_00000.xml, or Local/… for On My Computer. Its files lie
 * apart in the ZIP, where the message's XML points. With more than one account in it, each account's folders go in a
 * folder named after it. Times are UTC, written without saying so.
 */
export async function* olmMessages(path: string): AsyncGenerator<FileMessage> {
  const zip = await promised<ZipFile>((done) => yauzl.open(path, { lazyEntries: true, autoClose: false }, done))
  try {
    const entries: Map<string, unknown> = new Map()
    await new Promise((resolve, reject) => {
      zip.on('entry', (entry: { fileName: string }) => (entries.set(entry.fileName, entry), zip.readEntry()))
      zip.on('end', resolve)
      zip.on('error', reject)
      zip.readEntry()
    })
    const read: (name: string) => false | Promise<Buffer> = (name): false | Promise<Buffer> => entries.has(name) && promised<AsyncIterable<Buffer>>((done) => zip.openReadStream(entries.get(name), done)).then(collect)
    const messages = [...entries.keys()]
      .map((name) => /^(.*?)\/?com\.microsoft\.__Messages\/(.*)\/[^/]*message[^/]*\.xml$/i.exec(name))
      .filter((m) => m !== null)
      .sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }))
    const places = new Set(messages.map(([, place]) => place))
    for (const [name, place, folders] of messages) {
      const own = folders.split('/').filter(Boolean)
      const names = places.size > 1 ? [placeName(place), ...own] : own
      const parsed = xml.parse((await (read(name) as Promise<Buffer>)).toString('utf8'))
      for (const email of parsed.emails?.email ?? parsed.email ?? []) yield { ...(await olmMessage(email, read)), folders: names }
    }
  } finally {
    zip.close()
  }
}

const placeName = (place: string) => (/^Local$/i.test(place) ? 'On My Computer' : place.split('/').filter(Boolean).at(-1) || 'Mail')

async function olmMessage(email: any, read: (name: string) => false | Promise<Buffer>): Promise<FileMessage> {
  const people: (field: string) => Person[] = (field): Person[] =>
    (email[field]?.emailAddress ?? []).map((a: any) => person(a.OPFContactEmailAddressName, a.OPFContactEmailAddressAddress)).filter((p: Person | null) => p !== null)
  const time = text(email.OPFMessageCopySentTime) || text(email.OPFMessageCopyReceivedTime)
  const date = time ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(time) ? time : `${time}Z`) : undefined
  const files: File[] = []
  for (const a of email.OPFMessageCopyAttachmentList?.messageAttachment ?? []) {
    const content = a.OPFAttachmentURL && (await read(a.OPFAttachmentURL))
    if (content) files.push({ filename: a.OPFAttachmentName || 'Attachment', content, contentType: a.OPFAttachmentContentType || undefined, cid: a.OPFAttachmentContentID || undefined })
  }
  const raw = await compose({
    from: people('OPFMessageCopyFromAddresses')[0] ?? people('OPFMessageCopySenderAddress')[0],
    to: people('OPFMessageCopyToAddresses'),
    cc: people('OPFMessageCopyCCAddresses'),
    bcc: people('OPFMessageCopyBCCAddresses'),
    replyTo: people('OPFMessageCopyReplyToAddresses')[0],
    subject: text(email.OPFMessageCopySubject),
    date: date && !Number.isNaN(date.getTime()) ? date : undefined,
    messageId: text(email.OPFMessageCopyMessageID) || undefined,
    inReplyTo: text(email.OPFMessageCopyInReplyTo) || undefined,
    references: text(email.OPFMessageCopyReferences) || undefined,
    text: text(email.OPFMessageCopyBody) || undefined,
    html: text(email.OPFMessageCopyHTMLBody) || undefined,
    attachments: files,
  })
  // Whether it was read is said; whether it was flagged, in the versions that write it.
  const flag = text(email.OPFMessageGetFlagStatus ?? email.OPFMessageGetIsFlagged)
  return { raw, messageId: messageIdIn(raw), seen: text(email.OPFMessageGetIsRead) !== '0', flagged: flag === '1' || flag === '2', date: date && !Number.isNaN(date.getTime()) ? date : undefined }
}

// ——— writing MIME ———

/**
 * A message written as MIME by Nodemailer, from its fields; one without text or HTML gets an empty text.
 */
function compose(fields: { from?: Person | null; to?: Person[]; cc?: Person[]; bcc?: Person[]; replyTo?: Person; subject?: string; date?: Date; messageId?: string; inReplyTo?: string; references?: string; text?: string; html?: string; attachments: File[] }): Promise<Buffer> {
  const options = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length)))
  if (!options.text && !options.html) options.text = ''
  // Mail written before is kept as it was: no Message-ID or date made up for it where it had none.
  const unsaid = [!fields.messageId && 'message-id', !fields.date && 'date'].filter((name) => typeof name === 'string')
  return new MailComposer(options)
    .compile()
    .build()
    .then((raw: Buffer) => (unsaid.length ? stripHeaders(raw, unsaid) : raw))
}

function promised<T>(start: (done: (error: Error | null, value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => start((error, value) => (error ? reject(error) : resolve(value))))
}

const collect = async (stream: AsyncIterable<Buffer>) => {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return Buffer.concat(chunks)
}

const HOW_MADE = /^(content-[\w-]+|mime-version):/i

/**
 * The headers a message came with, in place of those `composed` was written with, but for those saying how its body is made.
 */
export function withHeaders(composed: Buffer, headers: string) {
  const end = composed.indexOf('\r\n\r\n')
  const own = unfold(composed.toString('latin1', 0, end)).filter((h) => HOW_MADE.test(h))
  // Outlook keeps the header block as it came, at times with a line of its own about it, which is not a header.
  const kept = unfold(headers.replace(/\r?\n/g, '\r\n')).filter((h) => /^[\x21-\x39\x3b-\x7e]+:/.test(h) && !HOW_MADE.test(h))
  return Buffer.concat([Buffer.from([...kept, ...own].join('\r\n'), 'utf8'), composed.subarray(end)])
}

// Header lines, each with the lines it was folded onto.
function unfold(block: string) {
  const lines: string[] = []
  for (const line of block.split('\r\n')) {
    if (/^[ \t]/.test(line) && lines.length) lines[lines.length - 1] += `\r\n${line}`
    else if (line) lines.push(line)
  }
  return lines
}

function stripHeaders(raw: Buffer, names: string[]) {
  const end = raw.indexOf('\r\n\r\n')
  const kept = unfold(raw.toString('latin1', 0, end)).filter((h) => !names.includes(h.slice(0, h.indexOf(':')).toLowerCase()))
  return Buffer.concat([Buffer.from(kept.join('\r\n'), 'latin1'), raw.subarray(end)])
}

const messageIdIn = (raw: Buffer) => {
  const end = raw.indexOf('\r\n\r\n')
  return /^message-id:[ \t]*(<[^>]+>)/im.exec(raw.toString('latin1', 0, end === -1 ? raw.length : end))?.[1] ?? null
}
