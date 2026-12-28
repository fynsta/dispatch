import { answers, inviteKey, isAnswer, saveAnswer, type Answer } from '../calendar/answers.ts'
import { bookingIn } from '../calendar/booking.ts'
import * as calendars from '../calendar/calendars.ts'
import { list } from '../calendar/sources.ts'
import { listAccounts } from '../accounts/accounts.ts'
import { ownedEventColor } from '../colors.ts'
import { addressesOf } from './identities.ts'
import { inviteChanges, keepInviteOf, type Read } from '../calendar/inviteChanges.ts'
import { lastEnd } from '../calendar/recur.ts'
import { calendarTexts, isPublished, occurrenceUid, readInvite, inviteText } from '../calendar/invite.ts'
import { endsIn } from '../calendar/importing.ts'
import { proposalOf } from '../calendar/proposals.ts'
import { organizerZone } from '../calendar/zones.ts'
import { calendarOf } from '../calendar/ical.ts'
import { learnZone } from '../contacts/learnt-zones.ts'
import { meetingOf, type Meeting } from './meetingmail.ts'
import { providerOf } from './providers.ts'
import { publicAddress } from '../link.ts'
import { peopleIn } from '../text/addresses.ts'
import { msOf } from '../text/dates.ts'
import type { MailAccount } from './imap.ts'
import type { Message } from '../api/mail.ts'
import type { Parsed } from './messages.ts'
import type { Invite, Rsvp } from '../api/calendar.ts'
import * as reading from '../calendar/reading.ts'

type Mailed = Pick<Parsed, 'attachments' | 'from' | 'messageId' | 'date' | 'text' | 'subject' | 'headers'>

export class CalendarMail {
  readonly account: MailAccount
  readonly mail: Mailed
  #ics: string | null | undefined
  #read: ReturnType<typeof readInvite> | undefined
  #invite: Invite | null | undefined

  constructor(account: MailAccount, mail: Mailed) {
    this.account = account
    this.mail = mail
  }

  get ics() {
    if (this.#ics === undefined) this.#ics = inviteText(this.mail.attachments)
    return this.#ics
  }

  get #said() {
    if (this.#read === undefined) this.#read = this.ics ? readInvite(this.ics) : null
    return this.#read
  }

  get #sent() {
    return { messageId: this.mail.messageId, sent: this.mail.date }
  }

  learnOrganizer() {
    const { events = [], zones = [] } = (this.ics && calendarOf(this.ics)) || {}
    const found = events[0] && organizerZone(events[0], zones)
    if (found && !addressesOf(this.account).includes(found.address)) learnZone(found.address, 'meetings', found.zone, found.at)
  }

  invite() {
    if (this.#invite === undefined) this.#invite = this.#answered()
    return this.#invite
  }

  #answered(): Invite | null {
    const { account, ics } = this
    const read = this.#said
    if (!ics || !read) return null
    const changes = inviteChanges(account.id, this.#sent, read)
    const { uid, answer: calendar } = this.#inCalendar(read)
    const invite = { ...read, uid }
    const saved = answers()[inviteKey(account.id, read)]
    const here: Exclude<Answer, string> | undefined = saved === 'kept' ? undefined : typeof saved === 'string' ? { answer: saved } : saved
    const mine = addressesOf(account)
    const own = invite.attendees.find((a) => a.address && mine.includes(a.address))?.status
    const behind = here?.answer && (calendar === here.calendar || (!here.calendar && !isAnswer(calendar)))
    const said = behind ? here.answer : calendar ?? here?.answer ?? own
    const answer = isAnswer(said) ? said : null
    const answered = { ...invite, answer }
    if (invite.method === 'COUNTER') return { ...answered, ...proposalOf(account.id, answered, peopleIn(this.mail.from)[0]?.address?.toLowerCase()) }
    return { ...answered, ...changes, ...(invite.method === 'PUBLISH' && severalIn(this.mail)), ...(here?.proposed && { proposed: here.proposed }), ...inYourCalendar(account, invite, this.mail.messageId) }
  }

  #inCalendar({ uid, occurrence }: Read) {
    const { account } = this
    const alone = occurrenceUid(this.ics ?? '')
    const answer = alone && reading.answerOf(account.id, alone)
    return alone && answer ? { uid: alone, answer } : { uid, answer: reading.answerOf(account.id, uid, occurrence) }
  }

  keepAnswer(answer: Rsvp, proposed?: Invite['proposed']) {
    const read = this.#said
    if (read) saveAnswer(inviteKey(this.account.id, read), { answer, calendar: this.#inCalendar(read).answer, ...(proposed && { proposed }) })
  }

  ask(): Message['meeting'] | null {
    const invite = this.invite()
    if (invite) return invite.cancelled ? { uid: invite.uid, start: invite.start } : null
    const { text, from, subject, headers, messageId } = this.mail
    if (!OUTLOOK_MEETING.test(text ?? '')) return null
    const [sender] = peopleIn(from)
    if (!sender?.address) return null
    return {
      subject: subject ?? '',
      topic: String(headers.get('thread-topic') ?? '').trim(),
      organizer: sender.address,
      name: sender.name ?? '',
      ...(messageId && { messageId }),
    }
  }

  async meeting() {
    const ask = this.ask()
    return ask ? meetingIn(this.account, ask) : this.invite()
  }

  async keep() {
    const { account, ics } = this
    const read = this.#said
    if (read) return (keepInviteOf(account.id, this.#sent, read), true)
    const { messageId } = this.mail
    if (ics || !providerOf(account).exchange || !messageId) return true
    const meeting = await meetingOf(account, messageId)
    const said = meeting && saidByExchange(meeting)
    if (said) keepInviteOf(account.id, { messageId, sent: meeting.sent }, said)
    return meeting !== null
  }
}

function severalIn({ attachments }: Mailed): Pick<Invite, 'several' | 'lastEnds'> | null {
  const files = calendarTexts(attachments).filter(isPublished)
  const ends = files.flatMap(endsIn)
  if (ends.length < 2) return null
  return { several: { events: ends.length, files }, lastEnds: ends.reduce((a, b) => (a && b ? (msOf(a) > msOf(b) ? a : b) : null)) }
}

function occurrenceIn(account: MailAccount, invite: Pick<Invite, 'method' | 'uid' | 'occurrence'>, messageId: string | undefined) {
  if (invite.method === 'PUBLISH') return messageId ? calendars.addedFrom(messageId) : null
  if (invite.method === 'REPLY') return calendars.ownOccurrence(account.id, invite.uid, invite.occurrence ?? null)
  if (invite.method === 'REQUEST') return calendars.invitedOccurrence(account.id, invite.uid, invite.occurrence ?? null)
  return null
}

function inYourCalendar(account: MailAccount, invite: Pick<Invite, 'method' | 'uid' | 'occurrence' | 'attendees'>, messageId: string | undefined) {
  const reply = invite.method === 'REPLY'
  const id = occurrenceIn(account, invite, messageId)
  const event = id && reading.event(id)
  if (!event || event.cancelled) return null
  const said = new Map(invite.attendees.map((a) => [a.address?.toLowerCase(), a.status]))
  const color = ownedEventColor(event, list().find((c) => c.id === event.calendar), listAccounts())
  return {
    event: event.id,
    ...(color && { color }),
    ...(reply && { guests: event.attendees.map((a) => ({ ...a, status: said.get(a.address?.toLowerCase()) ?? a.status })) }),
  }
}

const OUTLOOK_MEETING = /https:\/\/outlook\.(office365|office|live)\.com\/owa\/\S*path=\/calendar\/item/i

export async function meetingIn(account: MailAccount, { uid, start, subject, topic, organizer, name, messageId }: Message['meeting'] = {}): Promise<Invite | null> {
  if (uid) return fromCalendar(calendars.cancelledIn(account.id, { uid, start }), topic)
  const byMail = providerOf(account).exchange && messageId
  const meeting = byMail ? await meetingOf(account, messageId) : null
  if (!meeting) return byMail ? null : fromCalendar(calendars.cancelledIn(account.id, { titles: [subject, topic].filter((t) => t !== undefined), organizer }), topic)
  if (meeting.type === 'meetingRequest') {
    const invite = invited(calendars.invitedIn(account.id, meeting.eventId, meeting.start), meeting.alone)
    const said = saidByExchange(meeting)
    if (!invite || !said) return invite
    return { ...invite, repeat: said.repeat, lastEnds: said.lastEnds, ...inviteChanges(account.id, { messageId, sent: meeting.sent }, said) }
  }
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
    repeat: null,
    lastEnds: null,
    cancelled: true,
    organizer: { name, address: organizer },
    attendees: [],
    files: [],
    answer: null,
    ...(found && { event: found.id }),
  }
}

function saidByExchange(meeting: Meeting): Read | null {
  if (meeting.type !== 'meetingRequest' || !meeting.uid || !meeting.start) return null
  const when = { start: meeting.start, end: meeting.end ?? null, allDay: meeting.allDay ?? false, repeat: meeting.repeat ?? null }
  return { method: 'REQUEST', uid: meeting.uid, ...(meeting.alone && { occurrence: meeting.start }), ...when, location: meeting.location ?? '', cancelled: false, lastEnds: lastEnd(when, meeting.zone), sequence: 0 }
}

function invited(found: ReturnType<typeof calendars.invitedIn>, alone = false) {
  const invite = found && inviteFrom(found, 'REQUEST')
  return invite && { ...invite, answer: isAnswer(found.answer) ? found.answer : null, ...(alone && found.repeats && { occurrence: found.start }) }
}

function fromCalendar(found: ReturnType<typeof calendars.cancelledIn>, topic?: string) {
  const invite = found && inviteFrom(found, 'CANCEL')
  // Outlook prefixes the subject with a "cancelled" word, while the calendar keeps the bare title; the mail's topic is the bare title.
  return invite && { ...invite, summary: topic && found.summary.endsWith(topic) ? topic : found.summary }
}

type Found = Pick<NonNullable<ReturnType<typeof calendars.cancelledIn>>, 'id' | 'uid' | 'summary' | 'location' | 'start' | 'end' | 'allDay' | 'repeats'>

function inviteFrom(found: Found, method: 'REQUEST' | 'CANCEL') {
  const read = reading.event(found.id)
  if (!read) return null
  return {
    method,
    uid: found.uid,
    summary: found.summary,
    location: found.location,
    description: read.description ?? '',
    start: found.start,
    end: found.end,
    allDay: found.allDay,
    repeat: read.repeat,
    lastEnds: read.repeat ? null : (found.end ?? found.start),
    cancelled: method === 'CANCEL',
    organizer: read.organizer,
    attendees: read.attendees,
    files: read.files,
    answer: null,
    event: found.id,
  }
}

export function invitationOf(bounce: { recipients: { address: string }[]; original?: { uid?: string | null } | null }, at?: string | Date | null) {
  for (const { address } of bounce.recipients) {
    const found = calendars.invitationTo(address, { uid: bounce.original?.uid, at: at ? new Date(at).getTime() : Date.now() })
    if (!found) continue
    const { description, ...event } = found
    const server = publicAddress()
    return { ...event, booking: server ? bookingIn(String(description ?? ''), server) : null }
  }
  return null
}
