import { simpleParser } from 'mailparser'
import MimeNode from 'nodemailer/lib/mime-node'
import { readData, writeData } from '../files.ts'
import { settings } from '../settings.ts'
import { groups, valueOf } from './bounce.ts'

/*
 * Read receipts (Message Disposition Notifications, RFC 8098). A message asks for one with a Disposition-Notification-To
 * header. The receipt is a multipart/report with a line of text, a message/disposition-notification part (what happened
 * to the message, e.g. displayed) and the headers of the original. Settings → General chooses whether Dispatch asks
 * first, always sends, or never sends. After a receipt is sent or refused, the message gets the $MDNSent keyword
 * (RFC 3503) so no mail app asks again; it is also stored locally for servers without keywords:
 * { [Message-ID]: 'sent' | 'refused' }.
 */

export type ParsedMail = import('mailparser').ParsedMail
export type AddressObject = import('mailparser').AddressObject

export const receiptsAnswered = (): { [messageId: string]: 'sent' | 'refused' } => readData('receipts.json', {})
export const saveReceipt = (messageId: string, how: 'sent' | 'refused') => writeData('receipts.json', { ...receiptsAnswered(), [messageId]: how })

const REPORT = /^message\/(global-)?disposition-notification$/i
const HEADERS = /^text\/(rfc822|global)-headers$/i

const people = (field: AddressObject | AddressObject[] | undefined) => [field ?? []].flat().flatMap((a) => a.value ?? [])
const header = (parsed: ParsedMail, name: string) => (parsed.headers?.get(name) as AddressObject | undefined)

/** Where the message asks for its receipt to be sent ({ address, name }), or null if it doesn't ask. */
export function askedBy(parsed: ParsedMail) {
  const [asked] = people(header(parsed, 'disposition-notification-to'))
  return asked?.address ? { address: asked.address.toLowerCase(), name: asked.name ?? '' } : null
}

/**
 * Whether to offer a receipt: { address, name, auto } when the message asks for one, isn't from the user, and no receipt
 * was sent or refused (locally, or per the server's `flags` set by another app). Null otherwise, and always when receipts
 * are off. `auto` (send without asking) needs the Always setting and the conditions RFC 8098 allows: the receipt address
 * matches the Return-Path, the user is a direct To/Cc recipient, and nothing makes it `careful`. Otherwise the user is asked.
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
 * Builds the receipt MIME for a message that asks for one, from `from` (the user's address the message was sent to).
 * `automatically` marks it as sent by the setting rather than by the user's choice. It reports the message as displayed
 * and includes identifying headers of the original, but none that reveal its route.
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
    // RFC 3834: marks machine-sent mail so it isn't answered by auto-replies.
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
 * The receipt a message reports, or null for other mail: { by, disposition, original: { messageId, subject, date } | null }.
 * `by` is the responding address; `disposition` is 'displayed', 'deleted' (unopened), or 'dispatched' / 'processed'
 * (forwarded or handled without being shown).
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

/** Whether an attachment is part of the receipt itself (the report or the headers); its card shows these instead of files. */
export const isReceiptPart = (attachment: { contentType: string }) => REPORT.test(attachment.contentType) || HEADERS.test(attachment.contentType)
