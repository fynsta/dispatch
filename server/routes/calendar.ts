import { findAccount, getAccount, saveAccount } from '../accounts/accounts.ts'
import { answerInvitation, answerProposal, proposeTime } from '../calendar/answering.ts'
import * as calendars from '../calendar/calendars.ts'
import { withBookings } from '../calendar/links.ts'
import { draftOf } from '../calendar/events.ts'
import { freeBusy, timesFor } from '../calendar/freebusy.ts'
import { mapsLink } from '../calendar/maps.ts'
import { places } from '../calendar/places.ts'
import { showCalendars } from '../allowed.ts'
import { calendarOn } from '../settings.ts'
import { moveMail } from '../mail/moving.ts'
import { callingOff } from '../mail/sources.ts'
import { meetingIn } from '../mail/invitations.ts'
import { t } from '../text/words.ts'
import { writtenTo } from '../mail/written.ts'
import { isTime } from '../text/dates.ts'
import { misfit, shown, type Context } from './shared.ts'
import { bookingOf } from '../bookings/booked.ts'
import type { App } from '../api/calendar.js'
import * as writing from '../calendar/writing.ts'
import * as reading from '../calendar/reading.ts'
import * as copy from '../calendar/copy.ts'
import * as db from '../tasks/db.ts'

/** Routes for calendars and events: showing, creating and changing them, and answering invitations. */
export function calendarRoutes(app: App, { broadcast, openExternal }: Context) {
  // Answering the meeting a message is about (answering.ts); every window showing it shows the answer.
  app.post('/api/rsvp', async (req, res) => {
    const { accountId, folder, uid, answer, tell = true } = req.body
    res.json(await answerInvitation(getAccount(accountId), { folder, uid }, answer, { tell }))
    broadcast({ type: 'calendar' })
  })

  app.post('/api/rsvp/propose', async (req, res) => {
    const { accountId, folder, uid, start, end, comment = '' } = req.body
    if (!isTime(start) || !isTime(end) || Date.parse(end) <= Date.parse(start) || typeof comment !== 'string') throw misfit()
    const proposed = { start: new Date(start).toISOString(), end: new Date(end).toISOString() }
    res.json(await proposeTime(getAccount(accountId), { folder, uid }, proposed, comment.slice(0, 2000)))
    broadcast({ type: 'calendar' })
  })

  app.post('/api/proposal', async (req, res) => {
    const { accountId, folder, uid, move } = req.body
    res.json({ outcome: await answerProposal(getAccount(accountId), { folder, uid }, Boolean(move)) })
    broadcast({ type: 'calendar' })
  })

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
    res.json(copy.list())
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
    const known = findAccount(account)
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
    const refused = typeof calendar === 'string' && writing.moveRefusal(id, calendar)
    if (refused) throw new Error(refused)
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
