import { answers, type Answer } from '../calendar/answers.ts'
import * as calendars from '../calendar/calendars.ts'
import { addressesOf } from '../accounts/identities.ts'
import { inviteChanges } from '../calendar/inviteChanges.ts'
import { occurrenceUid, readInvite, inviteText } from '../calendar/invite.ts'
import { proposalOf } from '../calendar/proposals.ts'
import { organizerZone } from '../calendar/zones.ts'
import { calendarOf } from '../calendar/ical.ts'
import { learnZone } from '../contacts/learnt-zones.ts'
import { meetingOf } from './meetingmail.ts'
import { providerOf } from './providers.ts'
import { publicAddress } from '../link.ts'
import type { MailAccount } from './imap.ts'
import type { Message } from '../api/mail.js'
import type { Parsed } from './messages.ts'
import type { Invite, Rsvp } from '../api/calendar.js'
import * as reading from '../calendar/reading.ts'

/** Stores the time zone the organizer of a message's invitation used, to learn where they are (zones.ts), unless the organizer is the account's own. */
export function learnOrganizer(account: MailAccount, parsed: Pick<Parsed, 'attachments'>) {
  const ics = inviteText(parsed.attachments)
  const { events = [], zones = [] } = (ics && calendarOf(ics)) || {}
  const found = events[0] && organizerZone(events[0], zones)
  if (found && !addressesOf(account).includes(found.address)) learnZone(found.address, 'meetings', found.zone, found.at)
}

const ANSWERED = ['accepted', 'tentative', 'declined']
const isAnswer = (a: unknown): a is Rsvp => ANSWERED.includes(a as string)

/**
 * The invitation in a parsed message with the user's answer: from the account's calendar, which may ask again (Exchange
 * does when a meeting moved) unless they answered here since and the calendar hasn't caught up; else the answer given
 * here, else the invitation's own. Its `uid` is the one the account's calendars use. With what other mail about the
 * meeting says (inviteChanges.ts).
 */
export function inviteOf(account: MailAccount, parsed: Pick<Parsed, 'attachments' | 'from' | 'messageId' | 'date'>): Invite | null {
  const ics = inviteText(parsed.attachments)
  const read = ics && readInvite(ics)
  if (!read) return null
  const changes = inviteChanges(account.id, { messageId: parsed.messageId, sent: parsed.date }, read)
  const occurrence = occurrenceUid(ics)
  const invite = occurrence && reading.answerOf(account.id, occurrence) ? { ...read, uid: occurrence } : read
  const saved = answers()[`${account.id} ${invite.uid}`]
  const here: Exclude<Answer, string> | undefined = saved === 'kept' ? undefined : typeof saved === 'string' ? { answer: saved } : saved
  const calendar = reading.answerOf(account.id, invite.uid)
  const mine = addressesOf(account)
  const own = invite.attendees.find((a) => a.address && mine.includes(a.address))?.status
  // An answer sent by mail before the calendar had the event stands while the calendar has none.
  const behind = here?.answer && (calendar === here.calendar || (!here.calendar && !isAnswer(calendar)))
  const said = behind ? here.answer : calendar ?? here?.answer ?? own
  const answer = isAnswer(said) ? said : null
  const answered = { ...invite, answer }
  if (invite.method === 'COUNTER') return { ...answered, ...proposalOf(account.id, answered, parsed.from?.value?.[0]?.address?.toLowerCase()) }
  return { ...answered, ...changes, ...(here?.proposed && { proposed: here.proposed }) }
}

// Outlook's link to the meeting a mail concerns, which it sends instead of an invitation between its own accounts.
const OUTLOOK_MEETING = /https:\/\/outlook\.(office365|office|live)\.com\/owa\/\S*path=\/calendar\/item/i

/**
 * What to look up about the meeting a mail concerns, in the form `meetingIn` takes: a cancelling invitation names its
 * event; an Outlook mail inviting to or cancelling a meeting without an invitation (Outlook sends a link instead
 * between its own accounts) is looked up in Exchange by `messageId` and names the meeting by its title (from the
 * subject or Thread-Topic) and its organizer, the sender. Null for other mail. It is looked up separately from the
 * message because the calendar may learn of the meeting only after the mail arrives.
 */
export function meetingAsk(parsed: Pick<Parsed, 'text' | 'from' | 'subject' | 'headers' | 'messageId'>, invite: Invite | null) {
  if (invite) return invite.cancelled ? { uid: invite.uid, start: invite.start } : null
  if (!OUTLOOK_MEETING.test(parsed.text ?? '')) return null
  const from = [parsed.from].flat().flatMap((a) => a?.value ?? [])[0]
  if (!from?.address) return null
  return {
    subject: parsed.subject ?? '',
    topic: String(parsed.headers.get('thread-topic') ?? '').trim(),
    organizer: from.address,
    name: from.name ?? '',
    ...(parsed.messageId && { messageId: parsed.messageId }),
  }
}

/**
 * The meeting a mail concerns, as an invitation: a cancellation, with `event` (its occurrence in the account's
 * calendar, while the calendar still holds it as cancelled; see `cancelledIn`) to be removed there; or, for Outlook mail
 * inviting to a meeting, the event Exchange links to the message (see `invitedIn`), answered there. Null if it concerns
 * no meeting. For a Microsoft account, Exchange says whether the mail invites or cancels and when (stored with the
 * message even if the meeting is gone, see meetingmail.ts), and the calendar is asked only for the occurrence; where
 * Exchange can't say, a Microsoft message with an ID is not matched by guesswork.
 */
export async function meetingIn(account: MailAccount, { uid, start, subject, topic, organizer, name, messageId }: Message['meeting'] = {}): Promise<Invite | null> {
  if (uid) return fromCalendar(calendars.cancelledIn(account.id, { uid, start }), topic)
  const byMail = providerOf(account).meetingsByMail && messageId
  const meeting = byMail ? await meetingOf(account, messageId) : null
  if (!meeting) return byMail ? null : fromCalendar(calendars.cancelledIn(account.id, { titles: [subject, topic].filter((t) => t !== undefined), organizer }), topic)
  if (meeting.type === 'meetingRequest') return invited(calendars.invitedIn(account.id, meeting.eventId, meeting.start), meeting.alone)
  if (meeting.type !== 'meetingCancelled' || !meeting.start) return null
  const found = calendars.cancelledIn(account.id, {
    titles: [subject, topic, meeting.subject].filter((t) => t !== undefined),
    organizer,
    start: meeting.start,
  })
  return {
    method: 'CANCEL',
    uid: found?.uid ?? '',
    summary: topic || meeting.subject || subject || '',
    location: meeting.location ?? '',
    description: '',
    start: meeting.start,
    end: meeting.end ?? null,
    allDay: meeting.allDay ?? false,
    repeats: false,
    cancelled: true,
    organizer: { name, address: organizer },
    attendees: [],
    files: [],
    answer: null,
    ...(found && { event: found.id }),
  }
}

/** The meeting a mail is about, found in the calendar by `meetingIn`, or else the invitation it carries. */
export async function meetingOfMail(account: MailAccount, parsed: Parsed) {
  const invite = inviteOf(account, parsed)
  const ask = meetingAsk(parsed, invite)
  return ask ? meetingIn(account, ask) : invite
}

/**
 * A meeting the account is invited to, as an invitation with `event`, its occurrence in the account's calendar. With
 * `alone`, the invitation is about one occurrence of a series, given as `occurrence`.
 */
function invited(found: ReturnType<typeof calendars.invitedIn>, alone = false) {
  const read = found && reading.event(found.id)
  if (!read) return null
  return {
    method: 'REQUEST',
    uid: found.uid,
    summary: found.summary,
    location: found.location,
    description: read.description ?? '',
    start: found.start,
    end: found.end,
    allDay: found.allDay,
    repeats: found.repeats,
    cancelled: false,
    organizer: read.organizer,
    attendees: read.attendees,
    files: read.files,
    answer: isAnswer(found.answer) ? found.answer : null,
    event: found.id,
    ...(alone && found.repeats && { occurrence: found.start }),
  }
}

/** A meeting cancelled in the calendar, as a cancelling invitation with `event`, its occurrence there. */
function fromCalendar(found: ReturnType<typeof calendars.cancelledIn>, topic?: string) {
  const read = found && reading.event(found.id)
  if (!read) return null
  return {
    method: 'CANCEL',
    uid: found.uid,
    // Outlook prefixes the subject with a "cancelled" word, while the calendar keeps the bare title; the mail's topic is the bare title.
    summary: topic && found.summary.endsWith(topic) ? topic : found.summary,
    location: found.location,
    description: read.description ?? '',
    start: found.start,
    end: found.end,
    allDay: found.allDay,
    repeats: found.repeats,
    cancelled: true,
    organizer: read.organizer,
    attendees: read.attendees,
    files: read.files,
    answer: null,
    event: found.id,
  }
}

/**
 * For a bounce, the calendar event whose invitation bounced: { id, calendar, uid, summary, start, end, allDay, booking }.
 * `booking` is the token of a booking made through the user's own booking link (its cancel link, in the event's notes,
 * on their server), or null. Null overall if the bounced mail wasn't an invitation or the event is gone.
 */
export function invitationOf(bounce: { recipients: { address: string }[]; original?: { uid?: string | null } | null }, at?: string | Date | null) {
  for (const { address } of bounce.recipients) {
    const found = calendars.invitationTo(address, { uid: bounce.original?.uid, at: at ? new Date(at).getTime() : Date.now() })
    if (!found) continue
    const { description, ...event } = found
    const server = publicAddress()?.replace(/\/+$/, '')
    const cancel = String(description ?? '').match(/(https?:\/\/\S+?)\/book\/cancel\/([a-z0-9]+)/)
    return { ...event, booking: server && cancel && cancel[1] === server ? cancel[2] : null }
  }
  return null
}
