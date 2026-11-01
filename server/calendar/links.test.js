import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as calendars from './calendars.js'
import { keepLinks, linkOf } from './links.js'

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

  it('keeps nothing of a message without a Message-ID', () => {
    keepLinks('a1', undefined, 'flights', [{ event: eventOf('qr96@google.com') }])
    expect(linkOf('qr96@google.com')).toBeNull()
  })
})
