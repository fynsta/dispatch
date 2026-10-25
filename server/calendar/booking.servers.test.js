// Booking time on a server of its own, over HTTP as people booking reach it, against Radicale and Mailpit.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { CALDAV, delivered, eventually, PASSWORD, serversReady, testAccount } from '../../test/mail-servers.js'
import { startServer } from '../index.js'

const TOKEN = 'test-token'
let base
let account
let home

async function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(`${base}/api/${path}`, { method, headers: { 'x-dispatch-token': TOKEN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await response.json()
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status })
  return data
}

// The test's own requests to Radicale, to put a calendar and an event there as another app would, and to look at it.
const auth = () => ({ authorization: `Basic ${Buffer.from(`${account.email}:${PASSWORD}`).toString('base64')}` })
const dav = (path, method, body, headers = {}) => fetch(new URL(path, CALDAV), { method, body, headers: { ...auth(), ...headers } })
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
/** The events' iCalendar texts in the calendar at `home`. */
async function eventsThere() {
  const listing = await (await dav(home, 'PROPFIND', '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/></d:prop></d:propfind>', { depth: '1', 'content-type': 'application/xml' })).text()
  const hrefs = [...listing.matchAll(/<(?:\w+:)?href>([^<]+\.ics)<\/(?:\w+:)?href>/g)].map((m) => m[1])
  return Promise.all(hrefs.map(async (href) => (await dav(href, 'GET')).text()))
}

// Tomorrow, as the test's zone has it: busy from ten to eleven; the booking at two.
const tomorrow = (hour) => {
  const at = new Date()
  at.setDate(at.getDate() + 1)
  at.setHours(hour, 0, 0, 0)
  return at
}
const ALL_DAY = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [['00:00', '24:00']]]))
const LINK = 'me-abc234'
const book = (fields) => fetch(`${base}/book/${LINK}`, { method: 'POST', body: new URLSearchParams({ length: '60', name: 'Anna Keller', address: 'anna@example.com', ...fields }) })

beforeAll(async () => {
  await serversReady()
  const staticDir = mkdtempSync(join(tmpdir(), 'dispatch-ui-'))
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>Dispatch</title>')
  const { url } = await startServer({ port: 0, token: TOKEN, staticDir, openExternal() {}, booking: true, anyHost: true })
  base = new URL(url).origin
  account = testAccount('Fynn Test')
  home = `/${encodeURIComponent(account.email)}/${randomUUID()}/`
  const made = await dav(
    home,
    'MKCALENDAR',
    `<?xml version="1.0"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:set><d:prop><d:displayname>Work</d:displayname>
      <c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`,
    { 'content-type': 'application/xml' },
  )
  expect(made.status).toBe(201)
  const busy = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', 'BEGIN:VEVENT', 'UID:board', `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(+tomorrow(10))}`, `DTEND:${stamp(+tomorrow(11))}`, 'SUMMARY:Board meeting', 'END:VEVENT', 'END:VCALENDAR']
  await dav(`${home}board.ics`, 'PUT', busy.join('\r\n') + '\r\n', { 'content-type': 'text/calendar' })
  await api(`accounts/${account.id}/calendar`, { url: CALDAV })
  const [work] = await api('calendars/writable')
  expect(work.name).toBe('Work')
  // As a Mac linked to this server would hand it Settings → Booking.
  await api('link/booking', { settings: { hours: ALL_DAY, notice: 0, ahead: 3, lengths: [60], zone: 'Europe/Berlin', bookedIn: work.id, title: '{name} and Fynn', name: 'Fynn Test' }, personal: { id: LINK, open: true }, address: base }, 'PUT')
})

describe('booking against Radicale and Mailpit', () => {
  it('offers the free times, books one into the calendar with its guest, invites them, and cancels it', async () => {
    const { times } = await (await fetch(`${base}/book/${LINK}/times?length=60`)).json()
    const starts = times.map((t) => t.start)
    expect(starts).not.toContain(tomorrow(10).toISOString())
    expect(starts).toContain(tomorrow(14).toISOString())

    const booked = await book({ start: tomorrow(14).toISOString(), note: 'About the deck' })
    expect(booked.status).toBe(200)
    expect(await booked.text()).toContain('The invitation is on its way to <strong>anna@example.com</strong>.')

    const event = (await eventsThere()).find((ics) => ics.includes('Anna Keller and Fynn'))
    expect(event).toMatch(/ATTENDEE[^:]*:mailto:anna@example\.com/i)
    expect(event).not.toContain('About the deck')
    const token = event.replace(/\r\n /g, '').match(/\/book\/cancel\/(\w+)/)[1]
    const [invitation] = await eventually(() => delivered(`to:anna@example.com subject:"Invitation: Anna Keller and Fynn"`).then((m) => m.length && m), 15_000)
    expect(invitation.Snippet).not.toContain('About the deck')
    // Its owner hears of it by mail too, from their own account, with the note, answered to whoever booked.
    const [news] = await eventually(() => delivered(`to:${account.email} subject:"Booked: Anna Keller and Fynn"`).then((m) => m.length && m), 15_000)
    expect(news.Snippet).toContain('About the deck')
    expect(news.ReplyTo.map((r) => r.Address)).toEqual(['anna@example.com'])

    // The same time again is taken.
    expect((await book({ start: tomorrow(14).toISOString() })).status).toBe(409)

    // Opening the cancel link cancels nothing; its button does.
    expect(await (await fetch(`${base}/book/cancel/${token}`)).text()).toContain('Cancel this meeting?')
    expect((await eventsThere()).some((ics) => ics.includes('Anna Keller and Fynn'))).toBe(true)
    const cancelled = await fetch(`${base}/book/cancel/${token}`, { method: 'POST' })
    expect(await cancelled.text()).toContain('Cancelled.')
    expect((await eventsThere()).some((ics) => ics.includes('Anna Keller and Fynn'))).toBe(false)
    await eventually(() => delivered(`to:anna@example.com subject:"Cancelled: Anna Keller and Fynn"`).then((m) => m.length), 15_000)
    await eventually(() => delivered(`to:${account.email} subject:"Cancelled: Anna Keller and Fynn"`).then((m) => m.length), 15_000)
    expect((await fetch(`${base}/book/cancel/${token}`)).status).toBe(404)
  })
})
