import { graph } from '../accounts/apis.ts'
import * as log from '../log.ts'
import type { MailAccount } from './imap.ts'

/*
 * Meeting details Exchange holds for a meeting message. Outlook sends invitations and cancellations between its own
 * accounts without an iCalendar part, only a link to the item. Exchange keeps the message as a meeting message with its
 * type, time and place, even after the meeting has left the calendar. Graph returns it (found by Message-ID) with
 * Mail.ReadBasic, which sign-in requests (see accounts/graph.ts).
 */

export type Meeting = { type: string; subject?: string; start?: string | null; end?: string | null; allDay?: boolean; location?: string; eventId?: string | null; alone?: boolean };

const kept: Map<string, { meeting: Meeting | null; until: number }> = new Map() // `${account id} ${Message-ID}` → { meeting, until }
// A successful answer stays valid; a failure is retried after this long.
const FAILED_FOR = 10 * 60_000
const LARGEST = 500

/** Converts a Graph UTC time ("2026-10-23T09:30:00.0000000") to an ISO instant, or to a date for all-day meetings. */
const timeOf = (time: { dateTime?: string } | undefined, allDay: boolean) => {
  const at = time?.dateTime?.replace(/\.\d+$/, '')
  if (!at) return null
  return allDay ? at.slice(0, 10) : new Date(`${at}Z`).toISOString()
}

/**
 * The meeting a Microsoft account's message is about, from Exchange. `type` is Graph's meetingMessageType
 * ('meetingRequest', 'meetingCancelled', …) or 'none' for a message that isn't about a meeting. Null when Graph can't
 * answer, e.g. the account's admin hasn't allowed Mail.ReadBasic.
 */
export async function meetingOf(account: MailAccount, messageId: string): Promise<Meeting | null> {
  const key = `${account.id} ${messageId}`
  const known = kept.get(key)
  if (known && known.until > Date.now()) return known.meeting
  let meeting: Meeting | null = null
  let until = Infinity
  try {
    const filter = `internetMessageId eq '${messageId.replace(/'/g, "''")}'`
    const found = await graph(account, `me/messages?$filter=${encodeURIComponent(filter)}&$select=id&$top=1`)
    const id = found?.value?.[0]?.id
    const message = id && (await graph(account, `me/messages/${encodeURIComponent(id)}`, { headers: { prefer: 'outlook.timezone="UTC"' } }))
    if (!message) meeting = { type: 'none' }
    else {
      const allDay = Boolean(message.isAllDay)
      meeting = {
        type: message['@odata.type'] === '#microsoft.graph.eventMessage' || message.meetingMessageType ? (message.meetingMessageType ?? 'none') : 'none',
        subject: message.subject ?? '',
        start: timeOf(message.startDateTime, allDay),
        end: timeOf(message.endDateTime, allDay),
        allDay,
        location: message.location?.displayName ?? '',
      }
      if (meeting.type === 'meetingRequest') {
        const expanded = await graph(account, `me/messages/${encodeURIComponent(id)}?$expand=microsoft.graph.eventMessage/event`, { headers: { prefer: 'outlook.timezone="UTC"' } })
        meeting.eventId = expanded?.event?.id ?? null
        meeting.alone = ['occurrence', 'exception'].includes(expanded?.event?.type)
        // A calendar event may be added or removed after the message arrived.
        until = Date.now() + FAILED_FOR
      }
    }
  } catch (error) {
    log.info('meetingmail: Exchange could not say', { account: account.id, error: (error as Error).message })
    meeting = null
    until = Date.now() + FAILED_FOR
  }
  if (kept.size >= LARGEST) kept.delete((kept.keys().next().value as string))
  kept.set(key, { meeting, until })
  return meeting
}

/** Clears the cache (for tests). */
export const forget = () => kept.clear()
