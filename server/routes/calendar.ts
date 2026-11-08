import { getAccount, listAccounts, saveAccount } from '../accounts/accounts.ts'
import { saveAnswer } from '../calendar/answers.ts'
import * as calendars from '../calendar/calendars.ts'
import { withBookings } from '../calendar/links.ts'
import * as identities from '../accounts/identities.ts'
import { draftOf } from '../calendar/events.ts'
import { freeBusy } from '../calendar/freebusy.ts'
import { mapsLink } from '../calendar/maps.ts'
import { places } from '../calendar/places.ts'
import { counterTo, declineCounterTo, imip, inviteText, replyTo } from '../calendar/invite.ts'
import { keyOf, timesFor } from '../calendar/proposals.ts'
import { showCalendars } from '../accounts/allowed.ts'
import * as log from '../log.ts'
import { calendarOn } from '../settings.ts'
import { moveMail } from '../mail/moving.ts'
import * as smtp from '../mail/send.ts'
import { callingOff } from '../mail/sources.ts'
import { inviteOf, meetingIn, meetingOfMail } from '../mail/invitations.ts'
import { readMessage } from '../mail/reading.ts'
import { t } from '../text/words.ts'
import { writtenTo } from '../mail/written.ts'
import { isTime } from '../text/dates.ts'
import { misfit, shown, type Context } from './shared.ts'
import { bookingOf } from '../bookings/booked.ts'
import { mainCalendar } from '../calendar/bookingSettings.ts'
import type { MailAccount } from '../mail/imap.ts'
import type { ParsedMail } from 'mailparser'
import type { Person } from '../api/mail.js'
import type { App, Invite, Rsvp } from '../api/calendar.js'
import * as writing from '../calendar/writing.ts'
import * as reading from '../calendar/reading.ts'
import * as sources from '../calendar/sources.ts'
import * as copy from '../calendar/copy.ts'
import * as db from '../tasks/db.ts'

/** Routes for calendars and events: showing, creating and changing them, and answering invitations. */
export function calendarRoutes(app: App, { broadcast, openExternal }: Context) {
  // Answers (accepted, tentative, declined) an invitation in a message by mailing the organizer, whose calendar reads the
  // reply; or, for an Outlook mail inviting to a meeting without an iCalendar attachment, answers in the calendar
  // Exchange put it in.
  app.post('/api/rsvp', async (req, res) => {
    const { accountId, folder, uid, answer, tell = true } = req.body
    const account = getAccount(accountId)
    const parsed = await readMessage(account, folder, uid)
    const ics = inviteText(parsed.attachments)
    const invite = await meetingOfMail(account, parsed)
    const organizer = invite?.organizer
    if (!invite || !organizer?.address || invite.cancelled) return res.status(400).json({ error: t('There is no invitation to answer here.') })
    if (invite.answer === answer) return res.json({ answer })
    // If the event is in the account's calendar, answer it there; that marks the calendar and notifies the organizer. The
    // answer is given once the copy has it; a server that refuses puts the copy back and says so in a notice.
    const inCalendar = calendarOn() && (invite.event ?? calendars.inCalendar(account.id, invite.uid, { at: invite.occurrence ?? null }))
    if (inCalendar) {
      await writing.respond(inCalendar, answer, { tell, which: invite.occurrence ? 'one' : 'all' })
      saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: answer })
      log.info('rsvp: answered in the calendar', { account: account.id, answer })
      return res.json({ answer, calendar: true })
    }
    if (!ics) return res.status(400).json({ error: t('There is no invitation to answer here.') })
    const unsaved = tell ? await mailAnswer(account, parsed, ics, invite, organizer, answer) : null
    saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: reading.answerOf(account.id, invite.uid) })
    // Lets other windows showing the invitation show the answer.
    broadcast({ type: 'calendar' })
    log.info('rsvp: answered', { account: account.id, answer })
    res.json(unsaved ? { answer, warning: unsavedWarning(unsaved) } : { answer })
  })

  // Proposes another time for an invitation in a message. In a Microsoft account's calendar, Exchange accepts it together
  // with a Maybe or No and keeps it with the meeting. Elsewhere it is mailed to the organizer as an iCalendar COUNTER (the
  // only way, and what Google Calendar sends). An unanswered invitation is answered Maybe, in the account's calendar if
  // the event is there, else in the proposal.
  app.post('/api/rsvp/propose', async (req, res) => {
    const { accountId, folder, uid, start, end, comment = '' } = req.body
    if (!isTime(start) || !isTime(end) || Date.parse(end) <= Date.parse(start) || typeof comment !== 'string') throw misfit()
    const account = getAccount(accountId)
    const parsed = await readMessage(account, folder, uid)
    const ics = inviteText(parsed.attachments)
    const invite = ics ? inviteOf(account, parsed) : null
    if (!ics || invite?.method !== 'REQUEST' || !invite.organizer?.address || invite.cancelled) return res.status(400).json({ error: t('There is no invitation to answer here.') })
    const proposed = { start: new Date(start).toISOString(), end: new Date(end).toISOString() }
    const proposalComment = comment.slice(0, 2000)
    const inCalendar = calendarOn() && calendars.inCalendar(account.id, invite.uid)
    if (inCalendar && sources.kindOf(account.id) === 'microsoft') {
      const answer = invite.answer === 'declined' ? 'declined' : 'tentative'
      await writing.respond(inCalendar, answer, { proposal: { ...proposed, comment: proposalComment } })
      saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: answer, proposed })
      log.info('rsvp: proposed a new time in the calendar', { account: account.id })
      return res.json({ answer })
    }
    const answer = invite.answer ?? 'tentative'
    if (inCalendar && !invite.answer) await writing.respond(inCalendar, answer)
    const me = await ownAddress(account, invite.attendees)
    const at = new Date(start).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
    const unsaved = await mailAbout(account, parsed, {
      from: me,
      to: invite.organizer,
      summary: invite.summary,
      method: 'COUNTER',
      ics: counterTo(ics, me, answer, { ...proposed, comment: proposalComment }),
      said: [`Proposed: ${at}`, proposalComment].join('\n\n'),
    })
    saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: reading.answerOf(account.id, invite.uid), proposed })
    broadcast({ type: 'calendar' })
    log.info('rsvp: proposed a new time', { account: account.id })
    res.json(unsaved ? { answer, warning: unsavedWarning(unsaved) } : { answer })
  })

  // Handles a guest's proposal (in a message) of another time for a meeting the user organizes: either moves the meeting,
  // which notifies its guests, or keeps it and tells the guest.
  app.post('/api/proposal', async (req, res) => {
    const { accountId, folder, uid, move } = req.body
    const account = getAccount(accountId)
    const parsed = await readMessage(account, folder, uid)
    const ics = inviteText(parsed.attachments)
    const proposal = ics ? inviteOf(account, parsed) : null
    if (!ics || proposal?.method !== 'COUNTER' || !proposal.proposer) return res.status(400).json({ error: t('There is no proposal to answer here.') })
    const key = keyOf(account.id, proposal)
    if (move) {
      if (!proposal.event) return res.status(400).json({ error: t('The meeting is not in your calendar.') })
      await writing.change(proposal.event, draftOf({ start: proposal.start, end: proposal.end }), { which: proposal.occurrence ? 'one' : 'all' })
      saveAnswer(key, { moved: proposal.was ?? null })
    } else {
      const me = await ownAddress(account, proposal.organizer ? [proposal.organizer] : [])
      await mailAbout(account, parsed, { from: me, to: proposal.proposer, summary: proposal.summary, method: 'DECLINECOUNTER', ics: declineCounterTo(ics, proposal.proposer, proposal.was) })
      saveAnswer(key, 'kept')
    }
    broadcast({ type: 'calendar' })
    log.info('proposal: answered', { account: account.id, move: Boolean(move) })
    res.json({ outcome: move ? 'moved' : 'kept' })
  })

  const unsavedWarning = (error: Error) => t('Answered, but the answer could not be saved to Sent ({error}).', { error: error.message })

  /** The account's address (its own, an alias or a send-as) that appears in `people`, else its primary one, as { name, address }. */
  async function ownAddress(account: MailAccount, people: Person[]) {
    const own = await identities.identities(account).catch(() => [{ name: account.name, email: account.email.toLowerCase() }])
    const named = own.find((identity) => people.some((person) => person.address === identity.email.toLowerCase()))
    return named ? { name: named.name || account.name, address: named.email } : { name: account.name, address: account.email }
  }

  /** Mails the organizer the answer to an invitation in a message, from the address that was invited. */
  async function mailAnswer(account: MailAccount, parsed: ParsedMail, ics: string, invite: Invite, organizer: Person, answer: Rsvp) {
    const me = await ownAddress(account, invite.attendees)
    return mailAbout(account, parsed, { from: me, to: organizer, summary: invite.summary, method: 'REPLY', ics: replyTo(ics, me, answer) })
  }

  /**
   * Sends `to` ({ name, address }) an iTIP message `ics` about the meeting the message concerns, as a reply to that
   * message, from one of the account's addresses, with `said` appended to the text. Resolves to the error from saving it
   * to Sent, if that failed.
   */
  async function mailAbout(account: MailAccount, parsed: ParsedMail, { from, to, summary, method, ics, said = '' }: { from: { name?: string; address: string }; to: Person; summary?: string | null; method: string; ics: string; said?: string }) {
    const { unsaved } = await smtp.send(account, {
      ...imip({ method, ics, to: [to], summary: summary || parsed.subject, name: from.name || from.address, from: from.address, said }),
      inReplyTo: parsed.messageId,
      references: [parsed.references, parsed.messageId].flat().filter((id): id is string => Boolean(id)),
    })
    return unsaved
  }

  // Shows an account's calendars (showCalendars).
  app.post('/api/accounts/:id/calendar', async (req, res) =>
    res.json(shown(await showCalendars(getAccount(req.params.id), String(req.body.url ?? '').trim() || undefined))),
  )

  app.delete('/api/accounts/:id/calendar', (req, res) => {
    const { calendar: _, ...account } = getAccount(req.params.id)
    calendars.forget(account.id)
    db.forget(account.id)
    const saved = saveAccount({ ...account, calendar: null })
    broadcast({ type: 'calendar' })
    broadcast({ type: 'tasks' })
    res.json(shown(saved))
  })

  // The shown calendars (calendars.ts): subscribing by address, renaming, recoloring and hiding.
  app.get('/api/calendars', (req, res) => {
    const writable = writing.writable()
    const main = new Set(listAccounts().map((account) => mainCalendar(account.id, writable)))
    res.json(copy.list().map((calendar) => (main.has(calendar.id) ? { ...calendar, main: true } : calendar)))
  })

  app.post('/api/calendars', async (req, res) => {
    const calendar = await calendars.subscribe(req.body.url, { name: req.body.name })
    broadcast({ type: 'calendar' })
    res.json(calendar)
  })

  app.patch('/api/calendars/:id', (req, res) => {
    const calendar = calendars.update(req.params.id, req.body)
    broadcast({ type: 'calendar' })
    res.json(calendar)
  })

  app.delete('/api/calendars/:id', (req, res) => {
    calendars.unsubscribe(req.params.id)
    broadcast({ type: 'calendar' })
    res.json({})
  })

  app.post('/api/calendars/refresh', async (req, res) => {
    if (req.body.id != null && typeof req.body.id !== 'string') throw misfit()
    const changed = req.body.id ? await calendars.fetchNow(req.body.id) : await calendars.refreshNow()
    if (changed) broadcast({ type: 'calendar' })
    res.json({ changed })
  })

  // Occurrences between `from` and `to` (ISO instants) in the shown calendars.
  app.get('/api/occurrences', (req, res) => {
    const [from, to] = [Date.parse(req.query.from), Date.parse(req.query.to)]
    if (!(from < to)) return res.status(400).json({ error: t('That is not a span of time.') })
    res.json(withBookings(calendars.between(from, to)))
  })

  // Events matching a search, shown above the mail results in the search field.
  app.get('/api/occurrences/search', (req, res) => res.json(calendarOn() ? withBookings(reading.search(String(req.query.q ?? ''))) : []))

  // Shows a place (an event's, or a hotel a message books) in Maps, or in Google Maps off the Mac.
  app.post('/api/maps', (req, res) => {
    const place = typeof req.body.place === 'string' ? req.body.place.trim() : ''
    if (!place) return res.status(400).json({ error: t('There is no place to show.') })
    openExternal?.(mapsLink(place))
    res.json({})
  })

  // Place suggestions for a name typed in the event editor, from Photon; empty when Photon is unreachable.
  app.get('/api/places', async (req, res) => res.json(await places(String(req.query.q ?? '')).catch(() => [])))

  app.get('/api/event', (req, res) => {
    const event = reading.event(req.query.id)
    if (!event) return res.status(404).json({ error: t('That event is no longer in the calendar.') })
    res.json(event)
  })

  app.get('/api/event/booking',async (req, res) => res.json(await bookingOf(String(req.query.id), writtenTo)))

  // The meeting a mail is about (meetingIn): { invite, calendars }, where `calendars` says whether the account's calendars
  // are shown, so a cancelled meeting not in them can say so.
  app.get('/api/meeting', async (req, res) => {
    const { account, uid, start, subject, topic, organizer, name, messageId } = req.query
    const known = listAccounts().find((candidate) => candidate.id === account)
    if (!known) return res.json({ invite: null, calendars: false })
    const invite = await meetingIn(known, { uid, start, subject, topic, organizer, name, messageId })
    res.json({ invite, calendars: copy.list().some((calendar) => calendar.source === known.id) })
  })

  // Free times to propose instead of a meeting's time (timesFor).
  app.get('/api/free-times', (req, res) => {
    const { start, end, uid } = req.query
    if (!isTime(start) || !isTime(end)) throw misfit()
    res.json(timesFor({ start: String(start), end: String(end), uid: uid ? String(uid) : undefined }))
  })

  app.post('/api/free-busy', async (req, res) => {
    const { calendar, guests, start, end, uid } = req.body
    if (!isTime(start) || !isTime(end) || !Array.isArray(guests) || !guests.every((guest) => typeof guest === 'string')) throw misfit()
    res.json(await freeBusy({ calendar: String(calendar), guests, start, end, uid: uid ? String(uid) : undefined }))
  })

  app.get('/api/clashes',(req, res) => res.json(calendars.clashes(String(req.query.start), String(req.query.end), { uid: req.query.uid })))

  // Creating, changing, deleting and answering events in the calendars Dispatch can write to (calendars.ts). A draft has
  // the shape events.ts defines; `which` says whether a change to a repeating event applies to this occurrence ('one'),
  // this and later ones ('following'), or all.
  app.get('/api/calendars/writable', (req, res) => res.json(writing.writable()))
  const WHICH = ['one', 'following', 'all']

  // Each changes the copy and responds at once; the calendar's server is updated in the background, which notifies the
  // windows and mails the guests.
  app.post('/api/event', async (req, res) => {
    const { calendar, ...fields } = req.body
    const { id } = await writing.create(calendar, draftOf(fields))
    res.json({ id })
  })

  app.patch('/api/event', async (req, res) => {
    const { id, which, calendar, ...fields } = req.body
    const draft = draftOf(fields)
    if (Object.keys(draft).length) await writing.change(id, draft, { which: which && WHICH.includes(which) ? which : 'all' })
    if (typeof calendar === 'string') await writing.move(id, calendar)
    res.json({})
  })

  // Its mail is matched against the event, so it is found before the event goes from the copy.
  app.delete('/api/event', async (req, res) => {
    const { id, which, done } = req.body
    const calling = done ? await callingOff(String(id)) : null
    await writing.remove(String(id), { which: which && WHICH.includes(which) ? which : 'all' })
    if (calling) {
      await moveMail([calling], 'archive')
      broadcast({ type: 'mail', accountId: calling.accountId })
    }
    res.json({})
  })

  app.post('/api/event/answer', async (req, res) => {
    const { id, answer, tell, which } = req.body
    await writing.respond(id, answer, { tell: tell !== false, which: which === 'one' ? 'one' : 'all' })
    res.json({ answer })
  })
}
