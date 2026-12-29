import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { platform } from '../../test/platform.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { saveCalendarChoices } from './choices.ts'
import * as calendars from './calendars.ts'
import { foldLine } from '../text/contentlines.ts'
import { flush } from './writing.ts'
import * as sources from './sources.ts'
import * as copy from './copy.ts'
import * as writing from './writing.ts'
import * as reading from './reading.ts'

const crlf = (lines) => lines.join('\r\n') + '\r\n'
const ics = (...events) => crlf(['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'])
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const HOUR = 3600_000
const soon = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR
const lunch = ['UID:lunch', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, 'SUMMARY:Lunch', 'ORGANIZER:mailto:me@example.com', 'ATTENDEE:mailto:anna@example.com']
const summaries = () => calendars.between(soon - HOUR, soon + 24 * HOUR).map((o) => o.summary)

const account = { id: 'queue', kind: 'password', email: 'me@example.com', name: 'Me', imap: {}, smtp: {} }
let stored
let asked
let gate
let refuse
let away
let cursored
let unfetched
let work
let slow
const answer = async (what) => {
  asked.push(what)
  await gate.held
  if (away) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
  if (refuse) throw new Error(refuse)
}
let told
let notices
let mailed

beforeAll(() => {
  sources.addSource('queued', (a) => a?.id === 'queue', {
    calendars: async () => [{ remote: '/cal/home/', name: 'Home', writable: true }, ...(work ? [{ remote: '/cal/work/', name: 'Work', writable: true }] : [])],
    changes: async (owner, calendar) => {
      if (unfetched) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
      if (cursored && calendar.cursor) return { cursor: 'since', changed: [] }
      const all = Object.entries(stored).filter(([href]) => href.startsWith(calendar.remote)).map(([href, text]) => ({ href, etag: `"${text.length}"`, ics: text }))
      if (slow) {
        slow.begun()
        await slow.held
      }
      return { cursor: cursored ? 'since' : null, all }
    },
    create: async (owner, calendar, draft, { uid }) => {
      await answer(['create', draft.summary])
      const href = `${calendar.remote}${uid}.ics`
      stored[href] = ics([`UID:${uid}`, `DTSTART:${stamp(Date.parse(draft.start))}`, `DTEND:${stamp(Date.parse(draft.end))}`, `SUMMARY:${draft.summary}`])
      return { uid, href, resource: { href, etag: null, ics: stored[href] }, mail: [{ method: 'REQUEST', summary: draft.summary }] }
    },
    update: async (owner, calendar, resource, patch) => {
      await answer(['update', resource.href, resource.etag, patch.summary])
      stored[resource.href] = stored[resource.href].replace(/SUMMARY:.*/, `SUMMARY:${patch.summary}`)
      return { etag: `"${patch.summary}"`, mail: [] }
    },
    remove: async (owner, calendar, resource) => {
      await answer(['remove', resource.href])
      delete stored[resource.href]
      return { mail: [{ method: 'CANCEL', summary: 'Lunch' }] }
    },
    respond: async (owner, calendar, resource, rsvp) => {
      await answer(['respond', resource.href, rsvp])
      return { mail: [] }
    },
  })
})

let dir
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dispatch-writing-'))
  saveCalendarChoices({ subscriptions: [], names: {}, colors: {}, hidden: [] })
  saveAccount(account)
  copy.open(dir)
  stored = { '/cal/home/lunch.ics': ics(lunch) }
  asked = []
  refuse = null
  away = false
  cursored = false
  unfetched = false
  work = false
  delete sources.sourceOf('queued').move
  slow = null
  let open
  gate = { held: new Promise((resolve) => (open = resolve)), open: () => open() }
  told = []
  notices = []
  mailed = []
  writing.onWrite({ changed: (event) => told.push(event), notice: (text, alert) => notices.push({ text, alert }), mailGuests: async (owner, mail) => mailed.push(...mail) })
  await calendars.refreshNow()
})
afterEach(async () => {
  gate.open()
  await writing.settled()
  copy.close()
})

describe('a change to an event', () => {
  it('is in the copy at once, and mails the guests once its server has it', async () => {
    const [shown] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    await writing.change(shown.id, { summary: 'Brunch' })
    expect(summaries()).toEqual(['Brunch'])
    expect(told).toEqual([{ type: 'calendar' }])
    expect(asked).toEqual([['update', '/cal/home/lunch.ics', '"' + ics(lunch).length + '"', 'Brunch']])
    expect(stored['/cal/home/lunch.ics']).toContain('SUMMARY:Lunch')
    expect(await calendars.refreshNow()).toBe(false)
    expect(summaries()).toEqual(['Brunch'])
    gate.open()
    await writing.settled()
    expect(stored['/cal/home/lunch.ics']).toContain('SUMMARY:Brunch')
    expect(summaries()).toEqual(['Brunch'])
    expect(told.at(-1)).toEqual({ type: 'calendar' })
    expect(notices).toEqual([])
  })

  it('says where the occurrence now is', async () => {
    const weekly = ['UID:yoga', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, 'SUMMARY:Yoga', 'RRULE:FREQ=WEEKLY;COUNT=3']
    stored = { '/cal/home/yoga.ics': ics(weekly) }
    await calendars.refreshNow()
    const starts = () => calendars.between(soon - HOUR, soon + 30 * 24 * HOUR).map((o) => o.start)
    const before = starts()
    const time = (start, by) => ({ start: new Date(Date.parse(start) + by).toISOString(), end: new Date(Date.parse(start) + by + HOUR).toISOString(), allDay: false })
    for (const [which, back] of [['one', 'one'], ['all', 'all'], ['following', 'all']]) {
      const second = calendars.between(soon + HOUR, soon + 8 * 24 * HOUR)[0]
      const { id } = await writing.change(second.id, time(second.start, HOUR), { which })
      expect(starts()).not.toEqual(before)
      await writing.change(id, time(second.start, 0), { which: back })
      expect(starts()).toEqual(before)
    }
  })

  it('says of each occurrence whether its time can change, as a change to it would be let through', async () => {
    const at = (uid, hours, ...more) => [`UID:${uid}`, `DTSTART:${stamp(soon + hours * HOUR)}`, `DTEND:${stamp(soon + (hours + 1) * HOUR)}`, `SUMMARY:${uid}`, ...more]
    const invited = ['ORGANIZER:mailto:anna@example.com', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:me@example.com']
    stored['/cal/home/flight.ics'] = ics(at('flight', 2, 'X-DISPATCH-FROM-GMAIL:TRUE'))
    stored['/cal/home/open.ics'] = ics(at('open', 4, ...invited, 'X-DISPATCH-GUESTS-MODIFY:TRUE'))
    stored['/cal/home/closed.ics'] = ics(at('closed', 6, ...invited))
    await calendars.refreshNow()
    const shown = calendars.between(soon - HOUR, soon + 24 * HOUR)
    for (const o of shown) expect(o.reschedulable).toBe(reading.event(o.id).mayChange('start'))
    expect(Object.fromEntries(shown.map((o) => [o.summary, o.reschedulable]))).toEqual({ Lunch: true, flight: false, open: true, closed: false })
  })

  it('repeats every month from the 31st on the last day of shorter months', async () => {
    const [home] = sources.writableCalendars()
    await writing.create(home.id, { summary: 'Rent', allDay: true, start: '2027-01-31', end: '2027-02-01', repeat: 'FREQ=MONTHLY' })
    const days = calendars.between(Date.UTC(2027, 0, 1), Date.UTC(2027, 4, 1)).filter((o) => o.summary === 'Rent').map((o) => o.start)
    expect(days).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  })

  it('shows a new event at once by a stand-in', async () => {
    const [home] = sources.writableCalendars()
    const { id, done } = await writing.create(home.id, { summary: 'Dentist', start: new Date(soon + 3 * HOUR).toISOString(), end: new Date(soon + 4 * HOUR).toISOString(), guests: [{ name: '', address: 'bo@example.com' }] })
    expect(summaries()).toEqual(['Lunch', 'Dentist'])
    expect(reading.event(id)).toMatchObject({ summary: 'Dentist', writable: true })
    await writing.change(id, { summary: 'Dentist, later' })
    expect(summaries()).toEqual(['Lunch', 'Dentist, later'])
    gate.open()
    const { uid } = await done
    await writing.settled()
    expect(asked.map((a) => a.slice(0, 2))).toEqual([['create', 'Dentist'], ['update', `/cal/home/${uid}.ics`]])
    expect(mailed).toEqual([{ method: 'REQUEST', summary: 'Dentist' }])
    const made = calendars.between(soon - HOUR, soon + 24 * HOUR).find((o) => o.uid === uid)
    expect(made).toMatchObject({ summary: 'Dentist, later' })
    expect(told.find((e) => e.renamed)).toEqual({ type: 'calendar', renamed: { [id]: made.id } })
    expect(reading.event(id)).toMatchObject({ id: made.id, summary: 'Dentist, later' })
    await writing.change(id, { summary: 'Dentist, at last' })
    await writing.settled()
    expect(asked.at(-1)).toEqual(['update', `/cal/home/${uid}.ics`, expect.anything(), 'Dentist, at last'])
  })

  it('stays made when the fetch after it doesn’t list it yet', async () => {
    cursored = true
    await calendars.refreshNow()
    const [home] = sources.writableCalendars()
    const { done } = await writing.create(home.id, { summary: 'Dentist', start: new Date(soon + 3 * HOUR).toISOString(), end: new Date(soon + 4 * HOUR).toISOString() })
    gate.open()
    const { uid } = await done
    await writing.settled()
    expect(calendars.between(soon - HOUR, soon + 24 * HOUR).map((o) => [o.summary, o.uid])).toEqual([['Lunch', 'lunch'], ['Dentist', uid]])
  })

  it('is kept when a fetch begun before it answers without it', async () => {
    const [home] = sources.writableCalendars()
    let begun
    let open
    slow = { begun: () => begun(), held: new Promise((resolve) => (open = resolve)) }
    const started = new Promise((resolve) => (begun = resolve))
    const fetching = calendars.refresh(home.id)
    await started
    const [shown] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    await writing.change(shown.id, { summary: 'Brunch' })
    await writing.create(home.id, { summary: 'Dentist', start: new Date(soon + 3 * HOUR).toISOString(), end: new Date(soon + 4 * HOUR).toISOString() })
    slow = null
    open()
    const changed = await fetching
    expect(summaries()).toEqual(['Brunch', 'Dentist'])
    expect(changed).toBe(false)
    gate.open()
    await writing.settled()
    expect(summaries()).toEqual(['Brunch', 'Dentist'])
  })

  it('is put to its server with the ETag the change before it left', async () => {
    const [shown] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    await writing.change(shown.id, { summary: 'Brunch' })
    await writing.change(calendars.between(soon - HOUR, soon + 2 * HOUR)[0].id, { summary: 'Dinner' })
    gate.open()
    await writing.settled()
    expect(asked.map((a) => a[2])).toEqual([`"${ics(lunch).length}"`, '"Brunch"'])
    expect(summaries()).toEqual(['Dinner'])
  })

  it('waits with the ETag it was put with while its guests are mailed', async () => {
    let waiting
    const etags = () => copy.data().prepare('SELECT action FROM waiting').all().map((w) => JSON.parse(w.action).resource.etag)
    writing.onWrite({ changed: () => {}, notice: () => {}, mailGuests: async () => void (waiting = etags()) })
    await writing.change(calendars.between(soon - HOUR, soon + 2 * HOUR)[0].id, { summary: 'Brunch' })
    gate.open()
    await writing.settled()
    expect(waiting).toEqual([`"${ics(lunch).length}"`])
  })

  describe('changed again before the copy has it as its server does', () => {
    const dentist = () => calendars.between(soon - HOUR, soon + 24 * HOUR).find((o) => o.summary.startsWith('Dentist'))
    const makeDentist = () => writing.create(sources.writableCalendars()[0].id, { summary: 'Dentist', start: new Date(soon + 3 * HOUR).toISOString(), end: new Date(soon + 4 * HOUR).toISOString() })
    const whileMailing = (change) => {
      let first = true
      writing.onWrite({ changed: (event) => told.push(event), notice: (text) => notices.push(text), mailGuests: async () => void (first && ((first = false), await change())) })
    }
    const whileFetching = (change) => {
      slow = { held: Promise.resolve(), begun: () => ((slow = null), change()) }
    }

    it('goes to a new event while its guests are mailed', async () => {
      whileMailing(() => writing.change(dentist().id, { summary: 'Dentist, later' }))
      const { id } = await makeDentist()
      gate.open()
      await writing.settled()
      expect(notices).toEqual([])
      expect(summaries()).toEqual(['Lunch', 'Dentist, later'])
      expect(reading.event(id)).toMatchObject({ id: dentist().id, summary: 'Dentist, later' })
    })

    it('goes to a new event while it is fetched', async () => {
      whileFetching(() => writing.change(dentist().id, { summary: 'Dentist, later' }))
      const { id } = await makeDentist()
      gate.open()
      await writing.settled()
      expect(notices).toEqual([])
      expect(summaries()).toEqual(['Lunch', 'Dentist, later'])
      expect(reading.event(id)).toMatchObject({ id: dentist().id, summary: 'Dentist, later' })
    })

    it('has the ETag the first change left', async () => {
      const lunchId = calendars.between(soon - HOUR, soon + 2 * HOUR)[0].id
      whileMailing(() => writing.change(lunchId, { summary: 'Dinner' }))
      await writing.change(lunchId, { summary: 'Brunch' })
      gate.open()
      await writing.settled()
      whileFetching(() => writing.change(lunchId, { summary: 'Supper' }))
      await writing.change(lunchId, { summary: 'Tea' })
      await writing.settled()
      expect(asked.slice(1).map((a) => a[2])).toEqual(['"Brunch"', expect.any(String), '"Tea"'])
      expect(summaries()).toEqual(['Supper'])
    })
  })

  describe('an Outlook series, an occurrence each', () => {
    const series = `AAMkAGI2TG93AAA${'x'.repeat(120)}=`
    const occurrence = (n, ...more) => [
      'UID:standup',
      `RECURRENCE-ID:${stamp(soon + n * 2 * HOUR)}`,
      `DTSTART:${stamp(soon + n * 2 * HOUR)}`,
      `DTEND:${stamp(soon + n * 2 * HOUR + HOUR / 4)}`,
      'SUMMARY:Standup',
      'ORGANIZER:mailto:me@example.com',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:me@example.com',
      foldLine(`X-DISPATCH-SERIES:${series}`),
      ...more,
    ]
    const standups = () => calendars.between(soon - HOUR, soon + 14 * 24 * HOUR).filter((o) => o.summary === 'Standup')
    const seed = async (...apart) => {
      for (const n of [1, 2, 3]) stored[`/cal/home/standup-${n}.ics`] = ics(occurrence(n, ...(apart.includes(n) ? ['X-DISPATCH-APART:TRUE'] : [])))
      await calendars.refreshNow()
    }

    it('goes out of the copy at once, all of it', async () => {
      await seed()
      expect(summaries()).toEqual(['Lunch', 'Standup', 'Standup', 'Standup'])
      await writing.remove(standups()[1].id, { which: 'all' })
      expect(summaries()).toEqual(['Lunch'])
    })

    it.each(['all', 'following'])('is made to repeat differently, for %s', async (which) => {
      await seed()
      await writing.change(standups()[1].id, { repeat: 'FREQ=DAILY;COUNT=5' }, { which })
      expect(standups()).toHaveLength(3)
    })

    it('moves its other occurrences when it becomes all-day', async () => {
      await seed()
      const day = new Date(standups()[1].start).toISOString().slice(0, 10)
      await writing.change(standups()[1].id, { allDay: true, start: day, end: new Date(Date.parse(day) + 24 * HOUR).toISOString().slice(0, 10) }, { which: 'all' })
      expect(standups().map((o) => o.allDay)).toEqual([true, true, true])
    })

    it('is told apart in the copy once one occurrence changed alone', async () => {
      await seed()
      await writing.change(standups()[1].id, { summary: 'Standup, later' }, { which: 'one' })
      await writing.respond(standups()[0].id, 'accepted', { which: 'all' })
      gate.open()
      await writing.settled()
      expect(asked.filter((a) => a[0] === 'respond').map((a) => a[1])).toEqual(['/cal/home/standup-1.ics', '/cal/home/standup-2.ics'])
    })
  })
})

describe('moving an event to another calendar', () => {
  const into = async () => {
    work = true
    await calendars.refreshNow()
    return sources.writableCalendars().find((c) => c.name === 'Work').id
  }
  const shownIn = () => calendars.between(soon - HOUR, soon + 24 * HOUR).map((o) => [o.summary, o.calendar])

  it('moves it whole where its server moves events', async () => {
    sources.sourceOf('queued').move = async (owner, calendar, resource, to) => {
      await answer(['move', resource.href, to.remote])
      stored[resource.href.replace(calendar.remote, to.remote)] = stored[resource.href]
      delete stored[resource.href]
    }
    const workId = await into()
    const [lunch] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    const { done } = await writing.move(lunch.id, workId)
    expect(shownIn()).toEqual([['Lunch', workId]])
    const [moved] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    expect(told).toContainEqual({ type: 'calendar', renamed: { [lunch.id]: moved.id } })
    gate.open()
    await done
    await writing.settled()
    expect(asked).toEqual([['move', '/cal/home/lunch.ics', '/cal/work/']])
    expect(Object.keys(stored)).toEqual(['/cal/work/lunch.ics'])
    expect(shownIn()).toEqual([['Lunch', workId]])
    expect(mailed).toEqual([])
  })

  it('is in its own calendar alone when its server refuses the move', async () => {
    cursored = true
    sources.sourceOf('queued').move = (owner, calendar, resource, to) => answer(['move', resource.href, to.remote])
    const workId = await into()
    const [lunch] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    refuse = 'Not allowed'
    const { done } = await writing.move(lunch.id, workId)
    const [moved] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    gate.open()
    await expect(done).rejects.toThrow('Not allowed')
    await writing.settled()
    expect(shownIn()).toEqual([['Lunch', lunch.calendar]])
    expect(told).toContainEqual({ type: 'calendar', renamed: { [moved.id]: lunch.id } })
  })

  it('makes it in the other calendar, then deletes it from its own', async () => {
    stored = { '/cal/home/gym.ics': ics(['UID:gym', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, 'SUMMARY:Gym', 'URL:mid:gym-booking@test']) }
    const workId = await into()
    const queued = sources.sourceOf('queued')
    const create = queued.create
    const drafts = []
    queued.create = (owner, calendar, draft, options) => (drafts.push(draft), create(owner, calendar, draft, options))
    const [gym] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    const { done, id } = await writing.move(gym.id, workId).finally(() => (queued.create = create))
    expect(reading.event(gym.id)?.calendar).toBe(workId)
    expect(id).toBe(calendars.between(soon - HOUR, soon + 2 * HOUR)[0].id)
    expect(asked).toEqual([['create', 'Gym']])
    expect(shownIn()).toEqual([['Gym', workId]])
    const [standIn] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    expect(told).toContainEqual({ type: 'calendar', renamed: { [gym.id]: standIn.id } })
    expect(drafts).toEqual([expect.objectContaining({ summary: 'Gym', mail: { messageId: '<gym-booking@test>', subject: null } })])
    gate.open()
    await done
    await writing.settled()
    expect(asked).toEqual([['create', 'Gym'], ['remove', '/cal/home/gym.ics']])
    expect(Object.keys(stored)).toEqual([expect.stringMatching(/^\/cal\/work\//)])
    expect(shownIn()).toEqual([['Gym', workId]])
  })

  it('comes back in its own calendar when the other won’t make it', async () => {
    stored = { '/cal/home/gym.ics': ics(['UID:gym', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, 'SUMMARY:Gym']) }
    const workId = await into()
    const [gym] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    refuse = 'No room'
    const { done } = await writing.move(gym.id, workId)
    gate.open()
    await expect(done).rejects.toThrow('No room')
    await writing.settled()
    expect(asked).toEqual([['create', 'Gym']])
    expect(shownIn()).toEqual([['Gym', gym.calendar]])
  })

  it('deletes it as the change before the move left it', async () => {
    stored = { '/cal/home/gym.ics': ics(['UID:gym', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, 'SUMMARY:Gym']) }
    const workId = await into()
    const queued = sources.sourceOf('queued')
    const remove = queued.remove
    const etags = []
    queued.remove = (owner, calendar, resource, options) => (etags.push(resource.etag), remove(owner, calendar, resource, options))
    const [gym] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    await writing.change(gym.id, { summary: 'Climbing' })
    const { done } = await writing.move(gym.id, workId)
    gate.open()
    await done.finally(() => (queued.remove = remove))
    expect(etags).toEqual(['"Climbing"'])
  })

  describe('while the other can’t be reached', () => {
    const movedOffline = async () => {
      stored = { '/cal/home/gym.ics': ics(['UID:gym', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, 'SUMMARY:Gym']) }
      const workId = await into()
      const [gym] = calendars.between(soon - HOUR, soon + 2 * HOUR)
      away = true
      gate.open()
      await writing.move(gym.id, workId)
      await writing.settled()
      away = false
      return { from: gym.calendar, to: workId }
    }
    const afterRestart = async () => {
      copy.close()
      vi.resetModules()
      const { setPlatform } = await import('../platform.ts')
      setPlatform(platform)
      const [freshSources, freshCopy, freshWriting, freshCalendars] = await Promise.all([import('./sources.ts'), import('./copy.ts'), import('./writing.ts'), import('./calendars.ts')])
      const { of, ...source } = sources.sourceOf('queued')
      freshSources.addSource('queued', of, source)
      freshCopy.open(dir)
      return {
        flush: async (id) => {
          await freshWriting.flush(id)
          await freshWriting.settled()
        },
        shown: () => freshCalendars.between(soon - HOUR, soon + 24 * HOUR).map((o) => [o.summary, o.calendar]),
        close: freshCopy.close,
      }
    }

    it('deletes it from its own after Dispatch was quit', async () => {
      const { to } = await movedOffline()
      const again = await afterRestart()
      await again.flush(to)
      expect(asked.slice(1)).toEqual([['create', 'Gym'], ['remove', '/cal/home/gym.ics']])
      expect(Object.keys(stored)).toEqual([expect.stringMatching(/^\/cal\/work\//)])
      expect(again.shown()).toEqual([['Gym', to]])
      again.close()
    })

    it('comes back when it is refused after Dispatch was quit', async () => {
      const { from, to } = await movedOffline()
      const again = await afterRestart()
      expect(again.shown()).toEqual([['Gym', to]])
      refuse = 'No room'
      await again.flush(to)
      expect(again.shown()).toEqual([['Gym', from]])
      again.close()
    })
  })

  it('refuses one with guests where its server moves none', async () => {
    const workId = await into()
    const [lunch] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    expect(() => writing.mayMove(lunch.id, workId)).toThrow(expect.objectContaining({ status: 409, message: expect.stringMatching(/^An event with guests or repeats moves only between calendars of one Google account\./) }))
    await expect(writing.move(lunch.id, workId)).rejects.toMatchObject({ status: 409 })
    expect(asked).toEqual([])
    expect(shownIn()).toEqual([['Lunch', expect.not.stringMatching(workId)]])
  })
})

describe('an answer to an invitation', () => {
  it('is given once its server took it, and waits while it is away', async () => {
    stored = { '/cal/home/offsite.ics': ics(['UID:offsite', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, 'SUMMARY:Offsite', 'ORGANIZER:mailto:anna@example.com', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:me@example.com']) }
    await calendars.refreshNow()
    const [shown] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    const took = (await writing.respond(shown.id, 'accepted')).given()
    gate.open()
    await took
    expect(asked).toEqual([['respond', '/cal/home/offsite.ics', 'accepted']])
    refuse = 'The Id is invalid.'
    await expect((await writing.respond(shown.id, 'declined')).given()).rejects.toThrow('The Id is invalid.')
    refuse = null
    away = true
    await (await writing.respond(shown.id, 'tentative')).given()
    expect(reading.event(shown.id)?.answer).toBe('tentative')
    away = false
    await flush(sources.writableCalendars()[0].id)
  })
})

describe('a change its server refuses', () => {
  it('comes back as the server has it, with one notice', async () => {
    refuse = 'Gone at the server'
    const [shown] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    const { done } = await writing.remove(shown.id)
    expect(summaries()).toEqual([])
    gate.open()
    await expect(done).rejects.toThrow('Gone at the server')
    await writing.settled()
    expect(summaries()).toEqual(['Lunch'])
    expect(notices).toEqual([{ text: 'me@example.com refused: Delete “Lunch” (Gone at the server).', alert: true }])
    expect(mailed).toEqual([])
  })

  it('comes back by a later fetch when the one after the refusal fails', async () => {
    cursored = true
    await calendars.refreshNow()
    refuse = 'Gone at the server'
    unfetched = true
    const [shown] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    const { done } = await writing.remove(shown.id)
    gate.open()
    await expect(done).rejects.toThrow('Gone at the server')
    await writing.settled()
    expect(summaries()).toEqual([])
    unfetched = false
    await calendars.refreshNow()
    expect(summaries()).toEqual(['Lunch'])
  })

  it('takes what waited to change an event it would not make with it', async () => {
    refuse = 'No room'
    const [home] = sources.writableCalendars()
    const { id } = await writing.create(home.id, { summary: 'Dentist', start: new Date(soon + 3 * HOUR).toISOString(), end: new Date(soon + 4 * HOUR).toISOString() })
    const { done } = await writing.change(id, { summary: 'Dentist, later' })
    gate.open()
    await expect(done).rejects.toThrow('No room')
    await writing.settled()
    expect(asked).toEqual([['create', 'Dentist']])
    expect(summaries()).toEqual(['Lunch'])
    expect(notices).toHaveLength(1)
  })
})

describe('a change its server can’t be reached for', () => {
  it('waits while its server is away and is done once it answers', async () => {
    away = true
    gate.open()
    const [shown] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    await writing.change(shown.id, { summary: 'Brunch' })
    await writing.settled()
    await writing.change(calendars.between(soon - HOUR, soon + 2 * HOUR)[0].id, { summary: 'Dinner' })
    await writing.settled()
    expect(notices).toEqual([{ text: 'me@example.com is offline. Your changes wait until it’s back.', alert: undefined }])
    expect(asked).toHaveLength(1)
    copy.close()
    copy.open(dir)
    expect(summaries()).toEqual(['Dinner'])
    away = false
    await flush(sources.writableCalendars()[0].id)
    await writing.settled()
    expect(asked.slice(1).map((a) => a[3])).toEqual(['Brunch', 'Dinner'])
    expect(summaries()).toEqual(['Dinner'])
    expect(notices.at(-1).text).toBe('me@example.com is back.')
  })

  it('makes the same continuation of a series each time it is tried', async () => {
    stored['/cal/home/standup.ics'] = ics(['UID:standup', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, 'SUMMARY:Standup', 'RRULE:FREQ=DAILY'])
    await calendars.refreshNow()
    const queued = sources.sourceOf('queued')
    const update = queued.update
    const uids = []
    queued.update = (owner, calendar, resource, patch, options) => (uids.push(options.uid), update(owner, calendar, resource, patch))
    away = true
    gate.open()
    const later = calendars.between(soon + 40 * HOUR, soon + 60 * HOUR).find((o) => o.summary === 'Standup')
    await writing.change(later.id, { summary: 'Check-in' }, { which: 'following' })
    await writing.settled()
    away = false
    await flush(later.calendar)
    queued.update = update
    expect(uids).toEqual([expect.stringMatching(/@dispatch$/), uids[0]])
  })
})
