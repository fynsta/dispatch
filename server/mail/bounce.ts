import { simpleParser } from 'mailparser'
import { inviteText, readInvite } from '../calendar/invite.ts'

/*
 * Mail that came back: a delivery report (RFC 3464), which a mail server sends when it couldn't deliver a message, or
 * not yet. Its message/delivery-status part says, for each address, what became of it (Action), why as a code (Status,
 * RFC 3463) and in the server's own words (Diagnostic-Code); the message that bounced comes with it, whole or only its
 * headers. mail.ts parses mail with `keepDeliveryStatus`, so that the part stays an attachment rather than showing as
 * text at the end of the message.
 */

const REPORT = /^message\/(global-)?delivery-status$/i
const ORIGINAL = /^(message\/(global|rfc822)|text\/(rfc822|global)-headers)$/i

export type Reason = import('../api/mail.js').Bounce['recipients'][number]['reason']

// Why, by the code's subject and detail (the x.y.z without its class), as the reader says it in words (Bounce.tsx).
const WHY: Record<string, Reason> = {
  '1.1': 'address',
  '1.2': 'domain',
  '1.3': 'address',
  '1.6': 'moved',
  '1.10': 'domain',
  '2.1': 'off',
  '2.2': 'full',
  '2.3': 'large',
  '3.4': 'large',
  '4.1': 'silent',
  '4.3': 'domain',
  '4.4': 'domain',
  '4.7': 'late',
  '7.1': 'refused',
  '7.26': 'unproven',
}

/**
 * The fields of a delivery-status part: one group for the message, then one for each address, each { field: value }.
 */
export function groups(text: string): Record<string, string>[] {
  return String(text)
    .replace(/\r\n/g, '\n')
    .replace(/\n[ \t]+/g, ' ')
    .split(/\n\s*\n/)
    .map((block) => Object.fromEntries(block.split('\n').map((line) => line.match(/^([\w-]+):\s*(.*)$/)).filter((m) => m !== null).map(([, k, v]) => [k.toLowerCase(), v.trim()])))
    .filter((g) => Object.keys(g).length)
}

// A type and a value, as `rfc822; anna@example.com` and `smtp; 550 5.1.1 …`: the value alone.
export const valueOf = (field: string | undefined) => String(field ?? '').replace(/^[\w-]+\s*;\s*/, '').trim()

/**
 * Why it couldn't go, from the code: 'address' (no such), 'domain' (takes no mail), 'moved', 'off', 'full', 'large',
 * 'silent', 'late', 'refused' or 'unproven' (not shown to be from the sender); null when the code says only that it failed.
 */
export function reasonOf(status: string | undefined, said = ''): Reason {
  const [, , subject, detail] = String(status).match(/^([245])\.(\d{1,3})\.(\d{1,3})/) ?? []
  // A domain without mail servers is often said only in the server's words, under a code that says less.
  if (/\b(DNS|MX|domain|host)\b.*\b(not found|no relevant answers|NXDOMAIN|does not exist|unknown|couldn.t be found)\b/i.test(said)) return 'domain'
  return WHY[`${subject}.${detail}`] ?? (subject === '1' ? 'address' : subject === '7' ? 'refused' : null)
}

/**
 * What a parsed message reports, if it is a delivery report: { delayed, recipients: [{ address, action, status, reason,
 * said }], original: { subject, date, messageId, to } | null } with only the addresses it couldn't deliver to, or not
 * yet; null for other mail, or a report of mail delivered. The original's `uid` is the invitation's it carried, if whole.
 */
export async function bounceOf(parsed: import('mailparser').ParsedMail) {
  const part = parsed.attachments?.find((a) => REPORT.test(a.contentType))
  if (!part) return null
  const [about = {}, ...each] = groups(part.content.toString('utf8'))
  const recipients = (each
      .map((g) => {
        const address = valueOf(g['final-recipient'] || g['original-recipient']).toLowerCase()
        const said = valueOf(g['diagnostic-code'])
        const action = String(g.action ?? '').toLowerCase()
        return { address, action, status: g.status ?? '', reason: reasonOf(g.status, said), said }
      })
      .filter((r) => r.address && ['failed', 'delayed'].includes(r.action)) as NonNullable<import('../api/mail.js').Message['bounce']>['recipients'])
  if (!recipients.length) return null
  const attached = parsed.attachments.find((a) => ORIGINAL.test(a.contentType))
  const headers = attached && (await simpleParser(attached.content).catch(() => null))
  const messageId = headers?.messageId || valueOf(about['x-original-message-id']) || null
  const ics = headers && inviteText(headers.attachments ?? [])
  const uid = (ics && readInvite(ics)?.uid) || null
  const original = headers || messageId ? { subject: headers?.subject ?? '', date: headers?.date?.toISOString() ?? null, messageId, to: [headers?.to].flat().filter((a) => a !== undefined).flatMap((a) => a.value), uid } : null
  return { delayed: recipients.every((r) => r.action === 'delayed'), recipients, original }
}

/** Whether an attachment is the report's own, which the card shows in place of a file. */
export const isReport = (attachment: { contentType: string }) => REPORT.test(attachment.contentType)

/** Whether an attachment is the message that bounced, which the card names. */
export const isOriginal = (attachment: { contentType: string }) => ORIGINAL.test(attachment.contentType)
