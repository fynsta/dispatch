import { findAccount, listAccounts } from '../accounts/accounts.ts'
import { takeHanded } from '../accounts/adding.ts'
import { saveCalendarChoices } from '../calendar/choices.ts'
import { saveLocalRules } from '../mail/rules.ts'
import { saveMuted } from '../mail/mute.ts'
import { saveOauthClients } from '../accounts/oauth.ts'
import * as booking from '../calendar/booking.ts'
import { bookingShown, changeBooking, renewBookingLink } from '../calendar/bookingSettings.ts'
import * as link from '../link.ts'
import { forgetAccount } from '../removing.ts'
import * as schedule from '../mail/schedule.ts'
import { invitationOf } from '../mail/invitations.ts'
import { woken } from '../mail/woken.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'
import { failsWith, misfit, type Context } from './shared.ts'
import type { App } from '../api/handing.js'
import * as writing from '../calendar/writing.ts'

/** Routes for the user's own Dispatch server: linking from the Mac, what the server receives, and booking. */
export function linkRoutes(app: App, { calendarNews, watchAll }: Context) {
  // The linked Dispatch server, for Settings: link with its address and token, or unlink, which brings its jobs back
  // here; with `anyway`, unlinks even if the server doesn't answer (link.ts).
  app.get('/api/server', (req, res) => res.json(link.status()))
  app.post('/api/server', async (req, res) => res.json(await failsWith(400, () => link.link(req.body.url, req.body.token))))
  app.delete('/api/server', async (req, res) => {
    await failsWith(502, () => link.unlink({ anyway: req.body.anyway === true }))
    res.json(link.status())
  })

  // The address outsiders use to reach the server, for booking; '' removes it, and every booking link with it.
  app.put('/api/server/public', async (req, res) => res.json(await failsWith(400, () => link.setPublic(req.body.address))))

  // Settings → Booking, the user's own link, and the links for a single message, made and kept on the server (booking.ts).
  // `available` is false without a server with a public address, or with calendars off, and then nothing of it shows.
  app.get('/api/booking', (req, res) => res.json(bookingShown()))
  app.put('/api/booking', (req, res) => (changeBooking(req.body ?? {}), res.json({})))
  app.post('/api/booking/renew', (req, res) => (renewBookingLink(), res.json({})))
  app.get('/api/booking/links', async (req, res) => res.json(await link.booking('GET /api/link/booking/links')))
  app.post('/api/booking/links', async (req, res) => res.json(await link.booking('POST /api/link/booking/links', req.body)))
  app.delete('/api/booking/links/:id', async (req, res) => res.json(await link.booking('DELETE /api/link/booking/links/:id', undefined, { params: { id: req.params.id } })))
  // The event for an invitation that bounced; the reader asks again when it shows the message, which may have been read
  // before the calendar had the event (e.g. a booking's invitation bouncing at once).
  app.post('/api/bounce/invitation', (req, res) => {
    if (!Array.isArray(req.body.recipients)) throw misfit()
    res.json(invitationOf(req.body, req.body.at))
  })
  // Cancels a booking from here like its cancel link does, using the token in its event's notes: for one whose invitation
  // bounced, so the guests it couldn't reach (`untold`) aren't mailed again. The server doesn't report a cancellation the
  // user made, so the calendar is re-read here.
  app.post('/api/booking/cancel', async (req, res) => {
    res.json(await link.booking('POST /api/link/booking/cancel/:token', { untold: req.body.untold ?? [] }, { params: { token: String(req.body.token ?? '') } }))
    calendarNews()
  })
  app.get('/api/booking/free', async (req, res) => {
    const length = String(Number(req.query.length) || 30)
    res.json(await link.booking('GET /api/link/booking/free', { length, ...(req.query.calendar && { calendar: String(req.query.calendar) }) }))
  })

  // What a linked Mac hands this server (see link.ts on the Mac): accounts with their passwords or sign-ins, sign-in
  // clients, muted conversations, Dispatch's own filters and jobs, which this server then runs as its own.
  app.get('/api/link', (req, res) => res.json({ dispatch: true, accounts: listAccounts().length, jobs: schedule.jobs().length }))
  app.put('/api/link/accounts/:id', async (req, res) => {
    await takeHanded(req.params.id, req.body.account, req.body.secret)
    watchAll()
    res.json({})
  })
  app.delete('/api/link/accounts/:id', async (req, res) => {
    if (findAccount(req.params.id)) await forgetAccount(req.params.id)
    res.json({})
  })
  app.put('/api/link/oauth', (req, res) => {
    saveOauthClients(req.body.clients ?? {})
    res.json({})
  })
  app.put('/api/link/muted', (req, res) => {
    saveMuted(Array.isArray(req.body.muted) ? req.body.muted : [])
    res.json({})
  })
  app.put('/api/link/rules', (req, res) => {
    saveLocalRules(req.body.rules ?? {})
    res.json({})
  })
  app.get('/api/link/jobs', (req, res) => res.json(schedule.jobs()))
  app.get('/api/link/woken', (req, res) => res.json(woken()))
  app.post('/api/link/jobs',(req, res) => res.json({ taken: schedule.take(Array.isArray(req.body.jobs) ? req.body.jobs : []) }))
  app.delete('/api/link/jobs/:id', (req, res) => {
    const job = schedule.give(req.params.id)
    if (!job) throw refusal(404, t('That has gone already, or is being sent.'))
    res.json({ job })
  })
  app.put('/api/link/calendars', (req, res) => {
    const { subscriptions, names, colors, hidden } = req.body.choices ?? {}
    saveCalendarChoices({ subscriptions: subscriptions ?? [], names: names ?? {}, colors: colors ?? {}, hidden: hidden ?? [] })
    calendarNews()
    res.json({})
  })
  app.put('/api/link/booking', (req, res) => {
    booking.configure(req.body)
    res.json({})
  })
  app.get('/api/link/booking/links', (req, res) => res.json(booking.openLinks()))
  app.post('/api/link/booking/links', (req, res) => {
    if (req.body.calendar && !writing.writable().some((calendar) => calendar.id === req.body.calendar)) throw refusal(400, t('That calendar can’t be booked into from here.'))
    res.json(booking.makeLink(req.body))
  })
  app.delete('/api/link/booking/links/:id', (req, res) => (booking.closeLink(req.params.id), res.json({})))
  app.post('/api/link/booking/cancel/:token', async (req, res) => {
    const untold = ([] as unknown[]).concat(req.body.untold ?? []).map((address) => String(address).toLowerCase())
    const cancelled = await booking.cancel(req.params.token, Date.now(), { untold, owner: true }).catch((error) => {
      throw (error as { refused?: boolean }).refused ? refusal(404, t('This booking has been cancelled already, or is over.')) : error
    })
    res.json({ gone: cancelled.gone })
  })
  app.get('/api/link/booking/free', (req, res) => res.json(booking.free(Number(req.query.length), Date.now(), req.query.calendar ? String(req.query.calendar) : undefined)))
  app.post('/api/link/forget', (req, res) => {
    schedule.forget(req.body.accountId, req.body.folder, req.body.items ?? [])
    res.json({})
  })
}
