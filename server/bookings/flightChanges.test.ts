import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as cache from '../mail/cache.ts'
import * as cacheBookings from '../mail/cacheBookings.ts'
import { changesFor, historyOf, inFull, withChanges } from './flightChanges.ts'

vi.mock('../mail/cacheBookings.ts', { spy: true })

const flight = (over = {}) => ({ airline: 'LX', number: '1902', from: { code: 'ZRH' }, to: { code: 'FCO' }, departs: '2026-11-20T10:40', arrives: '2026-11-20T12:10', ...over })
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
const otherFlights = Array.from({ length: 2000 }, (_, i) =>
  said(`<other${i}@airline${i}.test>`, '2026-09-01', { booked: [flight({ airline: 'AZ', number: String(i) })], codes: [`CODE${i}`], address: `news@airline${i}.test` }),
)

describe('what became of a flight, as the mail after it says', () => {
  it('takes new times and names the mail that moved the flight', () => {
    const moved = said('moved', '2026-10-05', { booked: [flight({ departs: '2026-11-20T11:40', arrives: '2026-11-20T13:10' })] })
    const reminder = said('reminder', '2026-11-18', { booked: [flight({ departs: '2026-11-20', arrives: undefined })] })
    expect(of(booking, [moved, reminder]).change).toEqual({ mail: moved.mail, departs: '2026-11-20T11:40', arrives: '2026-11-20T13:10' })
  })

  it('follows a flight given a new number', () => {
    const renumbered = said('new number', '2026-10-05', { booked: [flight({ number: '7187', departs: '2026-11-20T12:45', arrives: '2026-11-20T14:15' })] })
    const later = said('later', '2026-10-09', { booked: [flight({ number: '7187', departs: '2026-11-20T12:45', arrives: '2026-11-20T14:20' })] })
    expect(of(booking, [renumbered, later]).change).toEqual({ mail: later.mail, number: '7187', departs: '2026-11-20T12:45', arrives: '2026-11-20T14:20' })
  })

  it('says it is cancelled only on its day', () => {
    const cancel = (departs) => said('cancelled', '2026-10-05', { cancelled: [{ airline: 'LX', number: '1902', departs }] })
    expect(of(booking, [cancel('2026-11-20')]).change).toEqual({ mail: cancel().mail, cancelled: true })
    expect(of(booking, [cancel(null)]).change?.cancelled).toBe(true)
    expect(of(booking, [cancel('2026-11-27')]).change).toBeUndefined()
    expect(of(booking, [cancel(null), said('rebooked', '2026-10-06', { booked: [flight()] })]).change).toBeUndefined()
  })

  it('follows a flight moved by days', () => {
    const earlier = said('earlier', '2026-10-05', { booked: [flight({ departs: '2026-11-18T10:40', arrives: '2026-11-18T12:10' })] })
    expect(of(booking, [earlier]).change).toEqual({ mail: earlier.mail, departs: '2026-11-18T10:40', arrives: '2026-11-18T12:10' })
    const elsewhere = said('elsewhere', '2026-10-05', { booked: [flight({ departs: '2026-11-18T10:40', to: { code: 'MXP' } })] })
    expect(of(booking, [elsewhere]).change).toBeUndefined()
    expect(of(booking, [said('weeks', '2026-10-05', { booked: [flight({ departs: '2026-11-16T10:40' })] })]).change).toBeUndefined()
  })

  it('leaves it be where later mail says the same', () => {
    expect(of(booking, [said('same', '2026-10-05', { booked: [flight()] })]).change).toBeUndefined()
    expect(of(booking, [said('next week', '2026-10-05', { booked: [flight({ departs: '2026-11-27T11:40' })] })]).change).toBeUndefined()
    expect(of(booking, [said('another', '2026-10-05', { booked: [flight({ number: '1738', to: { code: 'MXP' } })] })]).change).toBeUndefined()
  })
})

describe('what a flight’s mail leaves out, as other mail of its booking says', () => {
  const pass = said('pass', '2026-11-19', { booked: [flight({ arrives: undefined, seat: '12A', reference: 'K7QWRT' })] })

  it('takes the seat and code from the mail before, else after', () => {
    const delayed = said('delayed', '2026-11-20', { booked: [flight({ departs: '2026-11-20T11:25', arrives: '2026-11-20T12:55' })] })
    expect(of(delayed, [booking, pass])).toMatchObject({ seat: '12A', reference: 'K7QWRT' })
    expect(of(booking, [pass]).seat).toBe('12A')
  })

  it('takes the arrival only from mail with the same departure', () => {
    expect(of(pass, [booking]).arrives).toBe('2026-11-20T12:10')
    const delayed = said('delayed', '2026-11-20', { booked: [flight({ departs: '2026-11-20T11:25', arrives: undefined })] })
    expect(of(delayed, [booking]).arrives).toBeUndefined()
  })

  it('says a seat changed as it says times did', () => {
    const moved = said('moved', '2026-11-19T12:00', { booked: [flight({ seat: '30C' })] })
    expect(of(pass, [moved]).change).toEqual({ mail: moved.mail, seat: '30C' })
    expect(of(moved, [pass]).was).toEqual({ mail: pass.mail, seat: '12A' })
  })
})

describe('what a flight was, as the mail before it said', () => {
  it('says what the last mail of its booking said before', () => {
    const change = said('change', '2026-10-05', { booked: [flight({ number: '7187', departs: '2026-11-20T12:45', arrives: '2026-11-20T14:15' })] })
    expect(of(change, [booking])).toMatchObject({ was: { mail: booking.mail, number: '1902', departs: '2026-11-20T10:40', arrives: '2026-11-20T12:10' } })
    expect(of(change, [booking, said('notice', '2026-10-04', { booked: change.booked })]).was).toBeUndefined()
    expect(of(booking, [change]).was).toBeUndefined()
  })

  it('passes over the same news from the booking’s other sender', () => {
    const moved = { booked: [flight({ arrives: '2026-11-20T12:25' })], codes: ['RKTVNX'] }
    const fromBooking = said('booking.com', '2026-11-04T00:52:29.000Z', { ...moved, address: 'noreply@booking.com' })
    const fromGotogate = said('gotogate', '2026-11-04T00:52:46.000Z', { ...moved, address: 'no-reply@gotogate.test' })
    const before = said('before', '2026-11-03T05:57:09.000Z', { booked: [flight()], codes: ['RKTVNX'], address: 'no-reply@gotogate.test' })
    expect(of(fromGotogate, [before, fromBooking]).was).toMatchObject({ mail: before.mail, arrives: '2026-11-20T12:10' })
  })
})

describe('mail of the same booking', () => {
  const moved = (over) => said('moved', '2026-10-05', { booked: [flight({ arrives: '2026-11-20T12:40' })], address: 'no-reply@gotogate.test', ...over })

  it('is mail with the same booking code, not another’s', () => {
    const coded = { ...booking, codes: ['RKTVNX'] }
    expect(of(coded, [moved({ codes: ['RKTVNX'] })]).change?.arrives).toBe('2026-11-20T12:40')
    expect(of({ ...coded, address: 'other@gotogate.test' }, [moved({ codes: ['TDWMKA'] })]).change).toBeUndefined()
  })

  it('without a booking code, is mail from the same sender’s domain', () => {
    expect(of(booking, [moved({ address: 'alerts@info.swiss.test' })]).change?.arrives).toBe('2026-11-20T12:40')
    expect(of(booking, [moved()]).change).toBeUndefined()
  })

  it('is mail with the code the booking’s sender gives for the flight', () => {
    const vouches = said('notice', '2026-10-05', { named: ['LX1902'], codes: ['RKTVNX'] })
    expect(of(booking, [vouches, moved({ codes: ['RKTVNX'] })]).change?.arrives).toBe('2026-11-20T12:40')
    expect(of(booking, [{ ...vouches, named: ['LX1738'] }, moved({ codes: ['RKTVNX'] })]).change).toBeUndefined()
  })

  it('is found quickly among much mail of other flights', () => {
    const started = performance.now()
    expect(of(booking, [...otherFlights, moved({ address: 'alerts@info.swiss.test' })]).change?.arrives).toBe('2026-11-20T12:40')
    expect(performance.now() - started).toBeLessThan(500)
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

  it('reads mail of the flight from the copy, before and after', () => {
    cache.put('a1', 'INBOX', [
      message(1, '<offer@swiss.test>', '2026-09-01T09:00:00.000Z', 'Older', 'LX 1902\nZRH\nFCO\n20 November 2026\n09:00 - 10:30'),
      message(2, '<booked@swiss.test>', '2026-10-01T09:00:00.000Z', 'Your booking'),
      message(3, '<moved@swiss.test>', '2026-10-05T09:00:00.000Z', 'Your new departure time', 'Your new flight details\nLX 1902\nZurich - Rome\nZRH\nFCO\n20 November 2026\n11:40 - 13:10'),
    ])
    const [moved] = withChanges('a1', opened, [flight()])
    expect(moved.change).toEqual({ mail: { messageId: '<moved@swiss.test>', accountId: 'a1', subject: 'Your new departure time', from: 'SWISS', date: '2026-10-05T09:00:00.000Z' }, departs: '2026-11-20T11:40', arrives: '2026-11-20T13:10' })
    expect(moved.was).toMatchObject({ mail: { messageId: '<offer@swiss.test>' }, departs: '2026-11-20T09:00', arrives: '2026-11-20T10:30' })
    cache.remove('a1', 'INBOX', [3])
    expect(withChanges('a1', opened, [flight()])[0].change).toBeUndefined()
  })
})

describe('the mail that booked a flight and the last that changed it', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    resetData()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-flight-changes-')))
  })
  afterEach(() => cache.close())

  const message = (uid, messageId, date, body) => ({ uid, messageId, date, subject: messageId, body, seen: true, from: { name: 'SWISS', address: 'service@swiss.test' }, to: [] })
  const leg = (day, times) => `LX 1902\nZRH\nFCO\n${day} November 2026\n${times}`

  it('is the first mail of its booking and the last that moved it', () => {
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

  it('is found quickly among much mail of other flights', () => {
    const asked = said('<asked@swiss.test>', '2026-10-01', { booked: [flight()], named: ['LX1902'] })
    standIn(cacheBookings, { keptFlights: () => [...otherFlights, asked] })
    const started = performance.now()
    expect(historyOf('a1', '<asked@swiss.test>', flight())).toMatchObject({ booked: { messageId: '<asked@swiss.test>' }, changed: null })
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('leaves out mail sent over a year before the flight', () => {
    cache.put('a1', 'INBOX', [
      message(1, '<long-ago@swiss.test>', '2025-01-01T09:00:00.000Z', leg(20, '10:40 - 12:10')),
      message(2, '<booked@swiss.test>', '2026-10-01T09:00:00.000Z', leg(20, '10:40 - 12:10')),
    ])
    for (const [messageId, sent] of [['<long-ago@swiss.test>', '2025-01-01T09:00:00.000Z'], ['<booked@swiss.test>', '2026-10-01T09:00:00.000Z']])
      withChanges('a1', { messageId, sent, address: 'service@swiss.test', text: leg(20, '10:40 - 12:10') }, [flight()])
    expect(historyOf('a1', '<booked@swiss.test>', flight())).toMatchObject({ booked: { messageId: '<booked@swiss.test>' } })
  })

  it('names no change where none came', () => {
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

  const gotogate = (uid, date, leaves, lands, inDoha = '23:30') => ({
    uid, messageId: `<gotogate-${uid}@gotogate.test>`, date, subject: 'Your Flight Schedule Has Changed', seen: true,
    from: { name: 'Gotogate', address: 'no-reply@gotogate.test' }, to: [],
    body: `QR 124\nZRH\nDOH\n11 November 2026\n15:10 - ${inDoha}\n\nQR 306\nDOH\nHKG\n12 November 2026\n${leaves} - ${lands}`,
  })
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

  it('takes the version that matches the trip’s times', () => {
    const confirmed = booking('2026-10-14T08:49:48.000Z', trip('14:50'))
    expect(lands(inFull('a1', confirmed, made))).toEqual(['124 ZRH-DOH 2026-11-11T15:10–2026-11-11T23:30 e124', '306 DOH-HKG 2026-11-12T01:55–2026-11-12T14:50 e306'])
    const changed = booking('2026-11-03T05:56:53.000Z', `Ihr ursprünglicher Flug\n${trip('14:50')}\nIhr neuer Flug\n${trip('15:15')}`)
    expect(lands(inFull('a1', changed, made))[1]).toBe('306 DOH-HKG 2026-11-12T02:30–2026-11-12T15:15 e306')
  })

  it('without the trip’s times, takes the version that held when the message came', () => {
    expect(lands(inFull('a1', booking('2026-10-20T09:00:00.000Z', 'QR124, QR 306'), made))[1]).toBe('306 DOH-HKG 2026-11-12T01:55–2026-11-12T14:50 e306')
    expect(lands(inFull('a1', booking('2026-11-04T09:00:00.000Z', 'QR124, QR 306'), made))[1]).toBe('306 DOH-HKG 2026-11-12T02:30–2026-11-12T15:15 e306')
    expect(lands(inFull('a1', booking('2026-10-01T09:00:00.000Z', 'QR124, QR 306'), made))[1]).toBe('306 DOH-HKG 2026-11-12T01:55–2026-11-12T14:50 e306')
  })

  it('takes the version Gotogate sends seconds after as the same news', () => {
    cache.put('a1', 'INBOX', [gotogate(3, '2026-11-04T00:52:46.000Z', '02:30', '15:15', '23:45')])
    const changed = booking('2026-11-04T00:52:29.000Z', `Ihr ursprünglicher Flug\n${trip('14:50')}\nIhr neuer Flug\n${trip('15:15')}`)
    expect(lands(inFull('a1', changed, made))[0]).toBe('124 ZRH-DOH 2026-11-11T15:10–2026-11-11T23:45 e124')
  })

  it('leaves a flight no other mail books as its event says', () => {
    cache.remove('a1', 'INBOX', [1, 2])
    expect(inFull('a1', booking('2026-10-14T08:49:48.000Z', trip('14:50')), made)).toEqual(made)
  })
})
