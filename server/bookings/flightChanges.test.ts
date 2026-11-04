import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resetData } from '../../test/platform.ts'
import * as cache from '../mail/cache.ts'
import { changesFor, historyOf, inFull, withChanges } from './flightChanges.ts'

const flight = (over = {}) => ({ airline: 'LX', number: '1902', from: { code: 'ZRH' }, to: { code: 'FCO' }, departs: '2026-11-20T10:40', arrives: '2026-11-20T12:10', ...over })
// A mail of flights as flightsBesides gives it, from SWISS unless it says otherwise.
const said = (id, sent, { booked = [], cancelled = [], codes = [], named = [], address = 'service@swiss.test' } = {}) => ({
  mail: { messageId: id, accountId: 'a1', subject: id, from: address, date: sent },
  address,
  sent,
  booked,
  cancelled,
  codes,
  named,
})
const booking = said('booking', '2026-10-01', { booked: [flight()] })
const of = (mail, others) => changesFor(mail.booked, mail, others)[0]

describe('what became of a flight, as the mail after it says', () => {
  it('takes new times, and keeps them through a reminder that gives the day alone, naming the mail that moved it', () => {
    const moved = said('moved', '2026-10-05', { booked: [flight({ departs: '2026-11-20T11:40', arrives: '2026-11-20T13:10' })] })
    const reminder = said('reminder', '2026-11-18', { booked: [flight({ departs: '2026-11-20', arrives: undefined })] })
    expect(of(booking, [moved, reminder]).change).toEqual({ mail: moved.mail, departs: '2026-11-20T11:40', arrives: '2026-11-20T13:10' })
  })

  it('follows a flight given a new number between the same airports on the same day', () => {
    const renumbered = said('new number', '2026-10-05', { booked: [flight({ number: '7187', departs: '2026-11-20T12:45', arrives: '2026-11-20T14:15' })] })
    const later = said('later', '2026-10-09', { booked: [flight({ number: '7187', departs: '2026-11-20T12:45', arrives: '2026-11-20T14:20' })] })
    expect(of(booking, [renumbered, later]).change).toEqual({ mail: later.mail, number: '7187', departs: '2026-11-20T12:45', arrives: '2026-11-20T14:20' })
  })

  it('says it is cancelled, on its day, or leaving after the mail came where the mail gives no day', () => {
    const cancel = (departs) => said('cancelled', '2026-10-05', { cancelled: [{ airline: 'LX', number: '1902', departs }] })
    expect(of(booking, [cancel('2026-11-20')]).change).toEqual({ mail: cancel().mail, cancelled: true })
    expect(of(booking, [cancel(null)]).change?.cancelled).toBe(true)
    expect(of(booking, [cancel('2026-11-27')]).change).toBeUndefined()
    // Booked again after, as it was, it holds.
    expect(of(booking, [cancel(null), said('rebooked', '2026-10-06', { booked: [flight()] })]).change).toBeUndefined()
  })

  it('follows a flight moved by days on its route, as TAP moves one two days earlier', () => {
    const earlier = said('earlier', '2026-10-05', { booked: [flight({ departs: '2026-11-18T10:40', arrives: '2026-11-18T12:10' })] })
    expect(of(booking, [earlier]).change).toEqual({ mail: earlier.mail, departs: '2026-11-18T10:40', arrives: '2026-11-18T12:10' })
    const elsewhere = said('elsewhere', '2026-10-05', { booked: [flight({ departs: '2026-11-18T10:40', to: { code: 'MXP' } })] })
    expect(of(booking, [elsewhere]).change).toBeUndefined()
    expect(of(booking, [said('weeks', '2026-10-05', { booked: [flight({ departs: '2026-11-16T10:40' })] })]).change).toBeUndefined()
  })

  it('leaves it be where later mail says the same, or books another trip on the same flight', () => {
    expect(of(booking, [said('same', '2026-10-05', { booked: [flight()] })]).change).toBeUndefined()
    expect(of(booking, [said('next week', '2026-10-05', { booked: [flight({ departs: '2026-11-27T11:40' })] })]).change).toBeUndefined()
    expect(of(booking, [said('another', '2026-10-05', { booked: [flight({ number: '1738', to: { code: 'MXP' } })] })]).change).toBeUndefined()
  })
})

describe('what a flight was, as the mail before it said', () => {
  it('says what the last mail of its booking before said, where that is other', () => {
    const change = said('change', '2026-10-05', { booked: [flight({ number: '7187', departs: '2026-11-20T12:45', arrives: '2026-11-20T14:15' })] })
    expect(of(change, [booking])).toMatchObject({ was: { mail: booking.mail, number: '1902', departs: '2026-11-20T10:40', arrives: '2026-11-20T12:10' } })
    expect(of(change, [booking, said('notice', '2026-10-04', { booked: change.booked })]).was).toBeUndefined()
    expect(of(booking, [change]).was).toBeUndefined()
  })

  it('passes over the same news from the booking’s other sender minutes before', () => {
    const moved = { booked: [flight({ arrives: '2026-11-20T12:25' })], codes: ['RKTVNX'] }
    const fromBooking = said('booking.com', '2026-11-04T00:52:29.000Z', { ...moved, address: 'noreply@booking.com' })
    const fromGotogate = said('gotogate', '2026-11-04T00:52:46.000Z', { ...moved, address: 'no-reply@gotogate.test' })
    const before = said('before', '2026-11-03T05:57:09.000Z', { booked: [flight()], codes: ['RKTVNX'], address: 'no-reply@gotogate.test' })
    expect(of(fromGotogate, [before, fromBooking]).was).toMatchObject({ mail: before.mail, arrives: '2026-11-20T12:10' })
  })
})

describe('mail of the same booking', () => {
  const moved = (over) => said('moved', '2026-10-05', { booked: [flight({ arrives: '2026-11-20T12:40' })], address: 'no-reply@gotogate.test', ...over })

  it('is mail with the same booking code, whoever sent it, never one with another', () => {
    const coded = { ...booking, codes: ['RKTVNX'] }
    expect(of(coded, [moved({ codes: ['RKTVNX'] })]).change?.arrives).toBe('2026-11-20T12:40')
    expect(of({ ...coded, address: 'other@gotogate.test' }, [moved({ codes: ['TDWMKA'] })]).change).toBeUndefined()
  })

  it('without one, is mail from the same sender’s domain, not another’s', () => {
    expect(of(booking, [moved({ address: 'alerts@info.swiss.test' })]).change?.arrives).toBe('2026-11-20T12:40')
    expect(of(booking, [moved()]).change).toBeUndefined()
  })

  it('is mail with the code that mail from the booking’s sender gives for the flight, as Booking.com does for Gotogate', () => {
    const vouches = said('notice', '2026-10-05', { named: ['LX1902'], codes: ['RKTVNX'] })
    expect(of(booking, [vouches, moved({ codes: ['RKTVNX'] })]).change?.arrives).toBe('2026-11-20T12:40')
    // Not where that mail names another flight.
    expect(of(booking, [{ ...vouches, named: ['LX1738'] }, moved({ codes: ['RKTVNX'] })]).change).toBeUndefined()
  })
})

describe('what became of a message’s flights, from the copy of mail', () => {
  beforeEach(() => {
    resetData()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-flight-changes-')))
  })
  afterEach(() => cache.close())

  const message = (uid, messageId, date, subject, body = null) => ({ uid, messageId, date, subject, body, seen: true, from: { name: 'SWISS', address: 'service@swiss.test' }, to: [] })
  const opened = { messageId: '<booked@swiss.test>', sent: '2026-10-01T09:00:00.000Z', address: 'booking@swiss.test', subject: 'Your booking', text: '' }

  it('reads mail of the flight from the copy, never opened, before and after, and keeps what each says', () => {
    cache.put('a1', 'INBOX', [
      message(1, '<offer@swiss.test>', '2026-09-01T09:00:00.000Z', 'Older', 'LX 1902\nZRH\nFCO\n20 November 2026\n09:00 - 10:30'),
      message(2, '<booked@swiss.test>', '2026-10-01T09:00:00.000Z', 'Your booking'),
      message(3, '<moved@swiss.test>', '2026-10-05T09:00:00.000Z', 'Your new departure time', 'Your new flight details\nLX 1902\nZurich - Rome\nZRH\nFCO\n20 November 2026\n11:40 - 13:10'),
    ])
    const [moved] = withChanges('a1', opened, [flight()])
    expect(moved.change).toEqual({ mail: { messageId: '<moved@swiss.test>', accountId: 'a1', subject: 'Your new departure time', from: 'SWISS', date: '2026-10-05T09:00:00.000Z' }, departs: '2026-11-20T11:40', arrives: '2026-11-20T13:10' })
    expect(moved.was).toMatchObject({ mail: { messageId: '<offer@swiss.test>' }, departs: '2026-11-20T09:00', arrives: '2026-11-20T10:30' })
    // Once the mail that moved it is gone, it says nothing of it.
    cache.remove('a1', 'INBOX', [3])
    expect(withChanges('a1', opened, [flight()])[0].change).toBeUndefined()
  })
})

describe('the mail that booked a flight and the last that changed it', () => {
  beforeEach(() => {
    resetData()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-flight-changes-')))
  })
  afterEach(() => cache.close())

  const message = (uid, messageId, date, body) => ({ uid, messageId, date, subject: messageId, body, seen: true, from: { name: 'SWISS', address: 'service@swiss.test' }, to: [] })
  const leg = (day, times) => `LX 1902\nZRH\nFCO\n${day} November 2026\n${times}`

  it('is the first mail of its booking and the last that moved it, from whichever of them it is asked', () => {
    cache.put('a1', 'INBOX', [
      message(1, '<booked@swiss.test>', '2026-10-01T09:00:00.000Z', leg(20, '10:40 - 12:10')),
      message(2, '<moved@swiss.test>', '2026-10-05T09:00:00.000Z', leg(18, '10:40 - 12:10')),
      message(3, '<reminder@swiss.test>', '2026-11-15T09:00:00.000Z', leg(18, '10:40 - 12:10')),
      message(4, '<other@swiss.test>', '2026-10-02T09:00:00.000Z', 'LX 1738\nZRH\nMXP\n20 November 2026\n10:40 - 12:10'),
    ])
    const moved = flight({ departs: '2026-11-18T10:40', arrives: '2026-11-18T12:10' })
    withChanges('a1', { messageId: '<reminder@swiss.test>', sent: '2026-11-15T09:00:00.000Z', address: 'service@swiss.test', text: leg(18, '10:40 - 12:10') }, [moved])
    const named = (mail) => mail && mail.messageId
    for (const asked of ['<booked@swiss.test>', '<moved@swiss.test>', '<reminder@swiss.test>']) {
      const history = historyOf('a1', asked, asked === '<booked@swiss.test>' ? flight() : moved)
      expect([named(history.booked), named(history.changed)]).toEqual(['<booked@swiss.test>', '<moved@swiss.test>'])
    }
  })

  it('names no change where none came, and nothing for a message whose flights it doesn’t hold', () => {
    cache.put('a1', 'INBOX', [message(1, '<booked@swiss.test>', '2026-10-01T09:00:00.000Z', leg(20, '10:40 - 12:10'))])
    withChanges('a1', { messageId: '<booked@swiss.test>', sent: '2026-10-01T09:00:00.000Z', address: 'service@swiss.test', text: leg(20, '10:40 - 12:10') }, [flight()])
    expect(historyOf('a1', '<booked@swiss.test>', flight())).toMatchObject({ booked: { messageId: '<booked@swiss.test>' }, changed: null })
    expect(historyOf('a1', '<unknown@swiss.test>', flight())).toBeNull()
  })
})

describe('flights Gmail’s events say a message means, in full from other mail of them', () => {
  beforeEach(() => {
    resetData()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-flight-changes-')))
  })
  afterEach(() => cache.close())

  // Gotogate's mail, booking both flights in full, the first landing in Doha at `inDoha`, the second at `lands`.
  const gotogate = (uid, date, leaves, lands, inDoha = '23:30') => ({
    uid, messageId: `<gotogate-${uid}@gotogate.test>`, date, subject: 'Your Flight Schedule Has Changed', seen: true,
    from: { name: 'Gotogate', address: 'no-reply@gotogate.test' }, to: [],
    body: `QR 124\nZRH\nDOH\n11 November 2026\n15:10 - ${inDoha}\n\nQR 306\nDOH\nHKG\n12 November 2026\n${leaves} - ${lands}`,
  })
  // What Booking.com's mail says: the flights' numbers and when the whole trip leaves and lands.
  const trip = (lands) => `Mi., 11. Nov. · 15:10 - Do., 12. Nov. · ${lands}\nQatar Airways · QR124, QR 306`
  const booking = (sent, text) => ({ messageId: `<booking-${sent}@booking.test>`, sent, text })
  const made = [
    { airline: 'QR', number: '124', from: { code: 'ZRH', name: 'Zürich' }, to: { name: 'Doha' }, departs: '2026-11-11T15:10', event: { id: 'e124' } },
    { airline: 'QR', number: '306', from: { code: 'DOH', name: 'Doha' }, to: { name: 'Hongkong' }, departs: '2026-11-12T01:55', event: { id: 'e306' } },
  ]
  const lands = (flights) => flights.map((f) => `${f.number} ${f.from.code}-${f.to.code} ${f.departs}–${f.arrives} ${f.event.id}`)

  beforeEach(() => {
    cache.put('a1', 'INBOX', [gotogate(1, '2026-10-15T07:39:12.000Z', '01:55', '14:50'), gotogate(2, '2026-11-03T05:57:09.000Z', '02:30', '15:15')])
  })

  it('takes the version that leaves and lands when the message says the trip does, the new where it gives the old and the new', () => {
    const confirmed = booking('2026-10-14T08:49:48.000Z', trip('14:50'))
    expect(lands(inFull('a1', confirmed, made))).toEqual(['124 ZRH-DOH 2026-11-11T15:10–2026-11-11T23:30 e124', '306 DOH-HKG 2026-11-12T01:55–2026-11-12T14:50 e306'])
    const changed = booking('2026-11-03T05:56:53.000Z', `Ihr ursprünglicher Flug\n${trip('14:50')}\nIhr neuer Flug\n${trip('15:15')}`)
    expect(lands(inFull('a1', changed, made))[1]).toBe('306 DOH-HKG 2026-11-12T02:30–2026-11-12T15:15 e306')
  })

  it('without the trip’s times, takes the version that held when the message came, or the first after where none did', () => {
    expect(lands(inFull('a1', booking('2026-10-20T09:00:00.000Z', 'QR124, QR 306'), made))[1]).toBe('306 DOH-HKG 2026-11-12T01:55–2026-11-12T14:50 e306')
    expect(lands(inFull('a1', booking('2026-11-04T09:00:00.000Z', 'QR124, QR 306'), made))[1]).toBe('306 DOH-HKG 2026-11-12T02:30–2026-11-12T15:15 e306')
    expect(lands(inFull('a1', booking('2026-10-01T09:00:00.000Z', 'QR124, QR 306'), made))[1]).toBe('306 DOH-HKG 2026-11-12T01:55–2026-11-12T14:50 e306')
  })

  it('takes the version Gotogate sends seconds after, as the same news, where the trip’s times are as before', () => {
    cache.put('a1', 'INBOX', [gotogate(3, '2026-11-04T00:52:46.000Z', '02:30', '15:15', '23:45')])
    const changed = booking('2026-11-04T00:52:29.000Z', `Ihr ursprünglicher Flug\n${trip('14:50')}\nIhr neuer Flug\n${trip('15:15')}`)
    expect(lands(inFull('a1', changed, made))[0]).toBe('124 ZRH-DOH 2026-11-11T15:10–2026-11-11T23:45 e124')
  })

  it('leaves a flight no other mail books as its event says', () => {
    cache.remove('a1', 'INBOX', [1, 2])
    expect(inFull('a1', booking('2026-10-14T08:49:48.000Z', trip('14:50')), made)).toEqual(made)
  })
})
