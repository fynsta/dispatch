import { graph } from '../accounts/apis.ts'
import { eventUid, fromGraph } from '../accounts/graph.ts'
import { graphMessages } from './graphmail.ts'
import { recurrenceIn, ruleFrom } from '../calendar/graphRepeats.ts'
import { ianaZone } from '../calendar/iana.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import type { MailAccount } from './imap.ts'
import { MINUTE_MS } from '../text/dates.ts'

export type Meeting = {
  type: string
  subject?: string
  start?: string | null
  end?: string | null
  allDay?: boolean
  location?: string
  repeat?: string | null
  zone?: string | null
  sent?: string | null
  eventId?: string | null
  uid?: string | null
  alone?: boolean
}

const FAILED_FOR = 10 * MINUTE_MS
const kept = expiring<string, { meeting: Meeting | null; lasting: boolean }>(({ lasting }) => (lasting ? Infinity : FAILED_FOR), { most: 500 })

const timeOf = (time: { dateTime?: string } | undefined, allDay: boolean) => (allDay ? (time?.dateTime?.slice(0, 10) ?? null) : fromGraph(time))

export async function meetingOf(account: MailAccount, messageId: string): Promise<Meeting | null> {
  const key = `${account.id} ${messageId}`
  const known = kept.get(key)
  if (known) return known.meeting
  let meeting: Meeting | null = null
  let lasting = true
  try {
    const id = (await graphMessages(account, messageId))[0]?.id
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
        sent: message.sentDateTime ?? null,
      }
      if (meeting.type === 'meetingRequest') {
        const expanded = await graph(account, `me/messages/${encodeURIComponent(id)}?$expand=microsoft.graph.eventMessage/event`, { headers: { prefer: 'outlook.timezone="UTC"' } })
        meeting.eventId = expanded?.event?.id ?? null
        meeting.uid = eventUid(expanded?.event) ?? null
        meeting.zone = ianaZone(expanded?.event?.originalStartTimeZone ?? expanded?.event?.recurrence?.range?.recurrenceTimeZone)
        meeting.repeat = message.recurrence ? ruleFrom(meeting.zone ? recurrenceIn(message.recurrence, meeting.zone) : message.recurrence) : null
        meeting.alone = ['occurrence', 'exception'].includes(expanded?.event?.type)
        lasting = false
      }
    }
  } catch (error) {
    log.info('meetingmail: Exchange could not say', { account: account.id, error: (error as Error).message })
    meeting = null
    lasting = false
  }
  kept.set(key, { meeting, lasting })
  return meeting
}

export const forget = () => kept.clear()
