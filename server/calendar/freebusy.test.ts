import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as settings from '../settings.ts'
import * as answers from './answers.ts'
import * as calendars from './calendars.ts'
import { timesToPropose } from './freebusy.ts'

let busy = []
let booking = undefined
vi.mock('./calendars.ts', { spy: true })
vi.mock('../settings.ts', { spy: true })
vi.mock('./answers.ts', { spy: true })

const iso = (local) => new Date(local).toISOString()
const taken = (start, end, fields = {}) => ({ uid: 'other', start: iso(start), end: iso(end), busy: true, allDay: false, answer: null, ...fields })
const meeting = { uid: 'review', start: iso('2026-11-05T09:00:00'), end: iso('2026-11-05T10:00:00') }
const now = new Date('2026-11-01T12:00:00').getTime()

describe('timesToPropose', () => {
  beforeEach(() => {
    standIn(calendars, { busyBetween: (from, to, { uid }) => busy.filter((o) => o.busy && o.uid !== uid) })
    standIn(settings, { storedSetting: (key) => (key === 'booking' ? booking : undefined) })
    standIn(answers, { answers: () => ({}) })
    busy = []
    booking = undefined
  })

  it('offers one time a day on weekdays from 9 to 5', () => {
    busy = [
      taken('2026-11-02T09:00:00', '2026-11-02T10:30:00'),
      taken('2026-11-03T09:00:00', '2026-11-03T10:00:00', { answer: 'declined', busy: false }),
      taken('2026-11-05T09:00:00', '2026-11-05T10:00:00', { uid: 'review' }),
    ]
    expect(timesToPropose(meeting, now).map((t) => t.start)).toEqual([iso('2026-11-02T10:30:00'), iso('2026-11-03T09:00:00'), iso('2026-11-04T09:00:00')])
  })

  it('keeps to the hours Settings → Booking gives', () => {
    booking = { settings: { hours: { 0: [], 1: [], 2: [], 3: [], 4: [['13:00', '18:00']], 5: [['13:00', '18:00']], 6: [] } } }
    expect(timesToPropose(meeting, now).map((t) => [t.start, t.end])).toEqual([
      [iso('2026-11-05T13:00:00'), iso('2026-11-05T14:00:00')],
      [iso('2026-11-06T13:00:00'), iso('2026-11-06T14:00:00')],
      [iso('2026-11-12T13:00:00'), iso('2026-11-12T14:00:00')],
    ])
  })
})
