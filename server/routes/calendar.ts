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
import * as log from '../log.ts'
import * as mail from '../mail/mail.ts'
import * as smtp from '../mail/send.ts'
import { callingOff, inviteOf, meetingIn, meetingOfMail } from '../mail/sources.ts'
import * as tasks from '../tasks/tasks.ts'
import { t } from '../words.ts'
import { isTime, misfit, shown, writtenTo } from './shared.ts'
import { bookingOf } from '../mail/booked.ts'

type MailAccount = import('../mail/imap.ts').MailAccount
type ParsedMail = import('mailparser').ParsedMail
type Person = import('../api/mail.js').Person
type Invite = import('../api/calendar.js').Invite
type Rsvp = import('../api/calendar.js').Rsvp

/**
 * Calendars and events: showing, making and changing them, answering invitations.
 */
export function calendarRoutes(app: import('../api/calendar.js').App, { broadcast, calendarOn, move, openExternal, showCalendars }: import('./shared.ts').Context) {
  // Answers an invitation in a message, accepted, tentative or declined, by mail to its organizer, which their calendar
  // reads; or Outlook's mail inviting to a meeting, which carries no invitation, in the calendar Exchange put it in.
  app.post('/api/rsvp', async (req, res) => {
    const { accountId, folder, uid, answer, tell = true } = req.body
    const account = getAccount(accountId)
    const parsed = await mail.message(account, folder, uid)
    const ics = inviteText(parsed.attachments)
    const invite = await meetingOfMail(account, parsed)
    const organizer = invite?.organizer
    if (!invite || !organizer?.address || invite.cancelled) return res.status(400).json({ error: t('There is no invitation to answer here.') })
    if (invite.answer === answer) return res.json({ answer })
    // In the account's calendar, it is answered there, which marks it in the calendar too and tells the organizer; one the
    // server refuses comes back unanswered.
    const inCalendar = calendarOn() && (invite.event ?? calendars.inCalendar(account.id, invite.uid, { at: invite.occurrence ?? null }))
    if (inCalendar) {
      await (await calendars.respond(inCalendar, answer, { tell, which: invite.occurrence ? 'one' : 'all' })).given()
      saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: answer })
      log.info('rsvp: answered in the calendar', { account: account.id, answer })
      return res.json({ answer, calendar: true })
    }
    if (!ics) return res.status(400).json({ error: t('There is no invitation to answer here.') })
    const unsaved = tell ? await mailAnswer(account, parsed, ics, invite, organizer, answer) : null
    saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: calendars.answerOf(account.id, invite.uid) })
    // Another window showing the invitation shows the answer.
    broadcast({ type: 'calendar' })
    log.info('rsvp: answered', { account: account.id, answer })
    res.json(unsaved ? { answer, warning: unsavedWarning(unsaved) } : { answer })
  })

  // Proposes another time for an invitation in a message. In a Microsoft account's calendar, Exchange takes it with a Maybe
  // or a No and keeps it with the meeting. Elsewhere it is mailed to the organizer as iCalendar's COUNTER, as Google
  // Calendar sends its own, which has no other way; one not answered yet is answered Maybe, in the account's calendar when
  // it is there, else in the proposal.
  app.post('/api/rsvp/propose', async (req, res) => {
    const { accountId, folder, uid, start, end, comment = '' } = req.body
    if (!isTime(start) || !isTime(end) || Date.parse(end) <= Date.parse(start) || typeof comment !== 'string') throw misfit()
    const account = getAccount(accountId)
    const parsed = await mail.message(account, folder, uid)
    const ics = inviteText(parsed.attachments)
    const invite = ics ? inviteOf(account, parsed) : null
    if (!ics || invite?.method !== 'REQUEST' || !invite.organizer?.address || invite.cancelled) return res.status(400).json({ error: t('There is no invitation to answer here.') })
    const proposed = { start: new Date(start).toISOString(), end: new Date(end).toISOString() }
    const said = comment.slice(0, 2000)
    const inCalendar = calendarOn() && calendars.inCalendar(account.id, invite.uid)
    if (inCalendar && calendars.kindOf(account.id) === 'microsoft') {
      const answer = invite.answer === 'declined' ? 'declined' : 'tentative'
      await (await calendars.respond(inCalendar, answer, { proposal: { ...proposed, comment: said } })).given()
      saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: answer, proposed })
      log.info('rsvp: proposed a new time in the calendar', { account: account.id })
      return res.json({ answer })
    }
    const answer = invite.answer ?? 'tentative'
    if (inCalendar && !invite.answer) await (await calendars.respond(inCalendar, answer)).given()
    const me = await ownAddress(account, invite.attendees)
    const at = new Date(start).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
    const unsaved = await mailAbout(account, parsed, {
      from: me,
      to: invite.organizer,
      summary: invite.summary,
      method: 'COUNTER',
      ics: counterTo(ics, me, answer, { ...proposed, comment: said }),
      said: [`Proposed: ${at}`, said].join('\n\n'),
    })
    saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: calendars.answerOf(account.id, invite.uid), proposed })
    broadcast({ type: 'calendar' })
    log.info('rsvp: proposed a new time', { account: account.id })
    res.json(unsaved ? { answer, warning: unsavedWarning(unsaved) } : { answer })
  })

  // A guest's proposal in a message, of another time for a meeting the user organizes: moves the meeting there, which tells
  // its guests, or keeps it where it is and tells the guest so.
  app.post('/api/proposal', async (req, res) => {
    const { accountId, folder, uid, move } = req.body
    const account = getAccount(accountId)
    const parsed = await mail.message(account, folder, uid)
    const ics = inviteText(parsed.attachments)
    const proposal = ics ? inviteOf(account, parsed) : null
    if (!ics || proposal?.method !== 'COUNTER' || !proposal.proposer) return res.status(400).json({ error: t('There is no proposal to answer here.') })
    const key = keyOf(account.id, proposal)
    if (move) {
      if (!proposal.event) return res.status(400).json({ error: t('The meeting is not in your calendar.') })
      await calendars.change(proposal.event, draftOf({ start: proposal.start, end: proposal.end }), { which: proposal.occurrence ? 'one' : 'all' })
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

  /**
   * Of the account's addresses, an alias or one it sends as, the one among `people`, else its own; as { name, address }.
   */
  async function ownAddress(account: MailAccount, people: Person[]) {
    const own = await identities.identities(account).catch(() => [{ name: account.name, email: account.email.toLowerCase() }])
    const named = own.find((i) => people.some((p) => p.address === i.email.toLowerCase()))
    return named ? { name: named.name || account.name, address: named.email } : { name: account.name, address: account.email }
  }

  /**
   * Mails the organizer the answer to an invitation in a message, from the address invited, as the organizer asked it.
   */
  async function mailAnswer(account: MailAccount, parsed: ParsedMail, ics: string, invite: Invite, organizer: Person, answer: Rsvp) {
    const me = await ownAddress(account, invite.attendees)
    return mailAbout(account, parsed, { from: me, to: organizer, summary: invite.summary, method: 'REPLY', ics: replyTo(ics, me, answer) })
  }

  /**
   * Mails `to` ({ name, address }) an iTIP message `ics` about the meeting a message is about, as a reply to it, `from` one
   * of the account's addresses, with `said` after what it says. Resolves to the error saving it to Sent, if that failed.
   */
  function mailAbout(account: MailAccount, parsed: ParsedMail, { from, to, summary, method, ics, said = '' }: { from: { name?: string; address: string }; to: Person; summary?: string | null; method: string; ics: string; said?: string }) {
    return smtp.send(account, {
      ...imip({ method, ics, to: [to], summary: summary || parsed.subject, name: from.name || from.address, from: from.address, said }),
      inReplyTo: parsed.messageId,
      references: [parsed.references, parsed.messageId].flat().filter((id): id is string => Boolean(id)),
    })
  }

  // Shows an account's calendars, as showCalendars does, and no longer.
  app.post('/api/accounts/:id/calendar', async (req, res) =>
    res.json(shown(await showCalendars(getAccount(req.params.id), String(req.body.url ?? '').trim() || undefined))),
  )

  app.delete('/api/accounts/:id/calendar', (req, res) => {
    const { calendar: _, ...account } = getAccount(req.params.id)
    calendars.forget(account.id)
    tasks.forget(account.id)
    const saved = saveAccount({ ...account, calendar: null })
    broadcast({ type: 'calendar' })
    broadcast({ type: 'tasks' })
    res.json(shown(saved))
  })

  // The calendars shown (see calendars.js), following one by its address, and naming, coloring and hiding them.
  app.get('/api/calendars', (req, res) => res.json(calendars.list()))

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

  // What happens from `from` to `to` (ISO instants) in the calendars shown, one occurrence in full, and what clashes with a time.
  app.get('/api/occurrences', (req, res) => {
    const [from, to] = [Date.parse(req.query.from), Date.parse(req.query.to)]
    if (!(from < to)) return res.status(400).json({ error: t('That is not a span of time.') })
    res.json(withBookings(calendars.between(from, to)))
  })

  // The events a search finds, as the search field shows them above the mail it finds.
  app.get('/api/occurrences/search', (req, res) => res.json(calendarOn() ? withBookings(calendars.search(String(req.query.q ?? ''))) : []))

  // Shows a place, an event's or a hotel's a message books, in Maps, or on Google Maps off the Mac.
  app.post('/api/maps', (req, res) => {
    const place = typeof req.body.place === 'string' ? req.body.place.trim() : ''
    if (!place) return res.status(400).json({ error: t('There is no place to show.') })
    openExternal?.(mapsLink(place))
    res.json({})
  })

  // The places a name being typed in the editor may be, from Photon; none where it can't be reached.
  app.get('/api/places', async (req, res) => res.json(await places(String(req.query.q ?? '')).catch(() => [])))

  app.get('/api/event', (req, res) => {
    const event = calendars.event(req.query.id)
    if (!event) return res.status(404).json({ error: t('That event is no longer in the calendar.') })
    res.json(event)
  })

  app.get('/api/event/booking',async (req, res) => res.json(await bookingOf(String(req.query.id), writtenTo)))

  // The meeting a mail is about (see meetingIn): { invite, calendars }, `calendars` whether the account's calendars are
  // shown, so that one called off and not in them can say so.
  app.get('/api/meeting', async (req, res) => {
    const { account, uid, start, subject, topic, organizer, name, messageId } = req.query
    const known = listAccounts().find((a) => a.id === account)
    if (!known) return res.json({ invite: null, calendars: false })
    const invite = await meetingIn(known, { uid, start, subject, topic, organizer, name, messageId })
    res.json({ invite, calendars: calendars.list().some((c) => c.source === known.id) })
  })

  // Free times to propose in place of a meeting's (see timesFor).
  app.get('/api/free-times', (req, res) => {
    const { start, end, uid } = req.query
    if (!isTime(start) || !isTime(end)) throw misfit()
    res.json(timesFor({ start: String(start), end: String(end), uid: uid ? String(uid) : undefined }))
  })

  app.post('/api/free-busy', async (req, res) => {
    const { calendar, guests, start, end, uid } = req.body
    if (!isTime(start) || !isTime(end) || !Array.isArray(guests) || !guests.every((g) => typeof g === 'string')) throw misfit()
    res.json(await freeBusy({ calendar: String(calendar), guests, start, end, uid: uid ? String(uid) : undefined }))
  })

  app.get('/api/clashes',(req, res) => res.json(calendars.clashes(String(req.query.start), String(req.query.end), { uid: req.query.uid })))

  // Events made, changed, deleted and answered in the calendars Dispatch can write to; see calendars.js. A draft is as
  // events.js has it; `which` says whether a change to a repeating event is to this occurrence ('one'), this one and those
  // after it ('following'), or all of them.
  app.get('/api/calendars/writable', (req, res) => res.json(calendars.writable()))
  const WHICH = ['one', 'following', 'all']

  // Each changes the copy and answers; the calendar's server has it behind, which tells the windows and mails the guests.
  app.post('/api/event', async (req, res) => {
    const { calendar, ...fields } = req.body
    const { id } = await calendars.create(calendar, draftOf(fields))
    res.json({ id })
  })

  app.patch('/api/event', async (req, res) => {
    const { id, which, ...fields } = req.body
    await calendars.change(id, draftOf(fields), { which: which && WHICH.includes(which) ? which : 'all' })
    res.json({})
  })

  // Its mail is matched against the event, so it is found before the event goes from the copy.
  app.delete('/api/event', async (req, res) => {
    const { id, which, done } = req.body
    const calling = done ? await callingOff(String(id)) : null
    await calendars.remove(String(id), { which: which && WHICH.includes(which) ? which : 'all' })
    if (calling) {
      await move([calling], 'archive')
      broadcast({ type: 'mail', accountId: calling.accountId })
    }
    res.json({})
  })

  app.post('/api/event/answer', async (req, res) => {
    const { id, answer, tell, which } = req.body
    await calendars.respond(id, answer, { tell: tell !== false, which: which === 'one' ? 'one' : 'all' })
    res.json({ answer })
  })
}
