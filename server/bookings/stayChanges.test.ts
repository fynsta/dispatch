import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resetData } from '../../test/platform.ts'
import * as cache from '../mail/cache.ts'
import { stayChangesFor, withStayChanges } from './stayChanges.ts'

const stay = (over = {}) => ({ name: '霧ヶ峰荘', checkIn: '2026-12-11T16:00', checkOut: '2026-12-13T10:00', reference: '6049271835', ...over })
// A mail of stays as staysBesides gives it, from Booking.com unless it says otherwise.
const said = (id, sent, { booked = [], cancelled = [], address = 'noreply@booking.test' } = {}) => ({
  mail: { messageId: id, accountId: 'a1', subject: id, from: address, date: sent },
  address,
  sent,
  booked,
  cancelled,
})
const booking = said('booking', '2026-10-27', { booked: [stay()] })
const of = (mail, others) => stayChangesFor(mail.booked, mail, others)[0]

describe('what became of a stay, as the mail after it says', () => {
  it('says it is cancelled, naming the mail that cancelled it', () => {
    const cancel = said('cancelled', '2026-10-28', { cancelled: [stay({ checkIn: '2026-12-11', checkOut: '2026-12-13' })] })
    expect(of(booking, [cancel]).change).toEqual({ mail: cancel.mail, cancelled: true })
    // Booked again after, it holds.
    expect(of(booking, [cancel, said('rebooked', '2026-10-29', { booked: [stay()] })]).change).toBeUndefined()
    // Nor does mail before it cancel it.
    expect(of(booking, [{ ...cancel, sent: '2026-10-26' }]).change).toBeUndefined()
  })

  it('leaves it be where the mail cancels another booking', () => {
    expect(of(booking, [said('other', '2026-10-28', { cancelled: [stay({ reference: '4920175536' })] })]).change).toBeUndefined()
  })

  it('without the booking’s number, takes mail from the same sender’s domain cancelling the hotel on its day in', () => {
    const unnumbered = said('booking', '2026-10-27', { booked: [stay({ reference: undefined })] })
    const cancel = (over, address) => said('cancelled', '2026-10-28', { cancelled: [stay({ reference: undefined, ...over })], address })
    expect(of(unnumbered, [cancel({}, 'customer.service@mail.booking.test')]).change?.cancelled).toBe(true)
    expect(of(unnumbered, [cancel({}, 'noreply@airbnb.test')]).change).toBeUndefined()
    expect(of(unnumbered, [cancel({ checkIn: '2026-12-18' })]).change).toBeUndefined()
    expect(of(unnumbered, [cancel({ name: 'Hotel Linde' })]).change).toBeUndefined()
  })
})

describe('what became of a message’s stays, from the copy of mail', () => {
  beforeEach(() => {
    resetData()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-stay-changes-')))
  })
  afterEach(() => cache.close())

  const cancellation = readFileSync(new URL('../../test/hotels/booking-cancelled-2026.html', import.meta.url), 'utf8')
  const message = (uid, messageId, date, subject, body = null) => ({ uid, messageId, date, subject, body, seen: true, from: { name: 'Booking.com', address: 'noreply@booking.test' }, to: [] })
  const opened = { messageId: '<booked@booking.test>', sent: '2026-10-27T09:00:00.000Z', address: 'noreply@booking.test', subject: 'Thanks! Your booking is confirmed at 霧ヶ峰荘', text: '' }

  it('finds the mail that cancels it by the booking’s number, never opened, and says so no more once it is gone', () => {
    cache.put('a1', 'INBOX', [
      message(1, '<booked@booking.test>', '2026-10-27T09:00:00.000Z', opened.subject),
      message(2, '<cancelled@booking.test>', '2026-10-28T08:14:22.000Z', 'Booking cancelled for 霧ヶ峰荘', cancellation),
    ])
    const [cancelled] = withStayChanges('a1', opened, [stay()])
    expect(cancelled.change).toEqual({ mail: { messageId: '<cancelled@booking.test>', accountId: 'a1', subject: 'Booking cancelled for 霧ヶ峰荘', from: 'Booking.com', date: '2026-10-28T08:14:22.000Z' }, cancelled: true })
    cache.remove('a1', 'INBOX', [2])
    expect(withStayChanges('a1', opened, [stay()])[0].change).toBeUndefined()
  })

  it('says nothing of the stays a cancellation itself shows', () => {
    const cancel = { ...opened, messageId: '<cancelled@booking.test>', sent: '2026-10-28T08:14:22.000Z' }
    expect(withStayChanges('a1', cancel, [{ ...stay(), cancelled: true }])).toEqual([{ ...stay(), cancelled: true }])
  })
})
