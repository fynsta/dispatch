import { api, account } from '../test/backend.ts'
import { beforeEach, describe, expect, it } from 'vitest'
import * as calendars from './calendar/calendars.ts'
import * as sources from './calendar/sources.ts'
import * as writing from './calendar/writing.ts'
import { updateSettings } from './settings.ts'
import { escapeText, foldLine } from './text/contentlines.ts'
import { dayKey } from './text/dates.ts'

const DAY = 86_400_000
const tomorrow = new Date(Date.now() + DAY)
const day = dayKey(tomorrow)
const at = (hour, minute = 0) => new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), hour, minute).toISOString()
const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const ics = ({ uid, summary, description, start, end }) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${escapeText(summary)}`, ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []), 'END:VEVENT', 'END:VCALENDAR']
    .map(foldLine)
    .join('\r\n') + '\r\n'

let stored
const resource = (href) => ({ href, etag: `"${JSON.stringify(stored[href]).length}"`, ics: ics(stored[href]) })

sources.addSource('planned', (a) => a?.email === 'one@example.com', {
  calendars: async () => [
    { remote: '/plan/', name: 'Plan', writable: true },
    { remote: '/work/', name: 'Work', writable: true },
  ],
  changes: async (owner, calendar) => ({ cursor: null, all: Object.keys(stored).filter((href) => href.startsWith(calendar.remote)).map(resource) }),
  create: async (owner, calendar, draft, { uid }) => {
    const href = `${calendar.remote}${uid}.ics`
    stored[href] = { uid, summary: draft.summary, description: draft.description, start: draft.start, end: draft.end }
    return { uid, href, resource: resource(href) }
  },
  update: async (owner, calendar, target, patch) => {
    Object.assign(stored[target.href], patch)
    return { etag: resource(target.href).etag }
  },
  remove: async () => ({}),
  respond: async () => ({}),
})

const calendarNamed = (name) => sources.writableCalendars().find((c) => c.name === name).id
const shown = async () => (await writing.settled(), (await api(`occurrences?from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(24))}`)).body)
const planned = async () => (await shown()).filter((o) => o.calendar === calendarNamed('Plan')).map(({ summary, start, end, todo }) => ({ summary, start, end, todo }))
const notesOf = async (id) => (await api(`event?id=${encodeURIComponent(id)}`)).body.description
const plan = (body) => api('plan', { day, ...body })

beforeEach(async () => {
  account('one@example.com')
  stored = { '/work/review.ics': { uid: 'review', summary: 'Review', start: at(9), end: at(10) } }
  await calendars.refreshNow()
  updateSettings({ planCalendar: calendarNamed('Plan'), planBatches: undefined })
})

describe('a quick line', () => {
  it('makes the day’s batch at the first free time from the first batch time on', async () => {
    expect((await plan({ title: 'Call grandma' })).status).toBe(200)
    expect(await planned()).toEqual([{ summary: 'Quick tasks · 1', start: at(10), end: at(10, 5), todo: 'open' }])
    const batch = (await shown()).find((o) => o.todo)
    expect(await notesOf(batch.id)).toBe('- ☐ Call grandma')
  })

  it('joins the batch there is and makes it as long as its lines', async () => {
    await plan({ title: 'Call grandma' })
    await plan({ title: 'Pay rent' })
    await plan({ title: 'Vitamin D', minutes: 3 })
    expect(await planned()).toEqual([{ summary: 'Quick tasks · 3', start: at(10), end: at(10, 15), todo: 'open' }])
  })

  it('goes to the batch times Settings gives', async () => {
    updateSettings({ planBatches: ['07:30', '18:00'] })
    await plan({ title: 'Call grandma' })
    expect(await planned()).toMatchObject([{ start: at(7, 30) }])
  })

  it('is refused until a plan calendar is picked', async () => {
    updateSettings({ planCalendar: undefined })
    expect((await plan({ title: 'Call grandma' })).status).toBe(409)
  })
})

describe('ticking', () => {
  const batch = async () => (await shown()).find((o) => o.calendar === calendarNamed('Plan'))

  it('a line shortens the batch, and the last one ticks the batch', async () => {
    await plan({ title: 'Call grandma' })
    await plan({ title: 'Pay rent' })
    await api('plan/done', { id: (await batch()).id, line: 0, done: true })
    expect(await planned()).toEqual([{ summary: 'Quick tasks · 1', start: at(10), end: at(10, 5), todo: 'open' }])
    expect(await notesOf((await batch()).id)).toBe('- ☑ Call grandma\n- ☐ Pay rent')
    await api('plan/done', { id: (await batch()).id, line: 1, done: true })
    expect(await planned()).toMatchObject([{ summary: '✓ Quick tasks', todo: 'done' }])
  })

  it('a batch ticks every line of it', async () => {
    await plan({ title: 'Call grandma' })
    await plan({ title: 'Pay rent' })
    await api('plan/done', { id: (await batch()).id, done: true })
    expect(await notesOf((await batch()).id)).toBe('- ☑ Call grandma\n- ☑ Pay rent')
    expect(await planned()).toMatchObject([{ summary: '✓ Quick tasks', todo: 'done' }])
  })

  it('a to-do puts the mark in its title, and takes it out again', async () => {
    await plan({ title: 'Study', minutes: 120 })
    await api('plan/done', { id: (await batch()).id, done: true })
    expect(await planned()).toMatchObject([{ summary: '✓ Study', todo: 'done' }])
    await api('plan/done', { id: (await batch()).id, done: false })
    expect(await planned()).toMatchObject([{ summary: 'Study', todo: 'open' }])
  })

  it('is refused for an event outside the plan calendar', async () => {
    const review = (await shown()).find((o) => o.summary === 'Review')
    expect(review.todo).toBeUndefined()
    expect((await api('plan/done', { id: review.id, done: true })).status).toBe(404)
  })
})

describe('a to-do with a length', () => {
  it('takes the first time that long that is free from the first batch time on', async () => {
    await plan({ title: 'Study', minutes: 120 })
    expect(await planned()).toEqual([{ summary: 'Study', start: at(10), end: at(12), todo: 'open' }])
  })
})
