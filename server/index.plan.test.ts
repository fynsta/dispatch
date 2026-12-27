import { api, account } from '../test/backend.ts'
import { beforeEach, describe, expect, it } from 'vitest'
import * as calendars from './calendar/calendars.ts'
import * as sources from './calendar/sources.ts'
import * as writing from './calendar/writing.ts'
import { changeEvent, newEvent } from './calendar/events.ts'
import { movedText, replan, reschedule } from './calendar/rescheduling.ts'
import { updateSettings } from './settings.ts'
import { escapeText, foldLine } from './text/contentlines.ts'
import { dayKey, weekdayOf } from './text/dates.ts'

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
let answering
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
    await answering
    if (refusing) throw new Error('Not allowed')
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
  unreachable = refusing = false
  answering = undefined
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

  it('keeps the gap Settings gives after what is busy', async () => {
    updateSettings({ planGap: 15 })
    await plan({ title: 'Call grandma' })
    expect(await planned()).toMatchObject([{ summary: 'Quick tasks · 1', start: at(10, 15), end: at(10, 20) }])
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

  it('takes the first time that leaves the gap after what is busy', async () => {
    updateSettings({ planGap: 10 })
    await plan({ title: 'Study', minutes: 120 })
    expect(await planned()).toMatchObject([{ summary: 'Study', start: at(10, 15), end: at(12, 15) }])
  })

  it('leaves the gap after what ends at midnight', async () => {
    updateSettings({ planGap: 15 })
    stored['/work/party.ics'] = ics({ uid: 'party', summary: 'Party', start: at(22, 0, -1), end: at(0) })
    await calendars.refreshNow()
    await plan({ title: 'Study', minutes: 60, at: '00:00' })
    expect(await planned()).toMatchObject([{ summary: 'Study', start: at(0, 15), end: at(1, 15) }])
  })
})

const noon = Date.parse(at(12))
const kept = async (uid, summary, start, end, more = {}, calendar = 'plan') => {
  stored[`/${calendar}/${uid}.ics`] = ics({ uid, summary, start, end, ...more })
  await calendars.refreshNow()
}
const study = () => kept('study', 'Study', at(8), at(9))
const withWhatStays = async () => {
  await kept('essay', '✓ Essay', at(8), at(9))
  await kept('kickoff', 'Kickoff', at(10), at(11), { people: ['ORGANIZER:mailto:one@example.com', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:anna@example.com'] })
  stored['/plan/trip.ics'] = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:trip', `DTSTART;VALUE=DATE:${day.replace(/-/g, '')}`, 'SUMMARY:Trip', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n'
  await calendars.refreshNow()
}
const moved = async (now = noon) => (await writing.settled(), await reschedule(now))
const named = async (summary, from = 0, to = 1) => {
  await writing.settled()
  const { body } = await api(`occurrences?from=${encodeURIComponent(at(0, 0, from))}&to=${encodeURIComponent(at(0, 0, to))}`)
  return body.filter((o) => o.summary === summary)
}
const timesOf = async (summary, from, to) => (await named(summary, from, to)).map(({ start, end }) => [start, end])
const dayOf = (days) => dayKey(new Date(Date.parse(at(0, 0, days))))
const everyDay = (pairs) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((weekday) => [weekday, pairs]))
const on = (days, pairs) => ({ [weekdayOf(dayOf(days))]: pairs })

describe('a to-do whose time is over', () => {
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

  it('leaves the gap around what is busy in the other calendars and around the next to-do', async () => {
    updateSettings({ planGap: 30 })
    await kept('lunch', 'Lunch', at(12), at(12, 30), {}, 'work')
    await kept('essay', 'Essay', at(14), at(15))
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(15, 30) }])
  })

  it('is not kept from its first free time by the gap after its own old one', async () => {
    updateSettings({ planGap: 30 })
    await kept('study', 'Study', at(10, 45), at(11, 45))
    expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }])
  })

  it('stays for ten minutes after its end', async () => {
    await kept('study', 'Study', at(11), at(11, 55))
    expect(await moved()).toEqual([])
    expect(await moved(Date.parse(at(12, 5)))).toEqual([{ summary: 'Study', start: at(12, 15) }])
  })

  it('stays when it is ticked, not over yet, all day, with other people or in another calendar', async () => {
    await kept('later', 'Later', at(15), at(16))
    await withWhatStays()
    expect(await moved()).toEqual([])
    expect((await named('Review')).map(({ start }) => start)).toEqual([at(9)])
  })

  it('moves within the hours Settings gives', async () => {
    updateSettings({ planMoveHours: everyDay([['14:00', '16:00']]) })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(14) }])
  })

  it('takes the earliest of several pairs of hours that has room', async () => {
    updateSettings({ planMoveHours: everyDay([['18:00', '20:00'], ['08:00', '12:30'], ['14:00', '14:45']]) })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(18) }])
  })

  it('takes the earlier of two pairs with room, in whatever order they are given', async () => {
    updateSettings({ planMoveHours: everyDay([['18:00', '20:00'], ['14:00', '16:00']]) })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(14) }])
  })

  it('takes pairs that touch or overlap as one stretch of hours', async () => {
    updateSettings({ planMoveHours: everyDay([['12:15', '14:00'], ['08:00', '12:30']]) })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(12) }])
  })

  it('stays on a weekday whose hours make no sense', async () => {
    updateSettings({ planMoveHours: everyDay([['16:00', '14:00']]) })
    await study()
    expect(await moved()).toEqual([])
  })

  it('stays on a weekday without hours, on the days after it too', async () => {
    updateSettings({ planMoveHours: on(0, []) })
    await study()
    expect(await moved()).toEqual([])
    expect(await moved(Date.parse(at(12, 0, 1)))).toEqual([])
    expect(await timesOf('Study')).toEqual([[at(8), at(9)]])
  })

  it('passes over a weekday without hours', async () => {
    updateSettings({ planMoveHours: { ...everyDay([['08:00', '12:30']]), ...on(1, []), ...on(2, []) } })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(8, 0, 3) }])
  })

  it('does not count a weekday without hours among the seven days', async () => {
    updateSettings({ planMoveHours: { ...everyDay([['08:00', '12:30']]), ...on(1, []), ...on(2, []) } })
    for (const days of [3, 4, 5, 6, 7, 10]) await kept(`busy${days}`, 'Busy', at(8, 0, days), at(12, 30, days), {}, 'work')
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(8, 0, 11) }])
  })

  it('moves within the hours of the weekday it moves to', async () => {
    updateSettings({ planMoveHours: { ...on(0, [['08:00', '12:30']]), ...on(1, [['14:00', '16:00']]) } })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(14, 0, 1) }])
  })

  it('moves from 08:00 to 22:00 on the weekdays Settings leaves as they are', async () => {
    updateSettings({ planMoveHours: on(0, [['08:00', '12:30']]) })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(8, 0, 1) }])
  })

  it('goes to the next day with room when its day has none left', async () => {
    updateSettings({ planMoveHours: everyDay([['08:00', '12:30']]) })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(8, 0, 1) }])
  })

  it('passes over a day off', async () => {
    updateSettings({ planMoveHours: everyDay([['08:00', '12:30']]), planDaysOff: [{ from: dayOf(1), to: dayOf(2) }] })
    await study()
    expect(await moved()).toEqual([{ summary: 'Study', start: at(8, 0, 3) }])
  })

  it('passes over two weeks off as well', async () => {
    updateSettings({ planMoveHours: everyDay([['08:00', '12:30']]), planDaysOff: [{ from: dayOf(1), to: dayOf(14) }] })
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

    it('goes around another of its days that was dragged onto today', async () => {
      await plan(stretch)
      await api('event', { id: (await named('Stretch', 1, 2))[0].id, start: at(12), end: at(12, 5), allDay: false, which: 'one' }, 'PATCH')
      expect(await moved()).toEqual([{ summary: 'Stretch', start: at(12, 15) }])
    })

    it('stays when its day has no room left', async () => {
      updateSettings({ planMoveHours: everyDay([['08:00', '12:00']]) })
      await plan(stretch)
      expect(await moved()).toEqual([])
      expect(await timesOf('Stretch')).toEqual([[at(8), at(8, 5)]])
    })

    describe('with hours of its own', () => {
      const between = async (hours) => api('plan/hours', { id: (await named('Stretch'))[0].id, hours }, 'PUT')
      const moving = async () => (await api(`plan/moving?id=${encodeURIComponent((await named('Stretch'))[0].id)}`)).body

      it('moves within them, whatever Settings gives', async () => {
        updateSettings({ planMoveHours: everyDay([['08:00', '13:00']]) })
        await plan(stretch)
        await between([['16:00', '18:00']])
        expect(await moved()).toEqual([{ summary: 'Stretch', start: at(16) }])
      })

      it('stays on a weekday without hours', async () => {
        updateSettings({ planMoveHours: on(0, []) })
        await plan(stretch)
        await between([['16:00', '18:00']])
        expect(await moved()).toEqual([])
        expect(await timesOf('Stretch')).toEqual([[at(8), at(8, 5)]])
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

      it('says the hours of its weekday to start from, and whether anything is moved', async () => {
        updateSettings({ planMoveHours: on(0, [['14:00', '16:00'], ['09:00', '12:00']]) })
        await plan(stretch)
        expect(await moving()).toEqual({ from: null, moves: true, hours: null, usual: [['09:00', '12:00'], ['14:00', '16:00']] })
        updateSettings({ planMoves: false })
        expect((await moving()).moves).toBe(false)
      })

      it('says the hours unless set to start from on a weekday without', async () => {
        updateSettings({ planMoveHours: { ...everyDay([['14:00', '16:00']]), ...on(0, []) } })
        await plan(stretch)
        expect((await moving()).usual).toEqual([['08:00', '22:00']])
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

describe('replanning the day', () => {
  const replanned = async (now = noon) => (await writing.settled(), await replan(now))
  const undone = () => api('plan/replan/back', {})
  const movedFrom = async (summary) => (await api(`plan/moving?id=${encodeURIComponent((await named(summary))[0].id)}`)).body.from

  it('lays out what is over and what is still ahead from now on, in the order of their starts', async () => {
    await kept('read', 'Read', at(12, 30), at(13, 30))
    await kept('essay', 'Essay', at(18), at(19))
    await study()
    expect(await replanned()).toEqual([{ summary: 'Study', start: at(12) }, { summary: 'Read', start: at(13) }, { summary: 'Essay', start: at(14) }])
    expect(await planned()).toEqual([
      { summary: 'Study', start: at(12), end: at(13), todo: 'open' },
      { summary: 'Read', start: at(13), end: at(14), todo: 'open' },
      { summary: 'Essay', start: at(14), end: at(15), todo: 'open' },
    ])
  })

  it('leaves what already is at its first free time, and does not count it', async () => {
    await kept('read', 'Read', at(12, 15), at(13))
    expect(await replanned(Date.parse(at(12, 5)))).toEqual([])
    expect(await timesOf('Read')).toEqual([[at(12, 15), at(13)]])
  })

  it('leaves tomorrow’s and yesterday’s', async () => {
    await kept('read', 'Read', at(8, 0, -1), at(9, 0, -1))
    await kept('essay', 'Essay', at(18, 0, 1), at(19, 0, 1))
    expect(await replanned()).toEqual([])
  })

  it('goes around what is busy in the other calendars, and keeps the gap', async () => {
    updateSettings({ planGap: 15 })
    await kept('lunch', 'Lunch', at(12, 30), at(13), {}, 'work')
    await kept('essay', 'Essay', at(18), at(19))
    await study()
    expect(await replanned()).toEqual([{ summary: 'Study', start: at(13, 15) }, { summary: 'Essay', start: at(14, 30) }])
  })

  it('leaves what is ticked, going on, all day, with other people or in another calendar, and goes around what is going on', async () => {
    await withWhatStays()
    await kept('read', 'Read', at(11, 30), at(12, 30))
    await study()
    expect(await replanned()).toEqual([{ summary: 'Study', start: at(12, 30) }])
    expect(await timesOf('Read')).toEqual([[at(11, 30), at(12, 30)]])
    expect(await timesOf('Review')).toEqual([[at(9), at(10)]])
  })

  it('moves what was put back to stay, and what began before moving was turned on', async () => {
    updateSettings({ planMoves: true })
    await study()
    await moved()
    await api('plan/back', { id: (await named('Study'))[0].id })
    updateSettings({ planMoves: false, planMovesFrom: dayOf(1) })
    expect(await replanned()).toEqual([{ summary: 'Study', start: at(12) }])
    expect(await movedFrom('Study')).toBeNull()
  })

  it('moves nothing on a day without moving', async () => {
    await study()
    updateSettings({ planDaysOff: [{ from: dayOf(0), to: dayOf(0) }] })
    expect(await replanned()).toEqual([])
    updateSettings({ planDaysOff: undefined, planMoveHours: on(0, []) })
    expect(await replanned()).toEqual([])
    expect(await timesOf('Study')).toEqual([[at(8), at(9)]])
  })

  it('sends a to-do without room today on to the next day, and leaves a habit’s day', async () => {
    updateSettings({ planMoveHours: everyDay([['08:00', '12:00']]) })
    await plan({ title: 'Stretch', repeat: 'FREQ=DAILY', at: '10:00' })
    await study()
    expect(await replanned()).toEqual([{ summary: 'Study', start: at(8, 0, 1) }])
    expect(await timesOf('Stretch')).toEqual([[at(10), at(10, 5)]])
  })

  it('counts a change that is still on its way to the calendar', async () => {
    await kept('essay', 'Essay', at(18), at(19))
    answering = new Promise((resolve) => setTimeout(resolve, 50))
    await api('event', { id: (await named('Essay'))[0].id, start: at(20), end: at(21), allDay: false }, 'PATCH')
    expect(await replan(noon)).toEqual([{ summary: 'Essay', start: at(12) }])
  })

  it('is refused without a plan calendar, and while the plan calendar cannot be fetched', async () => {
    await study()
    unreachable = true
    expect((await api('plan/replan', {})).status).toBe(409)
    unreachable = false
    updateSettings({ planCalendar: undefined })
    expect((await api('plan/replan', {})).status).toBe(409)
    expect(await timesOf('Study')).toEqual([[at(8), at(9)]])
  })

  it('is undone to where each was right before, one that the switch had moved earlier too', async () => {
    updateSettings({ planMoves: true })
    await plan({ title: 'Stretch', repeat: 'FREQ=DAILY', at: '18:00' })
    await study()
    await moved()
    expect(await replanned(Date.parse(at(13, 30)))).toEqual([{ summary: 'Study', start: at(13, 30) }, { summary: 'Stretch', start: at(14, 30) }])
    expect(await movedFrom('Study')).toBeNull()
    expect(await undone()).toMatchObject({ status: 200, body: { back: 2 } })
    expect(await timesOf('Study')).toEqual([[at(12), at(13)]])
    expect(await timesOf('Stretch', 0, 2)).toEqual([[at(18), at(18, 5)], [at(18, 0, 1), at(18, 5, 1)]])
    expect(await movedFrom('Study')).toBe(at(8))
  })

  it('is undone for what went on to another day', async () => {
    updateSettings({ planMoveHours: everyDay([['08:00', '12:00']]) })
    await study()
    await replanned()
    expect((await undone()).body).toEqual({ back: 1 })
    expect(await timesOf('Study')).toEqual([[at(8), at(9)]])
  })

  it('leaves a to-do that was moved by hand or ticked since when undone, and is refused when there is nothing to put back', async () => {
    await kept('essay', 'Essay', at(10), at(11))
    await kept('read', 'Read', at(18), at(19))
    await study()
    await replanned()
    await api('event', { id: (await named('Study'))[0].id, start: at(20), end: at(21), allDay: false }, 'PATCH')
    await api('plan/done', { id: (await named('Read'))[0].id, done: true })
    expect((await undone()).body).toEqual({ back: 1 })
    expect(await timesOf('Study')).toEqual([[at(20), at(21)]])
    expect(await timesOf('Essay')).toEqual([[at(10), at(11)]])
    expect(await timesOf('✓ Read')).toEqual([[at(14), at(15)]])
    expect((await undone()).status).toBe(404)
  })

  it('can still be undone after another that moved nothing', async () => {
    await study()
    await replanned()
    expect(await replanned()).toEqual([])
    expect((await undone()).body).toEqual({ back: 1 })
  })
})
