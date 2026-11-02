import { graph } from '../accounts/apis.ts'
import * as log from '../log.ts'

/*
 * What Exchange knows of a message about a meeting. Outlook mails its own accounts a meeting's invitation or cancelling
 * with no iCalendar in it, only a link to the item; Exchange keeps the message as a meeting message, which says what it
 * does and the meeting's time and place even once the meeting has left the calendar. Graph gives it with Mail.ReadBasic,
 * which signing in asks for (graph.js), found by its Message-ID.
 */

export type Meeting = { type: string; subject?: string; start?: string | null; end?: string | null; allDay?: boolean; location?: string; eventId?: string | null; alone?: boolean };

const kept: Map<string, { meeting: Meeting | null; until: number }> = new Map() // `${account id} ${Message-ID}` → { meeting, until }
// What Exchange said stays true of a message; that it couldn't say is asked again after a while.
const FAILED_FOR = 10 * 60_000
const LARGEST = 500

/**
 * A time as Graph gives it in UTC ("2026-10-23T09:30:00.0000000"): an instant, or for an all-day meeting its day.
 */
const timeOf = (time: { dateTime?: string } | undefined, allDay: boolean) => {
  const at = time?.dateTime?.replace(/\.\d+$/, '')
  if (!at) return null
  return allDay ? at.slice(0, 10) : new Date(`${at}Z`).toISOString()
}

/**
 * The meeting a Microsoft account's message is about, as Exchange has it: { type, subject, start, end, allDay, location, eventId, alone },
 * `type` being Graph's meetingMessageType ('meetingCancelled' for a cancelling, 'meetingRequest', …, or 'none' for a
 * message not about a meeting); null when Graph can't say, as when the account's admin hasn't allowed Mail.ReadBasic.
 */
export async function meetingOf(account: import('./imap.ts').MailAccount, messageId: string): Promise<Meeting | null> {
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

/** Forgets what Exchange said, for tests. */
export const forget = () => kept.clear()
