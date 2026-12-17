import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as cache from './cache.ts'
import * as meetingmail from './meetingmail.ts'
import { invitesBesides } from './cacheBookings.ts'
import { CalendarMail } from './invitations.ts'

vi.mock('./meetingmail.ts', { spy: true })

const outlook = { id: 'm1', kind: 'microsoft', email: 'mila@northwind.test' }
const townhall = {
  type: 'meetingRequest',
  uid: 'townhall-uid',
  eventId: 'townhall-event',
  start: '2026-10-10T11:00:00.000Z',
  end: '2026-10-10T12:00:00.000Z',
  allDay: false,
  location: 'Teams',
  repeat: 'FREQ=WEEKLY;INTERVAL=4;BYDAY=SA;UNTIL=20261010',
  zone: 'W. Europe Standard Time',
  sent: '2026-12-03T18:12:46Z',
}
let meetings
const mail = (messageId) => ({ attachments: [], messageId, date: new Date('2026-12-03T18:12:46Z') })

beforeEach(() => {
  resetData()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-invitations-')))
  meetings = { '<townhall@outlook.com>': townhall }
  standIn(meetingmail, { meetingOf: async (account, id) => meetings[id] ?? null })
  cache.put('m1', 'INBOX', [{ uid: 1, messageId: '<townhall@outlook.com>', date: '2026-12-03T18:12:46.000Z', subject: 'Townhall Meeting', body: null, seen: true, from: { name: 'Info', address: 'info@northwind.test' }, to: [] }])
})
afterEach(() => cache.close())

describe('keeping what an Outlook invitation says', () => {
  it('keeps what Exchange says the mail said of its meeting', async () => {
    expect(await new CalendarMail(outlook, mail('<townhall@outlook.com>')).keep()).toBe(true)
    expect(invitesBesides('m1', null, 'townhall-uid ')).toMatchObject([{ repeat: townhall.repeat, lastEnds: '2026-10-10T12:00:00.000Z', sent: '2026-12-03T18:12:46.000Z' }])
  })

  it('tries again later while Exchange does not answer', async () => {
    expect(await new CalendarMail(outlook, mail('<refused@outlook.com>')).keep()).toBe(false)
    meetings['<none@outlook.com>'] = { type: 'none' }
    expect(await new CalendarMail(outlook, mail('<none@outlook.com>')).keep()).toBe(true)
  })
})
