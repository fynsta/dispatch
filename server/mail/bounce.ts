import { simpleParser, type ParsedMail } from 'mailparser'
import { inviteText, readInvite } from '../calendar/invite.ts'
import type { Bounce, Message } from '../api/mail.js'

/*
 * Bounces: delivery reports (RFC 3464) a mail server sends when it couldn't deliver a message, or hasn't yet. The
 * message/delivery-status part states for each address what happened (Action), why as a code (Status, RFC 3463) and in
 * the server's words (Diagnostic-Code). The original message is attached whole or as headers only. messages.ts parses with
 * `keepDeliveryStatus` so this part stays an attachment instead of being appended to the text.
 */

const REPORT = /^message\/(global-)?delivery-status$/i
const ORIGINAL = /^(message\/(global|rfc822)|text\/(rfc822|global)-headers)$/i

export type Reason = Bounce['recipients'][number]['reason']

// Reason by status subject.detail (the x.y.z code without its class digit); Bounce.tsx words each reason.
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

/** Parses a delivery-status part into groups of lower-cased { field: value }: the message's first, then one per address. */
export function groups(text: string): Record<string, string>[] {
  return String(text)
    .replace(/\r\n/g, '\n')
    .replace(/\n[ \t]+/g, ' ')
    .split(/\n\s*\n/)
    .map((block) => Object.fromEntries(block.split('\n').map((line) => line.match(/^([\w-]+):\s*(.*)$/)).filter((m) => m !== null).map(([, k, v]) => [k.toLowerCase(), v.trim()])))
    .filter((g) => Object.keys(g).length)
}

// The value of a `type; value` field such as `rfc822; anna@example.com` or `smtp; 550 5.1.1 …`.
export const valueOf = (field: string | undefined) => String(field ?? '').replace(/^[\w-]+\s*;\s*/, '').trim()

/**
 * Why delivery failed, from the status code: 'address' (no such), 'domain' (takes no mail), 'moved', 'off', 'full',
 * 'large', 'silent', 'late', 'refused' or 'unproven' (sender not verified); null if the code only says it failed.
 */
export function reasonOf(status: string | undefined, diagnostic = ''): Reason {
  const [, , subject, detail] = String(status).match(/^([245])\.(\d{1,3})\.(\d{1,3})/) ?? []
  // A domain without mail servers is often reported only in the diagnostic text, under a less specific code.
  if (/\b(DNS|MX|domain|host)\b.*\b(not found|no relevant answers|NXDOMAIN|does not exist|unknown|couldn.t be found)\b/i.test(diagnostic)) return 'domain'
  return WHY[`${subject}.${detail}`] ?? (subject === '1' ? 'address' : subject === '7' ? 'refused' : null)
}

/**
 * The bounce a parsed message reports: { delayed, recipients: [{ address, action, status, reason, said }], original:
 * { subject, date, messageId, to, uid } | null }, listing only addresses that failed or are delayed. Null for ordinary
 * mail or a report of successful delivery. `original.uid` is the calendar invitation UID if the original was attached whole.
 */
export async function bounceOf(parsed: ParsedMail) {
  const part = parsed.attachments?.find((a) => REPORT.test(a.contentType))
  if (!part) return null
  const [about = {}, ...each] = groups(part.content.toString('utf8'))
  const recipients = (each
      .map((g) => {
        const address = valueOf(g['final-recipient'] || g['original-recipient']).toLowerCase()
        const diagnostic = valueOf(g['diagnostic-code'])
        const action = String(g.action ?? '').toLowerCase()
        return { address, action, status: g.status ?? '', reason: reasonOf(g.status, diagnostic), said: diagnostic }
      })
      .filter((r) => r.address && ['failed', 'delayed'].includes(r.action)) as NonNullable<Message['bounce']>['recipients'])
  if (!recipients.length) return null
  const attached = parsed.attachments.find((a) => ORIGINAL.test(a.contentType))
  const headers = attached && (await simpleParser(attached.content).catch(() => null))
  const messageId = headers?.messageId || valueOf(about['x-original-message-id']) || null
  const ics = headers && inviteText(headers.attachments ?? [])
  const uid = (ics && readInvite(ics)?.uid) || null
  const original = headers || messageId ? { subject: headers?.subject ?? '', date: headers?.date?.toISOString() ?? null, messageId, to: [headers?.to].flat().filter((a) => a !== undefined).flatMap((a) => a.value), uid } : null
  return { delayed: recipients.every((r) => r.action === 'delayed'), recipients, original }
}

/** Whether the attachment is the delivery-status part itself (the card shows it instead of a file). */
export const isReport = (attachment: { contentType: string }) => REPORT.test(attachment.contentType)

/** Whether the attachment is the original message that bounced (the card describes it instead of listing a file). */
export const isOriginal = (attachment: { contentType: string }) => ORIGINAL.test(attachment.contentType)
