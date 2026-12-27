import { findAccount, getAccount } from '../accounts/accounts.ts'
import { answerInvitation, answerProposal, proposeTime } from '../calendar/answering.ts'
import * as calendars from '../calendar/calendars.ts'
import { withBookings } from '../calendar/links.ts'
import { draftOf } from '../calendar/requested.ts'
import { eventFile } from '../calendar/export.ts'
import { eventFileName } from '../text/filenames.ts'
import { importEvents } from '../calendar/importing.ts'
import { freeBusy, timesToPropose } from '../calendar/freebusy.ts'
import { mapsLink } from '../calendar/maps.ts'
import { places } from '../calendar/places.ts'
import { hideCalendars, showCalendars } from '../allowed.ts'
import { isOn } from '../settings.ts'
import { moveMail } from '../mail/moving.ts'
import { cancellationOf } from '../mail/cancellations.ts'
import { meetingIn } from '../mail/invitations.ts'
import { t } from '../text/words.ts'
import { inert, misfit, needsTime, shown, type Context } from './shared.ts'
import { refusal } from '../refusal.ts'
import { bookingOf } from '../bookings/booked.ts'
import * as writing from '../calendar/writing.ts'
import * as reading from '../calendar/reading.ts'
import { hasCalendars, list, writableCalendars } from '../calendar/sources.ts'
import { routes } from '../api/calendar.ts'
import { serving } from './serving.ts'
import type { Express } from 'express'
import { plan, streakOf, tick, withTodos } from '../calendar/planning.ts'
import { moveBetween, movingOf, putBack, replan, replanBack } from '../calendar/rescheduling.ts'

export function calendarRoutes(server: Express, { broadcast, openExternal }: Context) {
  const app = serving(server, routes)
  app.post('/api/rsvp', async (req, res) => {
    const { accountId, folder, uid, answer, tell = true } = req.body
    res.json(await answerInvitation(getAccount(accountId), { folder, uid }, answer, { tell }))
    broadcast({ type: 'calendar' })
  })

  app.post('/api/rsvp/propose', async (req, res) => {
    const { accountId, folder, uid, start, end, comment = '' } = req.body
    needsTime(start, end)
    if (Date.parse(end) <= Date.parse(start)) throw misfit()
    const proposed = { start: new Date(start).toISOString(), end: new Date(end).toISOString() }
    res.json(await proposeTime(getAccount(accountId), { folder, uid }, proposed, comment.slice(0, 2000)))
    broadcast({ type: 'calendar' })
  })

  app.post('/api/proposal', async (req, res) => {
    const { accountId, folder, uid, move } = req.body
    res.json({ outcome: await answerProposal(getAccount(accountId), { folder, uid }, move) })
    broadcast({ type: 'calendar' })
  })

  app.post('/api/accounts/:id/calendar', async (req, res) =>
    res.json(shown(await showCalendars(getAccount(req.params.id), req.body.url?.trim() || undefined))),
  )

  app.delete('/api/accounts/:id/calendar', (req, res) => res.json(shown(hideCalendars(req.params.id))))

  app.get('/api/calendars', (req, res) => {
    res.json(list())
  })

  app.get('/api/calendars/:id/colors', async (req, res) => res.json(await writing.colorsOf(req.params.id)))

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
    res.json({ changed: req.body.id ? await calendars.fetchNow(req.body.id) : await calendars.refreshNow() })
  })

  app.get('/api/occurrences', (req, res) => {
    const [from, to] = [Date.parse(req.query.from), Date.parse(req.query.to)]
    if (!(from < to)) throw refusal(400, t('That is not a span of time.'))
    res.json(withTodos(withBookings(reading.onePerEvent(calendars.between(from, to)))))
  })

  app.get('/api/occurrences/search', (req, res) => res.json(isOn('calendar') ? withTodos(withBookings(reading.search(req.query.q))) : []))

  app.post('/api/maps', (req, res) => {
    const place = req.body.place.trim()
    if (!place) throw refusal(400, t('There is no place to show.'))
    openExternal?.(mapsLink(place))
    res.json({})
  })

  app.get('/api/places', async (req, res) => res.json(await places(req.query.q).catch(() => [])))

  app.get('/api/event', (req, res) => {
    const event = reading.event(req.query.id)
    if (!event) throw refusal(404, t('That event is no longer in the calendar.'))
    res.json(event)
  })

  app.get('/api/event/ics', (req, res) => {
    const event = reading.event(req.query.id)
    const ics = eventFile(req.query.id)
    if (!event || !ics) throw refusal(404, t('That event is no longer in the calendar.'))
    inert(res).attachment(eventFileName(event.summary, t)).type('text/calendar').send(ics)
  })

  app.get('/api/event/booking', async (req, res) => res.json(await bookingOf(req.query.id)))

  app.get('/api/meeting', async (req, res) => {
    const { account, uid, start, subject, topic, organizer, name, messageId } = req.query
    const known = findAccount(account)
    if (!known) return res.json({ invite: null, calendars: false })
    const invite = await meetingIn(known, { uid, start, subject, topic, organizer, name, messageId })
    res.json({ invite, calendars: hasCalendars(known.id) })
  })

  app.get('/api/free-times', (req, res) => {
    const { start, end, uid } = req.query
    needsTime(start, end)
    res.json(timesToPropose({ start, end, uid }))
  })

  app.post('/api/free-busy', async (req, res) => {
    const { calendar, guests, start, end, uid } = req.body
    needsTime(start, end)
    res.json(await freeBusy({ calendar, guests, start, end, uid }))
  })

  app.get('/api/clashes',(req, res) => res.json(calendars.clashes(req.query.start, req.query.end, { uid: req.query.uid })))

  app.get('/api/calendars/writable', (req, res) => res.json(writableCalendars()))

  app.post('/api/calendars/:id/import', async (req, res) => res.json(await importEvents(req.params.id, req.body.files)))

  app.post('/api/event', async (req, res) => {
    const { calendar, ...fields } = req.body
    const { id } = await writing.create(calendar, draftOf(fields))
    res.json({ id })
  })

  app.patch('/api/event', async (req, res) => {
    const { id, which, calendar, ...fields } = req.body
    const draft = draftOf(fields)
    if (calendar !== undefined) writing.mayMove(id, calendar)
    if (Object.keys(draft).length) await writing.change(id, draft, { which })
    if (calendar !== undefined) await writing.move(id, calendar)
    res.json({})
  })

  app.delete('/api/event', async (req, res) => {
    const { id, which, done } = req.body
    const calling = done ? await cancellationOf(id) : null
    await writing.remove(id, { which })
    if (calling) {
      await moveMail([calling], 'archive')
      broadcast({ type: 'mail', accountId: calling.accountId })
    }
    res.json({})
  })

  app.post('/api/event/answer', async (req, res) => {
    const { id, answer, tell, which } = req.body
    await writing.respond(id, answer, { tell, which })
    res.json({ answer })
  })

  app.post('/api/plan', async (req, res) => {
    const { id } = await plan(req.body)
    res.json({ id })
  })

  app.post('/api/plan/done', async (req, res) => {
    const { id, done, line } = req.body
    await tick(id, done, line)
    res.json({})
  })

  app.get('/api/plan/streak', (req, res) => res.json({ streak: streakOf(req.query.id) }))

  app.get('/api/plan/moving', (req, res) => res.json(movingOf(req.query.id)))

  app.put('/api/plan/hours', (req, res) => {
    moveBetween(req.body.id, req.body.hours)
    res.json({})
  })

  app.post('/api/plan/back', async (req, res) => {
    await putBack(req.body.id)
    res.json({})
  })

  app.post('/api/plan/replan', async (req, res) => res.json({ moved: (await replan()).length }))

  app.post('/api/plan/replan/back', async (req, res) => res.json({ back: await replanBack() }))
}
