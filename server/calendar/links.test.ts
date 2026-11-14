import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { keepLinks, linkOf, unlinkedBookings, withBookings } from './links.ts'
import * as copy from './copy.ts'

beforeEach(() => copy.open(mkdtempSync(join(tmpdir(), 'dispatch-links-'))))
afterEach(() => copy.close())

const eventOf = (uid) => ({ id: copy.idOf({ calendar: 'c1', href: `${uid}.ics`, uid, key: '' }), start: '2026-12-09T14:10:00.000Z', end: '2026-12-09T19:50:00.000Z', summary: 'Flight to Doha (QR 124)' })

describe('which message booked which event', () => {
  it('keeps the events a message’s bookings have, by their UID, and what of the message each is', () => {
    keepLinks('a1', '<hbrwdk@qatar.com>', 'flights', [{ airline: 'QR', number: '124', event: eventOf('qr124@google.com') }, { airline: 'QR', number: '306' }])
    expect(linkOf('qr124@google.com')).toEqual({ account: 'a1', messageId: '<hbrwdk@qatar.com>', kind: 'flights', booked: { airline: 'QR', number: '124', event: eventOf('qr124@google.com') } })
    expect(linkOf('qr306@google.com')).toBeNull()
  })

  it('takes the newest message that books an event, as a changed booking does', () => {
    keepLinks('a1', '<booked@qatar.com>', 'flights', [{ event: eventOf('qr124@google.com') }])
    keepLinks('a1', '<changed@qatar.com>', 'flights', [{ event: eventOf('qr124@google.com') }])
    expect(linkOf('qr124@google.com')?.messageId).toBe('<changed@qatar.com>')
  })

  it('gives each event the kind of booking it is: its mail’s, else what its title says as Gmail titles them', () => {
    keepLinks('a1', '<tix@example.com>', 'tickets', [{ event: eventOf('final@google.com') }])
    keepLinks('a1', '<flix@example.com>', 'buses', [{ event: eventOf('flix@google.com') }])
    const o = (uid, summary, allDay = false, kind?) => ({ uid, summary, allDay, ...(kind && { kind }) }) as any
    const kinds = withBookings([
      o('final@google.com', 'Cup final'),
      o('flix@google.com', 'Ride home'),
      o('bus', 'Bus to Hamburg ZOB'),
      o('a', 'Flight to Doha (QR 124)'),
      o('b', 'Stay at Pinecrest Inn', true),
      o('c', 'Stay at Pinecrest Inn'),
      o('d', 'Train to München Hbf'),
      o('e', 'Reservation at Bellavista'),
      o('f', 'Appointment with Swapfiets'),
      o('g', 'Lunch with Lena'),
      o('h', 'Flight to Doha (QR 124)', true, 'birthday'),
    ]).map((x) => x.kind ?? null)
    expect(kinds).toEqual(['tickets', 'buses', 'buses', 'flights', 'hotels', null, 'trains', 'restaurants', 'appointments', null, 'birthday'])
  })

  it('gives a stay its mail’s times to check in and out, and its hotel, where the mail gives a time', () => {
    keepLinks('a1', '<days@booking.com>', 'hotels', [
      { name: 'Pinecrest Inn', checkIn: '2026-12-10T16:00', checkOut: '2026-12-11T11:00', event: eventOf('days@google.com') },
      { name: 'Krone', checkIn: '2026-12-10', checkOut: '2026-12-12', event: eventOf('krone@google.com') },
    ])
    const [days, krone, timed] = withBookings([
      { uid: 'days@google.com', summary: 'Stay at Pinecrest Inn', allDay: true },
      { uid: 'krone@google.com', summary: 'Stay at Krone', allDay: true },
      { uid: 'days@google.com', summary: 'Stay at Pinecrest Inn', allDay: false },
    ])
    expect(days.stay).toEqual({ checkIn: '2026-12-10T16:00', checkOut: '2026-12-11T11:00', hotel: 'Pinecrest Inn' })
    // Days alone say no more than its event; one made timed by the user is theirs.
    expect(krone.stay).toBeUndefined()
    expect(timed.stay).toBeUndefined()
  })

  it('lists the events still to come that were made from a mail or are named as bookings are, whose booking isn’t kept yet', () => {
    const ics = (uid, day, url?, summary = 'Flight to Doha (QR 124)') => ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTART:${day}T141000Z`, `DTEND:${day}T195000Z`, `SUMMARY:${summary}`, ...(url ? [`URL:${url}`] : []), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
    copy.putInCopy('c1', {
      set: [
        { href: 'made.ics', ics: ics('made', '20261209', 'mid:made%40qatar.com', 'Doha, window seat') },
        { href: 'named.ics', ics: ics('named', '20261209') },
        { href: 'lunch.ics', ics: ics('lunch', '20261209', undefined, 'Lunch with Lena') },
        { href: 'past.ics', ics: ics('past', '20261101', 'mid:past%40qatar.com') },
        { href: 'kept.ics', ics: ics('kept', '20261209', 'mid:kept%40qatar.com') },
      ],
    })
    const id = (uid) => copy.idOf({ calendar: 'c1', href: `${uid}.ics`, uid, key: '2026-12-09T14:10:00.000Z' })
    keepLinks('a1', '<kept@qatar.com>', 'flights', [{ event: { id: id('kept') } }])
    expect(unlinkedBookings(Date.parse('2026-11-09')).toSorted()).toEqual([id('made'), id('named')].toSorted())
  })

  it('keeps nothing of a message without a Message-ID', () => {
    keepLinks('a1', undefined, 'flights', [{ event: eventOf('qr124@google.com') }])
    expect(linkOf('qr124@google.com')).toBeNull()
  })
})
