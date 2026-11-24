import { simpleParser, type ParsedMail } from 'mailparser'
import { inviteText, readInvite } from '../calendar/invite.ts'
import { peopleIn } from '../text/addresses.ts'
import { groups, valueOf } from './reports.ts'
import type { Bounce, Message } from '../api/mail.js'

const REPORT = /^message\/(global-)?delivery-status$/i
const ORIGINAL = /^(message\/(global|rfc822)|text\/(rfc822|global)-headers)$/i

export type Reason = Bounce['recipients'][number]['reason']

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

export function reasonOf(status: string | undefined, diagnostic = ''): Reason {
  const [, , subject, detail] = String(status).match(/^([245])\.(\d{1,3})\.(\d{1,3})/) ?? []
  // A domain without mail servers is often reported only in the diagnostic text, under a less specific code.
  if (/\b(DNS|MX|domain|host)\b.*\b(not found|no relevant answers|NXDOMAIN|does not exist|unknown|couldn.t be found)\b/i.test(diagnostic)) return 'domain'
  return WHY[`${subject}.${detail}`] ?? (subject === '1' ? 'address' : subject === '7' ? 'refused' : null)
}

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
  const original = headers || messageId ? { subject: headers?.subject ?? '', date: headers?.date?.toISOString() ?? null, messageId, to: peopleIn(headers?.to), uid } : null
  return { delayed: recipients.every((r) => r.action === 'delayed'), recipients, original }
}

export const isReport = (attachment: { contentType: string }) => REPORT.test(attachment.contentType)

export const isOriginal = (attachment: { contentType: string }) => ORIGINAL.test(attachment.contentType)
