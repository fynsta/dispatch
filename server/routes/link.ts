import { jobs } from '../mail/schedule.ts'
import { listAccounts, saveAccountWithSecret } from '../accounts/accounts.ts'
import { saveCalendarChoices } from '../calendar/choices.ts'
import { saveLocalRules } from '../mail/rules.ts'
import { saveMuted } from '../mail/mute.ts'
import { saveOauthClients } from '../accounts/oauth.ts'
import { updateSettings } from '../settings.ts'
import * as booking from '../calendar/booking.ts'
import * as calendars from '../calendar/calendars.ts'
import * as link from '../link.ts'
import * as log from '../log.ts'
import * as mail from '../mail/mail.ts'
import * as mailbox from '../mail/mailbox.ts'
import * as schedule from '../mail/schedule.ts'
import { invitationOf } from '../mail/sources.ts'
import * as sync from '../mail/sync.ts'
import { t } from '../words.ts'
import { misfit, servers } from './shared.ts'

/** Routes for the user's own Dispatch server: linking from the Mac, what the server receives, and booking. */
export function linkRoutes(app: import('../api/link.js').App, { broadcast, calendarOn, forgetAccount, host, synced, watchAll }: import('./shared.ts').Context) {
  // The linked Dispatch server, for Settings: link with its address and token, or unlink, which brings its jobs back
  // here; with `anyway`, unlinks even if the server doesn't answer (link.ts).
  app.get('/api/server', (req, res) => res.json(link.status()))
  app.post('/api/server', async (req, res) => {
    try {
      res.json(await link.link(req.body.url, req.body.token))
    } catch (error) {
      res.status(400).json({ error: (error as Error).message })
    }
  })
  app.delete('/api/server', async (req, res) => {
    try {
      await link.unlink({ anyway: req.body.anyway === true })
      res.json(link.status())
    } catch (error) {
      res.status(502).json({ error: (error as Error).message })
    }
  })

  // The address outsiders use to reach the server, for booking; '' removes it, and every booking link with it.
  app.put('/api/server/public', async (req, res) => {
    try {
      res.json(await link.setPublic(req.body.address))
    } catch (error) {
      res.status(400).json({ error: (error as Error).message })
    }
  })

  // Settings → Booking, the user's own link, and the links for a single message, made and kept on the server (booking.ts).
  // `available` is false without a server with a public address, or with calendars off, and then nothing of it shows.
  app.get('/api/booking', (req, res) => {
    if (!link.bookable()) return res.json({ available: false })
    const { settings: own = {}, personal } = link.bookingSettings()
    // Each account's main calendar, which a link from its mail books into.
    const writable = calendars.writable()
    const main = Object.fromEntries(listAccounts().map((account) => [account.id, link.mainCalendar(account.id, writable)]).filter(([, id]) => id))
    res.json({ available: true, settings: { ...link.bookingDefaults(), ...own }, personal, url: `${link.publicAddress()}/book/${personal.id}`, main })
  })
  app.put('/api/booking', (req, res) => {
    const kept = link.bookingSettings()
    const { personal, ...own } = req.body ?? {}
    const open = typeof personal?.open === 'boolean' ? personal.open : kept.personal.open
    updateSettings({ booking: { settings: { ...kept.settings, ...own }, personal: { ...kept.personal, open } } })
    res.json({})
  })
  // Replaces the user's own link; the old one stops working.
  app.post('/api/booking/renew', (req, res) => {
    const kept = link.bookingSettings()
    const name = kept.settings?.name || link.bookingDefaults().name
    updateSettings({ booking: { ...kept, personal: { id: booking.linkId(name), open: true } } })
    res.json({})
  })
  app.get('/api/booking/links', async (req, res) => res.json(await link.booking('GET', '/links')))
  app.post('/api/booking/links', async (req, res) => res.json(await link.booking('POST', '/links', req.body)))
  app.delete('/api/booking/links/:id', async (req, res) => res.json(await link.booking('DELETE', `/links/${encodeURIComponent(req.params.id)}`)))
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
    res.json(await link.booking('POST', `/cancel/${encodeURIComponent(String(req.body.token ?? ''))}`, { untold: req.body.untold ?? [] }))
    if (calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
  })
  app.get('/api/booking/free', async (req, res) => {
    const calendar = req.query.calendar ? `&calendar=${encodeURIComponent(String(req.query.calendar))}` : ''
    res.json(await link.booking('GET', `/free?length=${Number(req.query.length) || 30}${calendar}`))
  })

  // What a linked Mac hands this server (see link.ts on the Mac): accounts with their passwords or sign-ins, sign-in
  // clients, muted conversations, Dispatch's own filters and jobs, which this server then runs as its own.
  app.get('/api/link', (req, res) => res.json({ dispatch: true, accounts: listAccounts().length, jobs: jobs().length }))
  app.put('/api/link/accounts/:id', async (req, res) => {
    const { account, secret } = req.body
    // A shared mailbox opens through the account in `via`, which is already here, and has no secret of its own. The IMAP
    // and SMTP hosts the server reads for every account at start must be present; without them it would fail to start.
    const hasHost = (server: { host?: unknown; port?: unknown } | undefined) => typeof server?.host === 'string' && server.host !== '' && Number.isInteger(server.port)
    const fits =
      /^[\w-]{1,100}$/.test(req.params.id) &&
      typeof account?.email === 'string' &&
      account.email !== '' &&
      typeof account.kind === 'string' &&
      hasHost(account.imap) &&
      hasHost(account.smtp) &&
      (account.via ? typeof account.via === 'string' && listAccounts().some((candidate) => candidate.id === account.via) && secret === undefined : typeof secret === 'string')
    if (!fits) return res.status(400).json({ error: t('An account comes with its address, kind and secret.') })
    const known = listAccounts().find((candidate) => candidate.id === req.params.id)
    if (known && known.email !== account.email) await forgetAccount(known.id)
    const saved = saveAccountWithSecret({ ...account, id: req.params.id }, account.via ? undefined : secret)
    // Signed in anew: restart its connections with the new details.
    await mail.forget(saved.id)
    await sync.stop(saved.id)
    synced.delete(saved.id)
    mailbox.forget(saved.id)
    watchAll()
    log.info('link: took an account', servers(saved))
    res.json({})
  })
  app.delete('/api/link/accounts/:id', async (req, res) => {
    if (listAccounts().some((account) => account.id === req.params.id)) await forgetAccount(req.params.id)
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
  app.get('/api/link/jobs', (req, res) => res.json(jobs()))
  app.post('/api/link/jobs', (req, res) => res.json({ taken: schedule.take(Array.isArray(req.body.jobs) ? req.body.jobs : []) }))
  app.delete('/api/link/jobs/:id', (req, res) => {
    const job = schedule.give(req.params.id)
    if (!job) return res.status(404).json({ error: t('That has gone already, or is being sent.') })
    res.json({ job })
  })
  app.put('/api/link/calendars', (req, res) => {
    const { subscriptions, names, colors, hidden } = req.body.choices ?? {}
    saveCalendarChoices({ subscriptions: subscriptions ?? [], names: names ?? {}, colors: colors ?? {}, hidden: hidden ?? [] })
    if (calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
    res.json({})
  })
  app.put('/api/link/booking', (req, res) => {
    booking.configure(req.body)
    res.json({})
  })
  app.get('/api/link/booking/links', (req, res) => res.json(booking.openLinks()))
  app.post('/api/link/booking/links', (req, res) => {
    if (req.body.calendar && !calendars.writable().some((calendar) => calendar.id === req.body.calendar)) return res.status(400).json({ error: t('That calendar can’t be booked into from here.') })
    res.json(booking.makeLink(req.body))
  })
  app.delete('/api/link/booking/links/:id', (req, res) => (booking.closeLink(req.params.id), res.json({})))
  app.post('/api/link/booking/cancel/:token', async (req, res) => {
    try {
      const untold = ([] as unknown[]).concat(req.body.untold ?? []).map((address) => String(address).toLowerCase())
      res.json({ gone: (await booking.cancel(req.params.token, Date.now(), { untold, owner: true })).gone })
    } catch (error) {
      if (!((error as { refused?: boolean }).refused)) throw error
      res.status(404).json({ error: t('This booking has been cancelled already, or is over.') })
    }
  })
  app.get('/api/link/booking/free', (req, res) => res.json(booking.free(Number(req.query.length), Date.now(), req.query.calendar ? String(req.query.calendar) : undefined)))
  app.post('/api/link/forget', (req, res) => {
    schedule.forget(req.body.accountId, req.body.folder, req.body.items ?? [])
    res.json({})
  })
}
