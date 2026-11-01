import { simpleParser } from 'mailparser'
import MimeNode from 'nodemailer/lib/mime-node'
import { readData, writeData } from '../files.ts'
import { settings } from '../settings.ts'
import { groups, valueOf } from './bounce.ts'

/*
 * Read receipts, as RFC 8098 has them (Message Disposition Notifications). Mail that asks for one says where to send it in
 * a Disposition-Notification-To header; the receipt is a multipart/report with a line of text, a
 * message/disposition-notification part saying what became of the message (displayed, when it was opened), and the
 * headers of the message it is about. Settings → General says whether Dispatch asks before sending one, sends them, or
 * never does. Once one is sent or refused, the message gets the $MDNSent keyword (RFC 3503), so no mail app asks again,
 * and it is noted on this Mac too, for servers that keep no keywords: { [Message-ID]: 'sent' | 'refused' }.
 */

export type ParsedMail = import('mailparser').ParsedMail
export type AddressObject = import('mailparser').AddressObject

export const receiptsAnswered = (): { [messageId: string]: 'sent' | 'refused' } => readData('receipts.json', {})
export const saveReceipt = (messageId: string, how: 'sent' | 'refused') => writeData('receipts.json', { ...receiptsAnswered(), [messageId]: how })

const REPORT = /^message\/(global-)?disposition-notification$/i
const HEADERS = /^text\/(rfc822|global)-headers$/i

const people = (field: AddressObject | AddressObject[] | undefined) => [field ?? []].flat().flatMap((a) => a.value ?? [])
const header = (parsed: ParsedMail, name: string) => (parsed.headers?.get(name) as AddressObject | undefined)

/**
 * Where a parsed message asks for its receipt to go: { address, name }, or null when it doesn't ask.
 */
export function askedBy(parsed: ParsedMail) {
  const [asked] = people(header(parsed, 'disposition-notification-to'))
  return asked?.address ? { address: asked.address.toLowerCase(), name: asked.name ?? '' } : null
}

/**
 * Whether to offer a receipt for a parsed message: { address, name, auto }, where it asks for one, isn't the user's own,
 * and none has been sent or refused, here (`flags`, the server's) or by another mail app; null otherwise, and always
 * with receipts turned off. `auto` sends it without asking, with receipts set to Always, but only where RFC 8098 lets a
 * mail app: it goes back to where the mail came from (its Return-Path), and the mail was written to the user (To or Cc),
 * with nothing about it to be `careful` of. Otherwise it is asked, as for Ask.
 */
export function receiptAsked(parsed: ParsedMail, { flags, own = [], careful = false }: { flags?: Set<string>; own?: string[]; careful?: boolean } = {}) {
  const how = settings().receipts ?? 'ask'
  const asked = askedBy(parsed)
  if (how === 'never' || !asked) return null
  if (flags?.has('$MDNSent') || (parsed.messageId && receiptsAnswered()[parsed.messageId])) return null
  const mine: Set<string | undefined> = new Set(own.map((a) => a.toLowerCase()))
  if (mine.has(people(parsed.from)[0]?.address?.toLowerCase())) return null
  const returnPath = people(header(parsed, 'return-path'))[0]?.address?.toLowerCase()
  const toUser = [...people(parsed.to), ...people(parsed.cc)].some((p) => mine.has(p.address?.toLowerCase()))
  return { ...asked, auto: how === 'always' && !careful && toUser && returnPath === asked.address }
}

const quoted = (name: string, address: string) => (name ? `"${name.replace(/(["\\])/g, '\\$1')}" <${address}>` : address)

/**
 * The receipt for a parsed message, as MIME, from `from` ({ name, address }), the user's address it was written to:
 * sent `automatically`, by the setting, or as the user chose. It says the message was displayed, and carries the headers
 * that tell which message it was, but none that say where it went on its way. Only for a message that asks for one.
 */
export async function receiptFor(parsed: ParsedMail, from: { name: string; address: string }, { automatically = false } = {}) {
  const asked = (askedBy(parsed) as NonNullable<ReturnType<typeof askedBy>>)
  const subject = parsed.subject ?? ''
  const node = new MimeNode('multipart/report; report-type=disposition-notification')
  node.setHeader({
    from: quoted(from.name, from.address),
    to: quoted(asked.name, asked.address),
    subject: `Read: ${subject}`,
    ...(parsed.messageId && { 'in-reply-to': parsed.messageId, references: [parsed.references, parsed.messageId].flat().filter(Boolean).join(' ') }),
    // Mail sent without anyone writing it says so (RFC 3834), so it isn't answered by an auto-reply in turn.
    ...(automatically && { 'auto-submitted': 'auto-replied' }),
  })
  const date = parsed.date ? ` on ${parsed.date.toUTCString()}` : ''
  node
    .createChild('text/plain; charset=utf-8')
    .setContent(
      `This is a receipt for the mail you sent to ${from.address}${date}${subject ? `, “${subject}”` : ''}.\r\n\r\nIt says the message was shown on their screen; not that it was read or understood.\r\n`,
    )
  node
    .createChild('message/disposition-notification')
    .setContent(
      [
        'Reporting-UA: Dispatch',
        `Final-Recipient: rfc822;${from.address}`,
        ...(parsed.messageId ? [`Original-Message-ID: ${parsed.messageId}`] : []),
        `Disposition: ${automatically ? 'automatic-action/MDN-sent-automatically' : 'manual-action/MDN-sent-manually'}; displayed`,
        '',
      ].join('\r\n'),
    )
  const kept = (parsed.headerLines ?? []).filter((h) => ['from', 'to', 'cc', 'subject', 'date', 'message-id'].includes(h.key))
  node.createChild('text/rfc822-headers').setContent(`${kept.map((h) => h.line).join('\r\n')}\r\n`)
  return node.build()
}

/**
 * What a parsed message says, if it is a receipt: { by, disposition, original: { messageId, subject, date } | null },
 * `by` the address it is from, `disposition` 'displayed' (opened), 'deleted' (deleted unopened), 'dispatched' or
 * 'processed' (passed on, or handled, without being shown); null for other mail.
 */
export async function receiptOf(parsed: ParsedMail) {
  const part = parsed.attachments?.find((a) => REPORT.test(a.contentType))
  if (!part) return null
  const [fields = {}] = groups(part.content.toString('utf8'))
  const disposition = (String(fields.disposition ?? '').split(';').at(-1) as string)
    .split('/')[0]
    .trim()
    .toLowerCase()
  if (!disposition) return null
  const by = (valueOf(fields['final-recipient'] || fields['original-recipient']) || people(parsed.from)[0]?.address || '').toLowerCase()
  const attached = parsed.attachments.find((a) => HEADERS.test(a.contentType))
  const headers = attached && (await simpleParser(attached.content).catch(() => null))
  const messageId = fields['original-message-id'] || headers?.messageId || null
  const original = messageId || headers ? { messageId, subject: headers?.subject ?? '', date: headers?.date?.toISOString() ?? null } : null
  return { by, disposition, original }
}

/** Whether an attachment is a receipt's own, which its card shows in place of files: the report and the headers. */
export const isReceiptPart = (attachment: { contentType: string }) => REPORT.test(attachment.contentType) || HEADERS.test(attachment.contentType)
