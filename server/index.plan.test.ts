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
const ics = ({ uid, summary, description, start, end, people = [] }) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${escapeText(summary)}`, ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []), ...people, 'END:VEVENT', 'END:VCALENDAR']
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

describe('an event with other people in the plan calendar', () => {
  const list = '- ☐ Bring slides'
  const anna = 'mailto:anna@example.com'
  const me = 'mailto:one@example.com'
  const kept = (people) => (stored['/plan/shared.ics'] = { uid: 'shared', summary: 'Kickoff', description: list, start: at(11), end: at(12), people })
  const shared = async () => (await shown()).find((o) => o.uid === 'shared')

  it('is no to-do and takes no tick when someone else organizes it', async () => {
    kept([`ORGANIZER:${anna}`, `ATTENDEE;PARTSTAT=ACCEPTED:${me}`])
    await calendars.refreshNow()
    expect((await shared()).todo).toBeUndefined()
    expect((await api('plan/done', { id: (await shared()).id, done: true })).status).toBe(404)
  })

  it('takes no quick line into its notes, whoever organizes it', async () => {
    for (const people of [[`ORGANIZER:${anna}`, `ATTENDEE;PARTSTAT=ACCEPTED:${me}`], [`ORGANIZER:${me}`, `ATTENDEE;PARTSTAT=ACCEPTED:${anna}`]]) {
      kept(people)
      await calendars.refreshNow()
      await plan({ title: 'Call grandma' })
      expect(await notesOf((await shared()).id)).toBe(list)
    }
  })

  it('keeps its list when its organizer ticks it, and gets the mark in its title', async () => {
    kept([`ORGANIZER:${me}`, `ATTENDEE;PARTSTAT=ACCEPTED:${anna}`])
    await calendars.refreshNow()
    await api('plan/done', { id: (await shared()).id, done: true })
    expect(await shared()).toMatchObject({ summary: '✓ Kickoff', todo: 'done' })
    expect(await notesOf((await shared()).id)).toBe(list)
    expect((await api('plan/done', { id: (await shared()).id, line: 0, done: true })).status).toBe(404)
  })
})

describe('a habit', () => {
  const today = dayKey(new Date())
  const todays = async () => {
    await writing.settled()
    const midnight = new Date(new Date().setHours(0, 0, 0, 0))
    const { body } = await api(`occurrences?from=${encodeURIComponent(midnight.toISOString())}&to=${encodeURIComponent(new Date(+midnight + DAY).toISOString())}`)
    return body.find((o) => o.todo)
  }
  const habits = async () => (await api('plan/habits')).body.map(({ title, streak }) => ({ title, streak }))
  const vitamin = { title: 'Vitamin D', day: today, minutes: 2, repeat: 'FREQ=DAILY;INTERVAL=3' }

  beforeEach(async () => {
    for (const { id } of (await api('plan/habits')).body) await api(`plan/habits/${id}`, undefined, 'DELETE')
  })

  it('joins today’s batch when it starts today, marked as one', async () => {
    expect((await api('plan/habits', vitamin)).status).toBe(200)
    expect(await notesOf((await todays()).id)).toBe('- ☐ ↻ Vitamin D · 2m')
    expect(await habits()).toEqual([{ title: 'Vitamin D', streak: 0 }])
  })

  it('counts a tick of its line, and takes it back', async () => {
    await api('plan/habits', vitamin)
    await api('plan/done', { id: (await todays()).id, line: 0, done: true })
    expect(await habits()).toEqual([{ title: 'Vitamin D', streak: 1 }])
    await api('plan/done', { id: (await todays()).id, line: 0, done: false })
    expect(await habits()).toEqual([{ title: 'Vitamin D', streak: 0 }])
  })

  it('waits for its first day', async () => {
    await api('plan/habits', { ...vitamin, day })
    expect(await todays()).toBeUndefined()
  })

  it('is gone once deleted', async () => {
    await api('plan/habits', vitamin)
    const [{ id }] = (await api('plan/habits')).body
    expect((await api(`plan/habits/${id}`, undefined, 'DELETE')).status).toBe(200)
    expect(await habits()).toEqual([])
  })

  it('is refused with a rule that is no way to repeat', async () => {
    expect((await api('plan/habits', { ...vitamin, repeat: 'sometimes' })).status).toBeGreaterThanOrEqual(400)
  })
})

describe('a to-do with a length', () => {
  it('takes the first time that long that is free from the first batch time on', async () => {
    await plan({ title: 'Study', minutes: 120 })
    expect(await planned()).toEqual([{ summary: 'Study', start: at(10), end: at(12), todo: 'open' }])
  })
})
