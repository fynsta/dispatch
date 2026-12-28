import { api, account } from '../test/backend.ts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as calendars from './calendar/calendars.ts'
import * as sources from './calendar/sources.ts'
import * as writing from './calendar/writing.ts'
import { idOf } from './calendar/copy.ts'
import { changeEvent, newEvent } from './calendar/events.ts'
import { travellingIn } from './calendar/planNotes.ts'
import { settlePlanSettings } from './calendar/planSettings.ts'
import { movedText, reschedule } from './calendar/rescheduling.ts'
import { calendarOf, first, text } from './calendar/ical.ts'
import { settings, updateSettings } from './settings.ts'
import { escapeText, foldLine } from './text/contentlines.ts'
import { dayKey } from './text/dates.ts'

vi.mock('./calendar/planSettings.ts', { spy: true })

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
let unreachable
let refusing
const resource = (href) => ({ href, etag: `"${stored[href].length}"`, ics: stored[href] })

sources.addSource('planned', (a) => a?.email === 'one@example.com', {
  calendars: async () => [
    { remote: '/plan/', name: 'Plan', writable: true },
    { remote: '/work/', name: 'Work', writable: true },
  ],
  changes: async (owner, calendar) => {
    if (unreachable) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    return { cursor: null, all: Object.keys(stored).filter((href) => href.startsWith(calendar.remote)).map(resource) }
  },
  create: async (owner, calendar, draft, { uid }) => {
    const href = `${calendar.remote}${uid}.ics`
    stored[href] = newEvent(draft, { uid }).ics
    return { uid, href, resource: resource(href) }
  },
  update: async (owner, calendar, target, patch, { which }) => {
    if (refusing) throw new Error('Not allowed')
    stored[target.href] = changeEvent(stored[target.href], target, patch, { which }).ics
    return { etag: resource(target.href).etag }
  },
  remove: async (owner, calendar, target) => {
    if (refusing) throw new Error('Not allowed')
    delete stored[target.href]
  },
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
  unreachable = refusing = false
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

describe('a to-do whose time is over', () => {
  const noon = Date.parse(at(12))
  const kept = async (uid, summary, start, end, more = {}, calendar = 'plan') => {
    stored[`/${calendar}/${uid}.ics`] = ics({ uid, summary, start, end, ...more })
    await calendars.refreshNow()
  }
  const study = () => kept('study', 'Study', at(8), at(9))
  const moved = async (now = noon) => (await writing.settled(), await reschedule(now))
  const named = async (summary, from = 0, to = 1) => {
    await writing.settled()
    const { body } = await api(`occurrences?from=${encodeURIComponent(at(0, 0, from))}&to=${encodeURIComponent(at(0, 0, to))}`)
    return body.filter((o) => o.summary === summary)
  }
  const timesOf = async (summary, from, to) => (await named(summary, from, to)).map(({ start, end }) => [start, end])
  const dayOf = (days) => dayKey(new Date(Date.parse(at(0, 0, days))))

  beforeEach(() => updateSettings({ planMoves: true }))

  it('moves to the first free time from now on, and is still to do', async () => {
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }])
    expect(await planned()).toEqual([{ summary: 'Study', start: at(12), end: at(13), todo: 'open' }])
  })

  it('goes around what is busy in the other calendars', async () => {
    await kept('lunch', 'Lunch', at(12), at(13, 30), {}, 'work')
    await study()
    await moved()
    expect(await timesOf('Study')).toEqual([[at(13, 30), at(14, 30)]])
  })

  it('makes room for the next one that moves', async () => {
    await kept('essay', 'Essay', at(10), at(11))
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }, { summary: 'Essay', start: at(13) }])
  })

  it('stays for ten minutes after its end', async () => {
    await kept('study', 'Study', at(11), at(11, 55))
    expect(await moved()).toEqual([])
    expect(await moved(Date.parse(at(12, 5)))).toEqual([{ summary: 'Study', start: at(12, 15) }])
  })

  it('stays when it is ticked, not over yet, all day, with other people or in another calendar', async () => {
    await kept('essay', '✓ Essay', at(8), at(9))
    await kept('later', 'Later', at(15), at(16))
    await kept('kickoff', 'Kickoff', at(10), at(11), { people: ['ORGANIZER:mailto:one@example.com', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:anna@example.com'] })
    stored['/plan/trip.ics'] = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:trip', `DTSTART;VALUE=DATE:${day.replace(/-/g, '')}`, 'SUMMARY:Trip', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n'
    await calendars.refreshNow()
    expect(await moved()).toEqual([])
    expect((await named('Review')).map(({ start }) => start)).toEqual([at(9)])
  })

  it('moves within the hours Settings gives', async () => {
    updateSettings({ planMoveHours: [['14:00', '16:00']] })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(14) }])
  })

  it('takes the earliest of several pairs of hours that has room', async () => {
    updateSettings({ planMoveHours: [['18:00', '20:00'], ['08:00', '12:30'], ['14:00', '14:45']] })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(18) }])
  })

  it('takes the earlier of two pairs with room, in whatever order they are given', async () => {
    updateSettings({ planMoveHours: [['18:00', '20:00'], ['14:00', '16:00']] })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(14) }])
  })

  it('takes pairs that touch or overlap as one stretch of hours', async () => {
    updateSettings({ planMoveHours: [['12:15', '14:00'], ['08:00', '12:30']] })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }])
  })

  it('moves within the usual hours when Settings gives none that make sense', async () => {
    updateSettings({ planMoveHours: [['16:00', '14:00']] })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }])
  })

  it('goes to the next day with room when its day has none left', async () => {
    updateSettings({ planMoveHours: [['08:00', '12:30']] })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(8, 0, 1) }])
  })

  it('passes over a day off', async () => {
    updateSettings({ planMoveHours: [['08:00', '12:30']], planDaysOff: [{ from: dayOf(1), to: dayOf(2) }] })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(8, 0, 3) }])
  })

  it('passes over two weeks off as well', async () => {
    updateSettings({ planMoveHours: [['08:00', '12:30']], planDaysOff: [{ from: dayOf(1), to: dayOf(14) }] })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(8, 0, 15) }])
  })

  it('stays on a day off, on the days after it too', async () => {
    updateSettings({ planDaysOff: [{ from: dayOf(0), to: dayOf(0) }] })
    await study()
    expect(await moved()).toEqual([])
    expect(await moved(Date.parse(at(12, 0, 1)))).toEqual([])
    expect(await timesOf('Study')).toEqual([[at(8), at(9)]])
  })

  it('moves from a day before as well, up to a week back', async () => {
    updateSettings({ planMovesFrom: dayOf(-30) })
    await kept('study', 'Study', at(8, 0, -6), at(9, 0, -6))
    await kept('essay', 'Essay', at(8, 0, -8), at(9, 0, -8))
    expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }])
  })

  it('stays when it began before the day moving was turned on', async () => {
    await kept('study', 'Study', at(8, 0, -2), at(9, 0, -2))
    expect(await moved()).toEqual([])
    updateSettings({ planMovesFrom: dayOf(-2) })
    expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }])
  })

  it('stays when it began before its calendar was picked as the plan calendar', async () => {
    await study()
    await kept('essay', 'Essay', at(10), at(11))
    updateSettings({ planMovesFrom: at(9, 30) })
    expect(await moved()).toEqual([{ summary: 'Essay', start: at(12) }])
    expect(await timesOf('Study')).toEqual([[at(8), at(9)]])
  })

  it('counts from the moment another plan calendar is picked, and from the start of the day moving is turned on', async () => {
    const from = () => api('settings').then(({ body }) => body.planMovesFrom)
    updateSettings({ planCalendar: calendarNamed('Work') })
    expect(Date.now() - Date.parse(await from())).toBeLessThan(5000)
    updateSettings({ planMoves: false })
    expect(await from()).toBe(dayKey(new Date()))
  })

  it('moves again each time it is left undone, and says so once a day', async () => {
    await study()
    await moved()
    expect(await moved(Date.parse(at(13, 10)))).toEqual([])
    expect(await timesOf('Study')).toEqual([[at(13, 15), at(14, 15)]])
    expect(await moved(Date.parse(at(12, 0, 1)))).toEqual([{ summary: 'Study', start: at(12, 0, 1) }])
  })

  it('stays when it was ticked elsewhere meanwhile', async () => {
    await study()
    stored['/plan/study.ics'] = ics({ uid: 'study', summary: '✓ Study', start: at(8), end: at(9) })
    expect(await moved()).toEqual([])
    expect(await planned()).toEqual([{ summary: '✓ Study', start: at(8), end: at(9), todo: 'done' }])
  })

  it('stays while its calendar cannot be fetched', async () => {
    await study()
    unreachable = true
    expect(await moved()).toEqual([])
    unreachable = false
    expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }])
  })

  it('stays where it was once its calendar refuses the move', async () => {
    await study()
    refusing = true
    await moved()
    await writing.settled()
    refusing = false
    await calendars.refreshNow()
    expect(await moved()).toEqual([])
    expect(await timesOf('Study')).toEqual([[at(8), at(9)]])
  })

  it('keeps saying where it was first, and goes back there, once its calendar refuses a later move', async () => {
    await study()
    await moved()
    refusing = true
    await moved(Date.parse(at(13, 10)))
    await writing.settled()
    refusing = false
    await calendars.refreshNow()
    const [{ id }] = await named('Study')
    expect((await api(`plan/moving?id=${encodeURIComponent(id)}`)).body.from).toBe(at(8))
    expect(await moved(Date.parse(at(15)))).toEqual([])
    expect(await timesOf('Study')).toEqual([[at(12), at(13)]])
    expect((await api('plan/back', { id })).status).toBe(200)
    expect(await timesOf('Study')).toEqual([[at(8), at(9)]])
  })

  it('moves a batch with its list, as long as its open lines', async () => {
    await kept('quick', 'Quick tasks · 1', at(8), at(8, 10), { description: '- ☑ Call grandma\n- ☐ Pay rent' })
    await moved()
    const [batch] = await named('Quick tasks · 1')
    expect([batch.start, batch.end]).toEqual([at(12), at(12, 5)])
    expect(await notesOf(batch.id)).toBe('- ☑ Call grandma\n- ☐ Pay rent')
  })

  it('does not move while moving is off, or without a plan calendar', async () => {
    await study()
    updateSettings({ planMoves: false })
    expect(await moved()).toEqual([])
    updateSettings({ planMoves: true, planCalendar: undefined })
    expect(await moved()).toEqual([])
  })

  describe('as one day of a habit', () => {
    const stretch = { title: 'Stretch', repeat: 'FREQ=DAILY', at: '08:00' }

    it('moves on its own day, and leaves the other days', async () => {
      await plan(stretch)
      expect(await moved()).toEqual([{ summary: 'Stretch', start: at(12) }])
      expect(await timesOf('Stretch', 0, 2)).toEqual([[at(12), at(12, 5)], [at(8, 0, 1), at(8, 5, 1)]])
    })

    it('stays when its day has no room left', async () => {
      updateSettings({ planMoveHours: [['08:00', '12:00']] })
      await plan(stretch)
      expect(await moved()).toEqual([])
      expect(await timesOf('Stretch')).toEqual([[at(8), at(8, 5)]])
    })

    describe('with hours of its own', () => {
      const between = async (hours) => api('plan/hours', { id: (await named('Stretch'))[0].id, hours }, 'PUT')
      const moving = async () => (await api(`plan/moving?id=${encodeURIComponent((await named('Stretch'))[0].id)}`)).body

      it('moves within them, whatever Settings gives', async () => {
        updateSettings({ planMoveHours: [['08:00', '13:00']] })
        await plan(stretch)
        await between([['16:00', '18:00']])
        expect(await moved()).toEqual([{ summary: 'Stretch', start: at(16) }])
      })

      it('stays once they are over, as a morning habit does in the afternoon', async () => {
        await plan(stretch)
        await between([['06:00', '11:00']])
        expect(await moved()).toEqual([])
        expect(await timesOf('Stretch')).toEqual([[at(8), at(8, 5)]])
      })

      it('says them, on each of its days', async () => {
        await plan(stretch)
        expect((await moving()).hours).toBeNull()
        await between([['06:00', '11:00']])
        expect((await moving()).hours).toEqual([['06:00', '11:00']])
        expect((await api(`plan/moving?id=${encodeURIComponent((await named('Stretch', 1, 2))[0].id)}`)).body.hours).toEqual([['06:00', '11:00']])
      })

      it('moves as Settings gives again once they are taken away', async () => {
        await plan(stretch)
        await between([['06:00', '11:00']])
        await between(null)
        expect((await moving()).hours).toBeNull()
        expect(await moved()).toEqual([{ summary: 'Stretch', start: at(12) }])
      })

      it('takes none outside the plan calendar', async () => {
        expect((await api('plan/hours', { id: (await named('Review'))[0].id, hours: [['06:00', '11:00']] }, 'PUT')).status).toBe(404)
      })

      it('takes no hours that are none, end before they start or are no times of day', async () => {
        await plan(stretch)
        for (const hours of [[], [['11:00', '06:00']], [['6:00', '11:00']], [['06:00', '11:00'], ['nonsense', '12:00']]]) expect((await between(hours)).status).toBe(400)
        expect((await moving()).hours).toBeNull()
      })

      it('keeps the hours of another habit', async () => {
        await plan(stretch)
        await plan({ title: 'Read', repeat: 'FREQ=DAILY', at: '07:00' })
        const idOf = async (name) => (await named(name))[0].id
        const hoursOf = async (name) => (await api(`plan/moving?id=${encodeURIComponent(await idOf(name))}`)).body.hours
        await api('plan/hours', { id: await idOf('Read'), hours: [['16:00', '18:00']] }, 'PUT')
        await between([['06:00', '11:00']])
        expect(await hoursOf('Read')).toEqual([['16:00', '18:00']])
        await between(null)
        expect(await hoursOf('Read')).toEqual([['16:00', '18:00']])
      })

      it('says the hours of Settings to start from, and whether anything is moved', async () => {
        updateSettings({ planMoveHours: [['14:00', '16:00'], ['09:00', '12:00']] })
        await plan(stretch)
        expect(await moving()).toEqual({ from: null, moves: true, hours: null, usual: [['09:00', '12:00'], ['14:00', '16:00']] })
        updateSettings({ planMoves: false })
        expect((await moving()).moves).toBe(false)
      })

      it('says nothing of an event outside the plan calendar', async () => {
        expect((await api(`plan/moving?id=${encodeURIComponent((await named('Review'))[0].id)}`)).status).toBe(404)
      })
    })

    it('stays on a day before', async () => {
      await plan({ ...stretch, day: dayKey(new Date(Date.parse(at(0, 0, -1)))) })
      await moved()
      expect(await timesOf('Stretch', -1, 1)).toEqual([[at(8, 0, -1), at(8, 5, -1)], [at(12), at(12, 5)]])
    })
  })

  describe('once moved', () => {
    const now = async (summary) => (await named(summary))[0]

    it('says where it was', async () => {
      await study()
      expect((await api(`plan/moving?id=${encodeURIComponent((await now('Study')).id)}`)).body.from).toBeNull()
      await moved()
      expect((await api(`plan/moving?id=${encodeURIComponent((await now('Study')).id)}`)).body.from).toBe(at(8))
    })

    it('keeps saying where it was first when it moves again the next day', async () => {
      await study()
      await moved()
      await moved(Date.parse(at(12, 0, 1)))
      expect((await api(`plan/moving?id=${encodeURIComponent((await named('Study', 1, 2))[0].id)}`)).body.from).toBe(at(8))
    })

    it('forgets where it was once it is planned anew by hand, and moves again', async () => {
      await study()
      await moved()
      await api('event', { id: (await now('Study')).id, start: at(15), end: at(16), allDay: false }, 'PATCH')
      expect((await api(`plan/moving?id=${encodeURIComponent((await now('Study')).id)}`)).body.from).toBeNull()
      expect(await moved(Date.parse(at(16, 15)))).toEqual([{ summary: 'Study', start: at(16, 15) }])
      expect((await api(`plan/moving?id=${encodeURIComponent((await now('Study')).id)}`)).body.from).toBe(at(15))
    })

    it('moves again once it was put back and then planned elsewhere', async () => {
      await study()
      await moved()
      await api('plan/back', { id: (await now('Study')).id })
      await api('event', { id: (await now('Study')).id, start: at(10), end: at(11), allDay: false }, 'PATCH')
      expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }])
    })

    it('is put back when asked, and then left where it is', async () => {
      await study()
      await moved()
      expect((await api('plan/back', { id: (await now('Study')).id })).status).toBe(200)
      expect(await timesOf('Study')).toEqual([[at(8), at(9)]])
      expect(await moved()).toEqual([])
      expect((await api(`plan/moving?id=${encodeURIComponent((await now('Study')).id)}`)).body.from).toBeNull()
    })

    it('is put back as the one day of a habit it is', async () => {
      await plan({ title: 'Stretch', repeat: 'FREQ=DAILY', at: '08:00' })
      await moved()
      await api('plan/back', { id: (await now('Stretch')).id })
      expect(await timesOf('Stretch', 0, 2)).toEqual([[at(8), at(8, 5)], [at(8, 0, 1), at(8, 5, 1)]])
      expect(await moved()).toEqual([])
    })

    it('cannot be put back when it was never moved', async () => {
      await study()
      expect((await api('plan/back', { id: (await now('Study')).id })).status).toBe(404)
    })
  })

  it('tells in one sentence what it moved', async () => {
    expect(movedText([{ summary: 'Stretch', start: at(18) }], noon)).toMatch(/^Moved Stretch to .*6:00 PM, as it was not done\.$/)
    expect(movedText([{ summary: 'Stretch', start: at(18) }, { summary: 'Study', start: at(19) }], noon)).toBe('Moved 2 to-dos that were not done.')
  })
})

describe('the plan’s settings', () => {
  const PLAN = 'a-plan'
  const EARLIER = '2026-01-01T00:00:00.000Z'
  const notes = ({ plan = PLAN, changed = EARLIER, batches = '09:00,13:30', more = '' } = {}) => `dispatch-plan-settings v1 plan=${plan} changed=${changed} batches=${batches}${more}`
  const carried = (calendar) =>
    Object.entries(stored)
      .filter(([href]) => href.startsWith(`/${calendar}/`))
      .flatMap(([href, ics]) => {
        const [event] = calendarOf(ics).events
        const read = travellingIn(text(event, 'DESCRIPTION'))
        return read ? [{ href, event, ...read }] : []
      })
  const settled = async () => (await writing.settled(), await calendars.refreshNow(), await writing.settled())
  const fieldsIn = async (calendar) => (await settled(), carried(calendar).map(({ fields }) => fields))
  const later = (iso, ms = 60_000) => new Date(Date.parse(iso) + ms).toISOString()
  const rewrite = (href, changes) => {
    const { event, fields } = carried(href.split('/')[1]).find((each) => each.href === href)
    stored[href] = changeEvent(stored[href], { uid: text(event, 'UID') }, { description: notes({ ...fields, ...changes }) }).ics
  }
  const put = (href, description, start = at(11), end = at(12)) => (stored[href] = ics({ uid: href, summary: 'Settings', description, start, end }))
  const daysAhead = ({ event }) => (Date.parse(first(event, 'DTSTART').value.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')) - Date.now()) / DAY

  it('are written into the plan calendar as one free all-day event a year ahead', async () => {
    await settled()
    const [written, ...others] = carried('plan')
    expect(others).toEqual([])
    expect(written).toMatchObject({ version: 1, fields: { plan: expect.any(String), batches: '09:00,13:30' } })
    expect(first(written.event, 'DTSTART').params.VALUE).toBe('DATE')
    expect(text(written.event, 'TRANSP')).toBe('TRANSPARENT')
    expect(text(written.event, 'X-DISPATCH-NO-ALARM')).toBe('TRUE')
    expect(daysAhead(written)).toBeGreaterThan(350)
    expect(carried('work')).toEqual([])
  })

  it('are written again when the batch times change', async () => {
    const [before] = await fieldsIn('plan')
    updateSettings({ planBatches: ['18:00', '07:30'] })
    const [after, ...others] = await fieldsIn('plan')
    expect(others).toEqual([])
    expect(after).toMatchObject({ plan: before.plan, batches: '07:30,18:00' })
    expect(Date.parse(after.changed)).toBeGreaterThan(Date.parse(before.changed))
  })

  it('go along to another calendar and leave the old one', async () => {
    const [before] = await fieldsIn('plan')
    updateSettings({ planCalendar: calendarNamed('Work') })
    expect(await fieldsIn('work')).toMatchObject([{ plan: before.plan, batches: before.batches }])
    expect(carried('plan')).toEqual([])
    expect(stored['/work/review.ics']).toBeDefined()
  })

  it('are removed when no calendar is picked, and nothing else is', async () => {
    await settled()
    put('/plan/mine.ics', 'dispatch-plan-settings is what Dispatch writes')
    put('/plan/foreign.ics', notes({ plan: 'another-plan' }))
    await settled()
    updateSettings({ planCalendar: '' })
    await settled()
    expect(Object.keys(stored).filter((href) => href.startsWith('/plan/')).sort()).toEqual(['/plan/foreign.ics', '/plan/mine.ics'])
  })

  it('changed elsewhere are read back, without being written again', async () => {
    await settled()
    const [{ href, fields }] = carried('plan')
    rewrite(href, { changed: later(fields.changed), batches: '18:00,06:00', more: ' colors=on' })
    const elsewhere = stored[href]
    await settled()
    await settled()
    expect(settings().planBatches).toEqual(['06:00', '18:00'])
    expect(stored[href]).toBe(elsewhere)
    updateSettings({ planBatches: ['10:00'] })
    expect(await fieldsIn('plan')).toMatchObject([{ batches: '10:00', colors: 'on' }])
  })

  it('older than the ones here are put right', async () => {
    updateSettings({ planBatches: ['10:00'] })
    await settled()
    rewrite(carried('plan')[0].href, { changed: EARLIER, batches: '06:00' })
    await settled()
    expect(settings().planBatches).toEqual(['10:00'])
    expect(await fieldsIn('plan')).toMatchObject([{ batches: '10:00' }])
  })

  it('stay newer than a change made by a clock that runs ahead', async () => {
    await settled()
    const ahead = new Date(Date.now() + 30 * DAY).toISOString()
    rewrite(carried('plan')[0].href, { changed: ahead, batches: '06:00' })
    await settled()
    updateSettings({ planBatches: ['10:00'] })
    expect(Date.parse((await fieldsIn('plan'))[0].changed)).toBeGreaterThan(Date.parse(ahead))
    expect(settings().planBatches).toEqual(['10:00'])
  })

  it('are taken over from a calendar that holds them already', async () => {
    put('/work/theirs.ics', notes({ batches: '06:00' }))
    await settled()
    expect(settings().planCalendar).toBe(calendarNamed('Plan'))
    updateSettings({ planCalendar: calendarNamed('Work') })
    expect(await fieldsIn('work')).toMatchObject([{ plan: PLAN, batches: '06:00' }])
    expect(settings().planBatches).toEqual(['06:00'])
    expect(carried('plan')).toEqual([])
  })

  it('leave no copy behind when only the old calendar was fetched after another Mac moved them', async () => {
    const [{ plan, changed }] = await fieldsIn('plan')
    delete stored[carried('plan')[0].href]
    await calendars.refreshAndTell(calendarNamed('Plan'))
    await writing.settled()
    put('/work/moved.ics', notes({ plan, changed: later(changed), batches: '06:00' }))
    expect(await fieldsIn('work')).toHaveLength(1)
    expect(settings().planCalendar).toBe(calendarNamed('Work'))
    await writing.settled()
    expect(carried('plan')).toEqual([])
  })

  it.each([
    ['another plan’s', () => PLAN],
    ['the plan’s own, newer', (own) => own],
  ])('wait for a calendar that could not be fetched, and take %s settings over from it', async (_whose, planOf) => {
    const [{ plan, changed }] = await fieldsIn('plan')
    put('/work/theirs.ics', notes({ plan: planOf(plan), changed: later(changed), batches: '06:00' }))
    const failing = vi.spyOn(sources.sourceOf('planned'), 'changes').mockRejectedValue(Object.assign(new Error('Busy'), { status: 503 }))
    await calendars.refreshAndTell(calendarNamed('Work'))
    updateSettings({ planCalendar: calendarNamed('Work') })
    failing.mockRestore()
    expect(await fieldsIn('work')).toMatchObject([{ plan: planOf(plan), batches: '06:00' }])
    expect(settings().planBatches).toEqual(['06:00'])
    expect(carried('plan')).toEqual([])
  })

  it('do not follow another plan to its calendar', async () => {
    const [{ changed }] = await fieldsIn('plan')
    put('/work/foreign.ics', notes({ plan: 'another-plan', changed: later(changed, DAY), batches: '06:00' }))
    await settled()
    expect(settings()).toMatchObject({ planCalendar: calendarNamed('Plan'), planBatches: ['09:00', '13:30'] })
  })

  it('follow the plan to the calendar another Mac picked', async () => {
    const [{ plan, changed }] = await fieldsIn('plan')
    delete stored[carried('plan')[0].href]
    put('/work/moved.ics', notes({ plan, changed: later(changed), batches: '06:00' }))
    await settled()
    expect(settings()).toMatchObject({ planCalendar: calendarNamed('Work'), planBatches: ['06:00'] })
    expect(await fieldsIn('plan')).toEqual([])
  })

  it('leave no event of their own behind when another Mac’s newer ones are taken over', async () => {
    const [{ changed }] = await fieldsIn('plan')
    put('/plan/theirs.ics', notes({ plan: 'another-plan', changed: later(changed), batches: '06:00' }))
    expect(await fieldsIn('plan')).toMatchObject([{ plan: 'another-plan', batches: '06:00' }])
    expect(settings().planBatches).toEqual(['06:00'])
  })

  it('made to repeat elsewhere are an event like any other, and are written anew', async () => {
    await settled()
    const [{ href, event }] = carried('plan')
    const [start, end] = [at(10), at(11)]
    stored[href] = changeEvent(stored[href], { uid: text(event, 'UID') }, { start, end, allDay: false, repeat: 'FREQ=YEARLY' }).ics
    await settled()
    const [shownAgain] = await planned()
    expect(shownAgain).toMatchObject({ summary: 'Dispatch plan settings', todo: 'open' })
    const id = idOf({ calendar: calendarNamed('Plan'), href, uid: text(event, 'UID'), key: start })
    expect((await api('plan/done', { id, done: true })).status).toBe(200)
    expect(carried('plan')).toHaveLength(2)
  })

  it('are not looked for after each write', async () => {
    await settled()
    vi.mocked(settlePlanSettings).mockClear()
    for (const title of ['Call grandma', 'Water the plants', 'Pay the rent']) await plan({ title })
    await writing.settled()
    expect(settlePlanSettings).not.toHaveBeenCalled()
  })

  it('come back once deleted elsewhere', async () => {
    const [before] = await fieldsIn('plan')
    delete stored[carried('plan')[0].href]
    put('/plan/foreign.ics', notes({ plan: 'another-plan' }))
    const foreign = stored['/plan/foreign.ics']
    expect(await fieldsIn('plan')).toEqual(expect.arrayContaining([before]))
    expect(stored['/plan/foreign.ics']).toBe(foreign)
  })

  it('are moved ahead again when their day comes near, as the same change', async () => {
    await settled()
    const [{ href, event, fields }] = carried('plan')
    const near = dayKey(new Date(Date.now() + 100 * DAY))
    stored[href] = changeEvent(stored[href], { uid: text(event, 'UID') }, { start: near, end: near, allDay: true }).ics
    await settled()
    expect(daysAhead(carried('plan')[0])).toBeGreaterThan(350)
    expect(carried('plan')[0].fields).toEqual(fields)
  })

  it('are not offered again and again to a calendar that refuses them', async () => {
    await settled()
    const asked = vi.spyOn(sources.sourceOf('planned'), 'update')
    refusing = true
    updateSettings({ planBatches: ['10:00'] })
    for (let i = 0; i < 5; i++) (await settled(), settlePlanSettings())
    expect(asked.mock.calls.length).toBe(2)
    asked.mockRestore()
  })

  it('wait for the calendar while it is offline', async () => {
    await settled()
    unreachable = true
    updateSettings({ planBatches: ['10:00'] })
    unreachable = false
    expect(await fieldsIn('plan')).toMatchObject([{ batches: '10:00' }])
  })

  describe('in the plan calendar at the time of a to-do', () => {
    const [start, end] = [at(10), at(12)]
    const id = () => idOf({ calendar: calendarNamed('Plan'), href: '/plan/hidden.ics', uid: '/plan/hidden.ics', key: start })
    beforeEach(async () => {
      await settled()
      put('/plan/hidden.ics', notes({ plan: 'another-plan' }), start, end)
      await settled()
    })

    it('are in no view and no search', async () => {
      expect(await planned()).toEqual([])
      const years = (n) => encodeURIComponent(new Date(Date.now() + n * 365 * DAY).toISOString())
      expect((await api(`occurrences?from=${years(-1)}&to=${years(1.2)}`)).body.map((o) => o.summary)).toEqual(['Review'])
      expect((await api(`occurrences?from=${years(-3)}&to=${years(3)}`)).body.map((o) => o.summary)).toEqual(['Review'])
      for (const q of ['Settings', 'dispatch-plan-settings', 'on:tomorrow']) expect((await api(`occurrences/search?q=${encodeURIComponent(q)}`)).body.filter((o) => o.summary !== 'Review')).toEqual([])
    })

    it('take no time and no quick line', async () => {
      expect((await api(`clashes?start=${start}&end=${end}`)).body).toEqual([])
      await plan({ title: 'Call grandma' })
      await plan({ title: 'Study', minutes: 60 })
      expect(await planned()).toMatchObject([{ summary: 'Quick tasks · 1', start: at(10) }, { summary: 'Study', start: at(10, 15) }])
    })

    it('are neither ticked nor moved, and have no streak', async () => {
      updateSettings({ planMoves: true })
      expect((await api('plan/done', { id: id(), done: true })).status).toBe(404)
      expect((await api(`plan/streak?id=${encodeURIComponent(id())}`)).status).toBe(404)
      expect((await api(`plan/moving?id=${encodeURIComponent(id())}`)).status).toBe(404)
      expect(await reschedule(Date.parse(at(13)))).toEqual([])
    })
  })
})
