import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Task, TaskList } from '../api'
import { setLanguage } from '../i18n'
import { dueCount, dueText, groupsOf, late, listFor, listName, matches, reordered, repeatText, tasksByMail, tasksOnDay, withOrder } from './tasks'
import { clock } from '../times'

// Thursday 22 October 2026, 13:00 in Berlin.
const now = new Date(2026, 9, 22, 13)
const local: TaskList = { id: 'local', source: 'local', kind: 'local', name: 'On this Mac', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null }
const work: TaskList = { id: 'work', source: 'a1', kind: 'caldav', name: 'Reminders', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null }
let n = 0
const task = (title: string, fields: Partial<Task> = {}): Task => ({ id: title, list: 'local', title, notes: '', due: null, remind: null, repeat: null, important: false, done: null, parent: null, created: `2026-10-01T00:00:${String(n++).padStart(2, '0')}.000Z`, attachments: [], mail: null, ...fields })
const titles = (groups: ReturnType<typeof groupsOf>) => groups.map((g) => [g.label, g.tasks.map((t) => t.title), (g.done ?? []).map((t) => t.title)])

const tasks = [
  task('Estimate', { due: '2026-10-20' }),
  task('Call at ten', { due: new Date(2026, 9, 22, 10).toISOString() }),
  task('Call at four', { due: new Date(2026, 9, 22, 16).toISOString() }),
  task('Passport', { due: '2026-10-22' }),
  task('Slides', { due: '2026-10-23', list: 'work' }),
  task('Demo', { parent: 'Slides', due: '2026-10-22' }),
  task('Plants', { due: '2026-10-26' }),
  task('Domain', { due: '2026-11-09' }),
  task('Notes'),
  task('Backup', { done: new Date(2026, 9, 22, 9).toISOString() }),
  task('Old', { done: '2026-10-01T09:00:00.000Z' }),
]

describe('finding a task', () => {
  it('takes every word, as search folds them: ß as ss, accents off', () => {
    const t = task('Straße prüfen', { notes: 'Ærø Fähre' })
    expect(matches(t, 'STRASSE pruefen')).toBe(true)
    expect(matches(t, 'prufen aero')).toBe(true)
    expect(matches(t, 'strasse bus')).toBe(false)
  })
})

describe('groupsOf', () => {
  it('shows today what is overdue, then what is due today, timed first, with those done today folded', () => {
    expect(titles(groupsOf('today', tasks, [local, work], now))).toEqual([
      ['Overdue', ['Estimate', 'Call at ten'], []],
      ['Today', ['Call at four', 'Passport'], ['Backup']],
    ])
  })

  it('shows what is upcoming by day for a week, then by month, and leaves out steps', () => {
    expect(titles(groupsOf('upcoming', tasks, [local, work], now)).map(([label, list]) => [label, list])).toEqual([
      ['Tomorrow', ['Slides']],
      ['Monday', ['Plants']],
      ['November', ['Domain']],
    ])
  })

  it('shows tasks without a day, and each list with those done at its foot', () => {
    expect(titles(groupsOf('anytime', tasks, [local, work], now))).toEqual([['No day', ['Notes'], []]])
    expect(titles(groupsOf('lists', tasks, [work, local], now)).map(([label, list, done]) => [label, list.length, done])).toEqual([
      ['Reminders', 1, []],
      ['On this Mac', 7, ['Backup', 'Old']],
    ])
  })
})

describe('a task’s day', () => {
  it('says when a task is due as a row says it', () => {
    expect(dueText('2026-10-22', now)).toBe('Today')
    const four = new Date(2026, 9, 22, 16)
    expect(dueText(four.toISOString(), now)).toBe(clock(four))
    expect(dueText(four.toISOString(), now, { full: true })).toBe(`Today, ${clock(four)}`)
    expect(dueText('2026-10-23', now)).toBe('Tomorrow')
    expect(dueText('2026-10-26', now)).toBe('Monday')
    expect(dueText('2026-10-20', now)).toBe(new Date(2026, 9, 20).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))
  })

  it('is late once its day or its time has passed', () => {
    expect(late(tasks[0], now)).toBe(true)
    expect(late(tasks[1], now)).toBe(true)
    expect(late(tasks[2], now)).toBe(false)
    expect(late(tasks[3], now)).toBe(false)
  })

  it('counts what is due today or overdue, for the sidebar', () => {
    expect(dueCount(tasks, now)).toBe(4)
  })

  it('counts no step, even one whose task is not there, as the morning’s notification counts none', () => {
    expect(dueCount([...tasks, task('Receipt', { parent: 'Done long ago', due: '2026-10-21' })], now)).toBe(4)
  })
})

describe('a day in the calendar', () => {
  it('shows what is due that day, and what is overdue on today rather than the day gone', () => {
    const titlesOn = (day: Date) => tasksOnDay(tasks, day, now).map((t) => t.title)
    expect(titlesOn(new Date(2026, 9, 22))).toEqual(['Estimate', 'Call at ten', 'Call at four', 'Passport'])
    expect(titlesOn(new Date(2026, 9, 20))).toEqual([])
    expect(titlesOn(new Date(2026, 9, 23))).toEqual(['Slides'])
  })
})

describe('lists and mail', () => {
  it('puts a task from mail in its account’s list, else the one last used, else the first', () => {
    expect(listFor([local, work], { accountId: 'a1' })).toBe(work)
    expect(listFor([local, work], { accountId: 'a2', last: 'work' })).toBe(work)
    expect(listFor([local, work], {})).toBe(local)
  })

  it('finds a conversation’s open task by the Message-ID it came from', () => {
    const mail = { messageId: '<q4@acme.de>', accountId: 'a1', subject: 'Q4', from: null, date: null }
    const found = tasksByMail([task('Done one', { mail, done: '2026-10-21T09:00:00.000Z' }), task('Open one', { mail })])
    expect(found.get('<q4@acme.de>')?.title).toBe('Open one')
  })
})

describe('order', () => {
  const list = ['Milk', 'Bread', 'Eggs', 'Coffee'].map((title) => task(title))
  it('moves a task by a place, or to another’s place, giving the tasks between in their new order', () => {
    expect(reordered(list, 'Milk', { by: 1 }, 'lists')).toEqual(['Bread', 'Milk'])
    expect(reordered(list, 'Milk', { to: 'Eggs' }, 'lists')).toEqual(['Bread', 'Eggs', 'Milk'])
    expect(reordered(list, 'Coffee', { to: 'Bread' }, 'lists')).toEqual(['Coffee', 'Bread', 'Eggs'])
    expect(reordered(list, 'Milk', { by: -1 }, 'lists')).toBeNull()
  })

  it('moves one only among tasks of its own day where tasks go by their day', () => {
    const today = [task('A', { due: '2026-10-22' }), task('B', { due: '2026-10-22' }), task('C', { due: '2026-10-23' })]
    expect(reordered(today, 'A', { by: 1 }, 'upcoming')).toEqual(['B', 'A'])
    expect(reordered(today, 'B', { by: 1 }, 'upcoming')).toBeNull()
    expect(reordered(today, 'B', { by: 1 }, 'lists')).toEqual(['C', 'B'])
  })

  it('gives every task a place, those never put in order after, and the tasks moved theirs among themselves', () => {
    const placed = withOrder([task('X', { position: 1 }), ...list], ['Coffee', 'Bread'])
    expect(placed.toSorted((a, b) => a.position! - b.position!).map((t) => t.title)).toEqual(['X', 'Milk', 'Coffee', 'Eggs', 'Bread'])
  })
})

describe('lists on this Mac', () => {
  it('name the first “On this Mac” until it has another name, and the others by theirs', () => {
    expect(listName(local, [])).toBe('On this Mac')
    expect(listName({ ...local, name: 'Home' }, [])).toBe('Home')
    expect(listName({ ...local, id: 'local:2', name: 'Errands' }, [])).toBe('Errands')
  })
})

describe('lists on Windows and Linux', () => {
  // The first list keeps its stored name, “On this Mac”; only how it is shown follows the system.
  it('are on this computer, in English and German', async () => {
    vi.resetModules()
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
    try {
      const tasks = await import('./tasks')
      const i18n = await import('../i18n')
      expect(tasks.listName(local, [])).toBe('On this computer')
      i18n.setLanguage('de')
      expect(tasks.listName(local, [])).toBe('Auf diesem Computer')
      i18n.setLanguage('en')
    } finally {
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
      vi.resetModules()
    }
  })
})

describe('repeatText', () => {
  afterEach(() => setLanguage('en'))
  const cases: [string, string, string][] = [
    ['FREQ=DAILY', 'Every day', 'Jeden Tag'],
    ['FREQ=WEEKLY;INTERVAL=2', 'Every 2 weeks', 'Alle 2 Wochen'],
    ['FREQ=WEEKLY;BYDAY=MO,WE,FR', 'Every Mon, Wed, Fri', 'Jeden Mo, Mi, Fr'],
    ['FREQ=WEEKLY;BYDAY=TU', 'Every Tuesday', 'Jeden Dienstag'],
    ['FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH', 'Every 2 weeks on Mon, Thu', 'Alle 2 Wochen am Mo, Do'],
    ['FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=20', 'Every weekday, 20 times', 'Jeden Werktag, 20-mal'],
    ['FREQ=DAILY;COUNT=1', 'Every day, once', 'Jeden Tag, einmal'],
    ['FREQ=WEEKLY;BYDAY=FR,MO,TU,WE,TH', 'Every weekday', 'Jeden Werktag'],
    ['FREQ=MONTHLY;BYMONTHDAY=-1', 'Every month on the last day', 'Jeden Monat am letzten Tag'],
    ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;BYSETPOS=-1', 'Every month on the last day', 'Jeden Monat am letzten Tag'],
    // What a task due on the 29th or 30th repeats by once ticked off (anchored in server/tasks/tasks.ts), said as it was before.
    ['FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1', 'Every month', 'Jeden Monat'],
    ['FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=28,29;BYSETPOS=-1', 'Every 2 months', 'Alle 2 Monate'],
    ['FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1', 'Every year', 'Jedes Jahr'],
    ['FREQ=MONTHLY;BYMONTHDAY=15', 'Every month on the 15th', 'Jeden Monat am 15.'],
    ['FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1,22', 'Every 3 months on the 1st, 22nd', 'Alle 3 Monate am 1., 22.'],
    ['FREQ=MONTHLY;BYDAY=1MO', 'Every month on the 1st Monday', 'Jeden Monat am 1. Montag'],
    ['FREQ=MONTHLY;BYDAY=MO;BYSETPOS=2', 'Every month on the 2nd Monday', 'Jeden Monat am 2. Montag'],
    ['FREQ=MONTHLY;BYDAY=-1FR', 'Every month on the last Friday', 'Jeden Monat am letzten Freitag'],
    ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 'Every month on the last weekday', 'Jeden Monat am letzten Werktag'],
    ['FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15', 'Every year on March 15', 'Jedes Jahr am 15. März'],
    ['FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', 'Every year in November on the 4th Thursday', 'Jedes Jahr im November am 4. Donnerstag'],
    ['FREQ=WEEKLY;UNTIL=20261231T225959Z', 'Every week, until Dec 31', 'Jede Woche, bis 31. Dez.'],
    ['FREQ=DAILY;UNTIL=20270115', 'Every day, until Jan 15, 2027', 'Jeden Tag, bis 15. Jan. 2027'],
  ]
  it.each(cases)('says %s in full, in English and German', (rule, english, german) => {
    expect(repeatText(rule, now)).toBe(english)
    setLanguage('de')
    expect(repeatText(rule, now)).toBe(german)
  })
})
