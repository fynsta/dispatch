import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import MimeNode from 'nodemailer/lib/mime-node'
import { readData, writeData } from '../files.ts'
import { settings } from '../settings.ts'
import { groups, valueOf } from './reports.ts'
import { formatPerson, ownBy, peopleIn } from '../text/addresses.ts'
import type { Incoming } from '../trust/incoming.ts'
import type { Parsed } from './messages.ts'

const receiptsAnswered = (): { [messageId: string]: 'sent' | 'refused' } => readData('receipts.json', {})
export const saveReceipt = (messageId: string, how: 'sent' | 'refused') => writeData('receipts.json', { ...receiptsAnswered(), [messageId]: how })

const REPORT = /^message\/(global-)?disposition-notification$/i
const HEADERS = /^text\/(rfc822|global)-headers$/i

const header = (parsed: ParsedMail, name: string) => (parsed.headers?.get(name) as AddressObject | undefined)

export function askedBy(parsed: ParsedMail) {
  const [asked] = peopleIn(header(parsed, 'disposition-notification-to'))
  return asked?.address ? { address: asked.address.toLowerCase(), name: asked.name ?? '' } : null
}

export function receiptAsked(incoming: Incoming<Parsed>, careful: boolean) {
  const { mail: parsed } = incoming
  const how = settings().receipts
  const asked = askedBy(parsed)
  if (how === 'never' || !asked || !parsed.flags) return null
  if (parsed.flags.has('$MDNSent') || (parsed.messageId && receiptsAnswered()[parsed.messageId])) return null
  const isOwn = ownBy(incoming.userAddresses)
  if (isOwn(peopleIn(parsed.from)[0] ?? {})) return null
  const returnPath = peopleIn(header(parsed, 'return-path'))[0]?.address?.toLowerCase()
  const toUser = [...peopleIn(parsed.to), ...peopleIn(parsed.cc)].some(isOwn)
  return { ...asked, auto: how === 'always' && !careful && toUser && returnPath === asked.address }
}

export async function receiptFor(parsed: ParsedMail, from: { name: string; address: string }, { automatically }: { automatically: boolean }) {
  const asked = (askedBy(parsed) as NonNullable<ReturnType<typeof askedBy>>)
  const subject = parsed.subject ?? ''
  const node = new MimeNode('multipart/report; report-type=disposition-notification')
  node.setHeader({
    from: formatPerson(from),
    to: formatPerson(asked),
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

export async function receiptOf(parsed: ParsedMail) {
  const part = parsed.attachments?.find((a) => REPORT.test(a.contentType))
  if (!part) return null
  const [fields = {}] = groups(part.content.toString('utf8'))
  const disposition = (String(fields.disposition ?? '').split(';').at(-1) as string)
    .split('/')[0]
    .trim()
    .toLowerCase()
  if (!disposition) return null
  const by = (valueOf(fields['final-recipient'] || fields['original-recipient']) || peopleIn(parsed.from)[0]?.address || '').toLowerCase()
  const attached = parsed.attachments.find((a) => HEADERS.test(a.contentType))
  const headers = attached && (await simpleParser(attached.content).catch(() => null))
  const messageId = fields['original-message-id'] || headers?.messageId || null
  const original = messageId || headers ? { messageId, subject: headers?.subject ?? '', date: headers?.date?.toISOString() ?? null } : null
  return { by, disposition, original }
}

export const isReceiptPart = (attachment: { contentType: string }) => REPORT.test(attachment.contentType) || HEADERS.test(attachment.contentType)
