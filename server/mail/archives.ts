import { XMLParser } from 'fast-xml-parser'
import MailComposer from 'nodemailer/lib/mail-composer/index.js'
import pst from 'pst-extractor'
import yauzl from 'yauzl'
import type { PSTFolder, PSTMessage } from 'pst-extractor'
import type { ZipFile } from 'yauzl'
import { messageIdIn, withHeaders, withoutHeaders } from '../text/mime.ts'
import type { FileMessage } from './mailfiles.ts'
import { isZip } from './filekinds.ts'

const { PSTFile, PSTAttachment } = pst

type Person = string | { name: string; address: string }
type File = { filename: string; content: Buffer; contentType?: string; cid?: string }

export function archiveKind(head: Buffer): 'pst' | 'olm' | null {
  if (head.length >= 4 && head.toString('latin1', 0, 4) === '!BDN') return 'pst'
  if (isZip(head)) return 'olm'
  return null
}

export function archiveMessages(kind: 'pst' | 'olm', path: string) {
  return kind === 'pst' ? pstMessages(path) : olmMessages(path)
}

// pst-extractor names only some message properties; these are requested by numeric ID.
const SENDER_SMTP = 0x5d01
const FLAG_STATUS = 0x1090
const IN_REPLY_TO = 0x1042
const REFERENCES = 0x1039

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

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (name) => ['email', 'emailAddress', 'messageAttachment'].includes(name),
})
const text = (value: any) => (value == null ? '' : typeof value === 'object' ? String(value['#text'] ?? '') : String(value))

// An .olm writes times in UTC without a zone marker.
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
  // Only versions of Outlook for Mac that write the flagged state have it; the read state is always present.
  const flag = text(email.OPFMessageGetFlagStatus ?? email.OPFMessageGetIsFlagged)
  return { raw, messageId: messageIdIn(raw), seen: text(email.OPFMessageGetIsRead) !== '0', flagged: flag === '1' || flag === '2', date: date && !Number.isNaN(date.getTime()) ? date : undefined }
}

function compose(fields: { from?: Person | null; to?: Person[]; cc?: Person[]; bcc?: Person[]; replyTo?: Person; subject?: string; date?: Date; messageId?: string; inReplyTo?: string; references?: string; text?: string; html?: string; attachments: File[] }): Promise<Buffer> {
  const options = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length)))
  if (!options.text && !options.html) options.text = ''
  const unsaid = [!fields.messageId && 'message-id', !fields.date && 'date'].filter((name) => typeof name === 'string')
  return new MailComposer(options)
    .compile()
    .build()
    .then((raw: Buffer) => withoutHeaders(raw, (name) => unsaid.includes(name)))
}

function promised<T>(start: (done: (error: Error | null, value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => start((error, value) => (error ? reject(error) : resolve(value))))
}

const collect = async (stream: AsyncIterable<Buffer>) => {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return Buffer.concat(chunks)
}

