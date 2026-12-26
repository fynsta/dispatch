import { api, account } from '../test/backend.ts'
import { beforeEach, describe, expect, it } from 'vitest'
import * as calendars from './calendar/calendars.ts'
import * as sources from './calendar/sources.ts'
import * as writing from './calendar/writing.ts'
import { changeEvent, newEvent } from './calendar/events.ts'
import { updateSettings } from './settings.ts'
import { escapeText, foldLine } from './text/contentlines.ts'
import { dayKey } from './text/dates.ts'

const DAY = 86_400_000
const tomorrow = new Date(Date.now() + DAY)
const day = dayKey(tomorrow)
const at = (hour, minute = 0, days = 0) => new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate() + days, hour, minute).toISOString()
const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const ics = ({ uid, summary, description, start, end, people = [] }) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${escapeText(summary)}`, ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []), ...people, 'END:VEVENT', 'END:VCALENDAR']
    .map(foldLine)
    .join('\r\n') + '\r\n'

let stored
const resource = (href) => ({ href, etag: `"${stored[href].length}"`, ics: stored[href] })

sources.addSource('planned', (a) => a?.email === 'one@example.com', {
  calendars: async () => [
    { remote: '/plan/', name: 'Plan', writable: true },
    { remote: '/work/', name: 'Work', writable: true },
  ],
  changes: async (owner, calendar) => ({ cursor: null, all: Object.keys(stored).filter((href) => href.startsWith(calendar.remote)).map(resource) }),
  create: async (owner, calendar, draft, { uid }) => {
    const href = `${calendar.remote}${uid}.ics`
    stored[href] = newEvent(draft, { uid }).ics
    return { uid, href, resource: resource(href) }
  },
  update: async (owner, calendar, target, patch, { which }) => {
    stored[target.href] = changeEvent(stored[target.href], target, patch, { which }).ics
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
  stored = { '/work/review.ics': ics({ uid: 'review', summary: 'Review', start: at(9), end: at(10) }) }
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
  const kept = (people) => (stored['/plan/shared.ics'] = ics({ uid: 'shared', summary: 'Kickoff', description: list, start: at(11), end: at(12), people }))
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

describe('a to-do that repeats', () => {
  const stretch = { title: 'Stretch', repeat: 'FREQ=DAILY' }
  const stretches = async (from, to) => {
    await writing.settled()
    const { body } = await api(`occurrences?from=${encodeURIComponent(at(0, 0, from))}&to=${encodeURIComponent(at(0, 0, to))}`)
    return body.filter((o) => o.uid === body.find((each) => each.todo)?.uid)
  }
  const shownOn = async (from, to) => (await stretches(from, to)).map(({ summary, start, end, todo }) => ({ summary, start, end, todo }))
  const tick = async (days, done = true) => api('plan/done', { id: (await stretches(days, days + 1))[0].id, done })
  const streak = async () => (await api(`plan/streak?id=${encodeURIComponent((await stretches(-1, 0))[0].id)}`)).body.streak

  it('is an event of its own on every day its rule gives, at the first free time of its first day', async () => {
    expect((await plan(stretch)).status).toBe(200)
    expect(await shownOn(0, 3)).toEqual([0, 1, 2].map((days) => ({ summary: 'Stretch', start: at(10, 0, days), end: at(10, 5, days), todo: 'open' })))
  })

  it('is as long as it says, from the part of the day it names, though that has passed', async () => {
    await plan({ ...stretch, day: dayKey(new Date()), minutes: 2, at: '00:00' })
    expect(await shownOn(-1, 1)).toMatchObject([
      { start: at(0, 0, -1), end: at(0, 2, -1) },
      { start: at(0), end: at(0, 2) },
    ])
  })

  it('is ticked one day at a time', async () => {
    await plan(stretch)
    await tick(1)
    expect(await shownOn(0, 3)).toMatchObject([
      { summary: 'Stretch', todo: 'open' },
      { summary: '✓ Stretch', todo: 'done' },
      { summary: 'Stretch', todo: 'open' },
    ])
  })

  it('keeps each day’s tick when all of it gets another title', async () => {
    await plan(stretch)
    await tick(1)
    const [first, ticked] = await stretches(0, 2)
    expect((await api('event', { id: first.id, summary: 'Stretch well', which: 'all' }, 'PATCH')).status).toBe(200)
    expect(await shownOn(0, 3)).toMatchObject([
      { summary: 'Stretch well', todo: 'open' },
      { summary: '✓ Stretch well', todo: 'done' },
      { summary: 'Stretch well', todo: 'open' },
    ])
    await api('event', { id: (await stretches(1, 2))[0].id, summary: '✓ Stretch', which: 'all' }, 'PATCH')
    expect(ticked.todo).toBe('done')
    expect(await shownOn(0, 3)).toMatchObject([
      { summary: 'Stretch', todo: 'open' },
      { summary: '✓ Stretch', todo: 'done' },
      { summary: 'Stretch', todo: 'open' },
    ])
  })

  it('counts the days ticked in a row, which a day not over yet does not end', async () => {
    await plan({ ...stretch, day: dayKey(new Date(Date.parse(at(0, 0, -4)))) })
    expect(await streak()).toBe(0)
    await tick(-3)
    await tick(-2)
    expect(await streak()).toBe(2)
    await tick(-1)
    expect(await streak()).toBe(3)
    await tick(-2, false)
    expect(await streak()).toBe(1)
  })

  it('is refused with a rule that is no way to repeat', async () => {
    expect((await plan({ ...stretch, repeat: 'sometimes' })).status).toBe(400)
    expect((await plan({ ...stretch, repeat: '' })).status).toBe(400)
    expect(await shownOn(0, 3)).toEqual([])
  })

  it('has no streak outside the plan calendar', async () => {
    const review = (await shown()).find((o) => o.summary === 'Review')
    expect((await api(`plan/streak?id=${encodeURIComponent(review.id)}`)).status).toBe(404)
  })
})

describe('a part of the day', () => {
  it('sends a quick line to the batch after it', async () => {
    await plan({ title: 'Call the bank', at: '13:00' })
    expect(await planned()).toEqual([{ summary: 'Quick tasks · 1', start: at(13, 30), end: at(13, 35), todo: 'open' }])
  })

  it('is where a to-do with a length looks for a free time from', async () => {
    await plan({ title: 'Study', minutes: 120, at: '14:00' })
    expect(await planned()).toMatchObject([{ summary: 'Study', start: at(14), end: at(16) }])
  })

  it('is refused when it is no time of day to start at', async () => {
    expect((await plan({ title: 'Study', at: 'noonish' })).status).toBe(400)
    expect((await plan({ title: 'Study', at: '24:00' })).status).toBe(400)
  })
})

describe('a to-do with a length', () => {
  it('takes the first time that long that is free from the first batch time on', async () => {
    await plan({ title: 'Study', minutes: 120 })
    expect(await planned()).toEqual([{ summary: 'Study', start: at(10), end: at(12), todo: 'open' }])
  })
})
