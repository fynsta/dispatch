import express from 'express'
import { listAccounts } from '../accounts/accounts.ts'
import * as log from '../log.ts'
import * as smtp from '../mail/send.ts'
import * as booking from './booking.ts'
import { bookedPage, cancelledPage, cancelPage, closedPage, homePage, languageOf, linkPage, ZONE_SCRIPT, zoneOr } from './bookpage.ts'
import * as calendars from './calendars.ts'
import { draftOf } from './events.ts'

const ownerOfCalendar = (id: string) =>
  listAccounts().find((a: import('../accounts/accounts.ts').Account) => a.id === calendars.list().find((c) => c.id === id)?.source) ?? null

/**
 * Booking time with the user, on a server of their own (booking.ts): what it reads and writes of the calendars.
 */
export function startBooking({ broadcast }: { broadcast: import('../events.js').Broadcast }) {
  booking.start({
    // Settings → Booking's Busy in keeps only what differs from this: a calendar shown counts, a hidden one doesn't.
    counting: (busy) =>
      calendars
        .list()
        .filter((c) => busy[c.id] ?? !c.hidden)
        .map((c) => c.id),
    busy: (from, to, ids) =>
      calendars
        .between(from, to, { hidden: true })
        .filter((o) => o.busy && ids.includes(o.calendar))
        .map((o) => ({ start: o.start, end: o.end, allDay: o.allDay })),
    refresh: async (ids) => {
      for (const id of ids) await calendars.fetchNow(id)
      return ids.every(calendars.fetched)
    },
    // Booked once its server has made the event, whose UID the booking keeps; the invitation goes from the queue, which
    // tells the Mac if it couldn't.
    create: async (calendar, draft) => {
      const { uid } = await (await calendars.create(calendar, draftOf(draft))).done
      return { uid }
    },
    occurrence: (calendar, uid) => calendars.occurrenceOf(calendar, uid),
    remove: async (calendar, uid, { untold } = {}) => {
      const occurrence = calendars.occurrenceOf(calendar, uid)
      if (occurrence) await (await calendars.remove(occurrence.id, { untold })).done
    },
    notice: (text) => broadcast({ type: 'notice', text, alert: true, booking: true }),
    // A booking stands whether or not its mail goes; the Mac's news has said so already.
    mailOwner: async (calendar, { subject, text, replyTo }) => {
      const owner = ownerOfCalendar(calendar)
      if (!owner) return
      try {
        await smtp.send(owner, { to: owner.email, subject, text, replyTo })
      } catch (error) {
        log.warn('booking: could not mail the owner', { error })
      }
    },
  })
}

/**
 * A page's handler, given Express's request and response, which have no types of their own.
 */
export type Page = (req: any, res: any, next: () => void) => unknown

/**
 * The booking pages (booking.ts, bookpage.js), the only ones without the token, on a server of its own alone: people
 * outside see the free times of a link that is open, book one, and cancel what they booked. Nothing else.
 */
export function bookingPages(app: { set(name: string, value: unknown): void; use(path: string, page: Page): void; get(path: string, page: Page): void; post(path: string, ...pages: Page[]): void }, { trustProxy }: { trustProxy?: unknown }) {
  // Behind a reverse proxy at `trustProxy` (addresses, subnets or Express's names for them), who asks is who the proxy
  // says; the limits go by that. Without one, X-Forwarded-For is anyone's to write, so who asks is who connects.
  if (trustProxy) app.set('trust proxy', trustProxy)
  const lang = (req: any) => languageOf(req.get('accept-language'))
  const form = express.urlencoded({ extended: false, limit: '20kb', parameterLimit: 20 })
  app.use('/book', (req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex',
      'x-dispatch': 'booking',
    })
    if (booking.allowed(req.ip)) return next()
    res.status(429).type('text').send(lang(req) === 'de' ? 'Versuche es später noch einmal.' : 'Try again later.')
  })
  app.get('/book', (req, res) => res.send(homePage({ lang: lang(req) })))
  app.get('/book/zone.js', (req, res) => res.type('js').send(ZONE_SCRIPT))
  app.get('/book/cancel/:token', (req, res) => {
    const found = booking.cancelling(req.params.token)
    res.status(found && !found.gone ? 200 : 404).send(cancelPage({ lang: lang(req), token: req.params.token, booking: found }))
  })
  app.post('/book/cancel/:token', form, async (req, res) => {
    try {
      const was = await booking.cancel(req.params.token)
      res.send(was.gone ? cancelPage({ lang: lang(req), booking: was }) : cancelledPage({ lang: lang(req), booking: was }))
    } catch (caught) {
      const error = (caught as Error & { refused?: string })
      if (!error.refused) log.warn('booking: could not cancel', { error })
      res.status(error.refused ? 404 : 503).send(cancelPage({ lang: lang(req), booking: null }))
    }
  })
  // The free times alone, start and end, as JSON.
  app.get('/book/:link/times', (req, res) => {
    const about = booking.about(req.params.link)
    if (!about) return res.status(404).json({ error: 'This link is closed.' })
    const length = about.lengths.includes(Number(req.query.length)) ? Number(req.query.length) : about.lengths[0]
    res.json({ length, lengths: about.lengths, times: booking.times(req.params.link, length) })
  })
  type Shown = { status?: number; error?: string; unreached?: string; form?: import('./bookpage.ts').Form; start?: string } 
  const showLink = (req: any, res: any, { status = 200, error, unreached, form: given, start } = ({} as Shown)) => {
    const id = req.params.link
    const about = booking.about(id)
    if (!about) return res.status(404).send(closedPage({ lang: lang(req) }))
    const asked = given ?? req.query
    const length = about.lengths.includes(Number(asked.length)) ? Number(asked.length) : about.lengths[0]
    const tz = zoneOr(String(asked.tz ?? ''), about.zone)
    const times = booking.times(id, length)
    const day = String(req.query.day ?? '')
    const month = String(req.query.month ?? '')
    res.status(status).send(linkPage({ lang: lang(req), id, about, tz, length, day, month, askZone: !asked.tz, start: start ?? (req.query.start ? String(req.query.start) : null), times, error, unreached, form: given }))
  }
  app.get('/book/:link', (req, res) => showLink(req, res))
  app.post('/book/:link', form, async (req, res) => {
    // Only a form is read: any other kind of body leaves none, which is a form with nothing in it.
    const body = req.body ?? {}
    const given = { ...body, guests: [].concat(body.guests ?? []).filter(Boolean) }
    // Asked first, as a link for one message closes once booked.
    const about = booking.about(req.params.link)
    try {
      const made = await booking.book(req.params.link, given)
      res.send(bookedPage({ lang: lang(req), tz: zoneOr(String(given.tz ?? ''), about?.zone ?? 'UTC'), name: about?.name, ...made }))
    } catch (caught) {
      const error = (caught as Error & { refused?: string, address?: string })
      if (error.refused === 'closed') return res.status(410).send(closedPage({ lang: lang(req) }))
      if (error.refused === 'form') return showLink(req, res, { status: 400, error: 'form', form: given, start: given.start })
      if (error.refused === 'address') return showLink(req, res, { status: 400, error: 'address', unreached: error.address, form: given, start: given.start })
      if (error.refused === 'taken') return showLink(req, res, { status: 409, error: 'taken', form: { tz: given.tz, length: given.length } })
      if (!error.refused) log.warn('booking: could not book', { error })
      showLink(req, res, { status: 503, error: 'later', form: { tz: given.tz, length: given.length } })
    }
  })
}
