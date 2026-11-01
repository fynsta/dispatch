import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as calendars from './calendars.js'
import { keepLinks, linkOf, withBookings } from './links.js'

beforeEach(() => calendars.open(mkdtempSync(join(tmpdir(), 'dispatch-links-'))))
afterEach(() => calendars.close())

const eventOf = (uid) => ({ id: calendars.idOf({ calendar: 'c1', href: `${uid}.ics`, uid, key: '' }), start: '2026-12-09T14:10:00.000Z', end: '2026-12-09T19:50:00.000Z', summary: 'Flight to Doha (QR 124)' })

describe('which message booked which event', () => {
  it('keeps the events a message’s bookings have, by their UID, and what of the message each is', () => {
    keepLinks('a1', '<znqjix@qatar.com>', 'flights', [{ airline: 'QR', number: '96', event: eventOf('qr96@google.com') }, { airline: 'QR', number: '818' }])
    expect(linkOf('qr96@google.com')).toEqual({ account: 'a1', messageId: '<znqjix@qatar.com>', kind: 'flights' })
    expect(linkOf('qr818@google.com')).toBeNull()
  })

  it('takes the newest message that books an event, as a changed booking does', () => {
    keepLinks('a1', '<booked@qatar.com>', 'flights', [{ event: eventOf('qr96@google.com') }])
    keepLinks('a1', '<changed@qatar.com>', 'flights', [{ event: eventOf('qr96@google.com') }])
    expect(linkOf('qr96@google.com')?.messageId).toBe('<changed@qatar.com>')
  })

  it('gives each event the kind of booking it is: its mail’s, else what its title says as Gmail titles them', () => {
    keepLinks('a1', '<tix@example.com>', 'tickets', [{ event: eventOf('final@google.com') }])
    const o = (uid, summary, allDay = false, kind) => ({ uid, summary, allDay, ...(kind && { kind }) })
    const kinds = withBookings([
      o('final@google.com', 'Cup final'),
      o('a', 'Flight to Doha (QR 124)'),
      o('b', 'Stay at Maple Inn', true),
      o('c', 'Stay at Maple Inn'),
      o('d', 'Train to München Hbf'),
      o('e', 'Reservation at Bellavista'),
      o('f', 'Appointment with Swapfiets'),
      o('g', 'Lunch with Lena'),
      o('h', 'Flight to Doha (QR 124)', true, 'birthday'),
    ]).map((x) => x.kind ?? null)
    expect(kinds).toEqual(['tickets', 'flights', 'hotels', null, 'trains', 'restaurants', 'appointments', null, 'birthday'])
  })

  it('keeps nothing of a message without a Message-ID', () => {
    keepLinks('a1', undefined, 'flights', [{ event: eventOf('qr96@google.com') }])
    expect(linkOf('qr96@google.com')).toBeNull()
  })
})
