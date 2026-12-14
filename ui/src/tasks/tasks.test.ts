import { describe, expect, it, vi } from 'vitest'
import { dueText, groupsOf, listFor, listName, matches, remindTimes, reordered, snoozes, tasksByMail, tasksOnDay, withOrder } from './tasks'
import { clock } from '../times'
import { Task, TaskList, type TaskFields } from '../../../server/api/tasks.ts'
import type { Account } from '../../../server/api/accounts.ts'

const now = new Date(2026, 9, 22, 13)
const local = new TaskList({ id: 'local', source: 'local', kind: 'local', name: 'Tasks', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null })
const work = new TaskList({ id: 'work', source: 'a1', kind: 'caldav', name: 'Reminders', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null })
let n = 0
const task = (title: string, fields: Partial<TaskFields> = {}) => new Task({ id: title, list: 'local', title, notes: '', due: null, remind: null, repeat: null, important: false, done: null, parent: null, created: `2026-10-01T00:00:${String(n++).padStart(2, '0')}.000Z`, attachments: [], mail: null, ...fields })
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
    expect(matches(t, 'STRASSE pruefen', [])).toBe(true)
    expect(matches(t, 'prufen aero', [])).toBe(true)
    expect(matches(t, 'strasse bus', [])).toBe(false)
  })

  it('reads a search’s terms, in: as the list', () => {
    const lists = [local.with({ id: 'l1', name: 'Errands' })]
    const t = task('Straße prüfen', { list: 'l1' })
    expect(['in:errands is:open', 'title:strasse', '-is:done'].map((q) => matches(t, q, lists))).toEqual([true, true, true])
    expect(['in:work', 'is:done', 'from:anna'].map((q) => matches(t, q, lists))).toEqual([false, false, false])
  })
})

describe('groupsOf', () => {
  it('shows today what is overdue and due today', () => {
    expect(titles(groupsOf('today', tasks, [local, work], now))).toEqual([
      ['Overdue', ['Estimate', 'Call at ten'], []],
      ['Today', ['Call at four', 'Passport'], ['Backup']],
    ])
  })

  it('shows what is upcoming by day, then by month', () => {
    expect(titles(groupsOf('upcoming', tasks, [local, work], now)).map(([label, list]) => [label, list])).toEqual([
      ['Tomorrow', ['Slides']],
      ['Monday', ['Plants']],
      ['November', ['Domain']],
    ])
  })

  it('shows tasks without a day, and each list with those done', () => {
    expect(titles(groupsOf('anytime', tasks, [local, work], now))).toEqual([['No day', ['Notes'], []]])
    expect(titles(groupsOf('lists', tasks, [work, local], now)).map(([label, list, done]) => [label, list.length, done])).toEqual([
      ['Reminders', 1, []],
      ['Tasks', 7, ['Backup', 'Old']],
    ])
  })
})

describe('a task’s day', () => {
  it('says when a task is due', () => {
    expect(dueText('2026-10-22', now)).toBe('Today')
    const four = new Date(2026, 9, 22, 16)
    expect(dueText(four.toISOString(), now)).toBe(`Today, ${clock(four)}`)
    expect(dueText('2026-10-23', now)).toBe('Tomorrow')
    expect(dueText('2026-10-26', now)).toBe('Monday')
    expect(dueText('2026-10-20', now)).toBe(new Date(2026, 9, 20).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))
  })

  it('is late once its day or its time has passed', () => {
    expect(tasks[0].isLate(now)).toBe(true)
    expect(tasks[1].isLate(now)).toBe(true)
    expect(tasks[2].isLate(now)).toBe(false)
    expect(tasks[3].isLate(now)).toBe(false)
  })

  it('counts what is due today or overdue, for the sidebar', () => {
    expect(Task.dueBy(tasks, now)).toHaveLength(4)
  })

  it('counts no step', () => {
    expect(Task.dueBy([...tasks, task('Receipt', { parent: 'Done long ago', due: '2026-10-21' })], now)).toHaveLength(4)
  })
})

describe('a day in the calendar', () => {
  it('shows what is due that day, overdue only on today', () => {
    const titlesOn = (day: Date) => tasksOnDay(tasks, day, now).map((t) => t.title)
    expect(titlesOn(new Date(2026, 9, 22))).toEqual(['Estimate', 'Call at ten', 'Call at four', 'Passport'])
    expect(titlesOn(new Date(2026, 9, 20))).toEqual([])
    expect(titlesOn(new Date(2026, 9, 23))).toEqual(['Slides'])
  })
})

describe('lists and mail', () => {
  it('puts a task from mail in its account’s list', () => {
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

describe('moving tasks to a list', () => {
  it('takes them into a list shown that takes changes, without a step among them', () => {
    expect(work.canMoveInto([task('Estimate')])).toBe(true)
    expect(local.canMoveInto([task('Estimate')])).toBe(false)
    expect(work.with({ hidden: true }).canMoveInto([task('Estimate')])).toBe(false)
    expect(work.with({ writable: false }).canMoveInto([task('Estimate')])).toBe(false)
    expect(work.canMoveInto([task('Estimate'), task('Demo', { parent: 'Slides' })])).toBe(false)
  })
})

describe('order', () => {
  const list = ['Milk', 'Bread', 'Eggs', 'Coffee'].map((title) => task(title))
  it('moves a task by a place', () => {
    expect(reordered(list, 'Milk', { by: 1 }, 'lists')).toEqual(['Bread', 'Milk'])
    expect(reordered(list, 'Milk', { to: 'Eggs' }, 'lists')).toEqual(['Bread', 'Eggs', 'Milk'])
    expect(reordered(list, 'Coffee', { to: 'Bread' }, 'lists')).toEqual(['Coffee', 'Bread', 'Eggs'])
    expect(reordered(list, 'Milk', { by: -1 }, 'lists')).toBeNull()
  })

  it('moves one only among tasks of its own day', () => {
    const today = [task('A', { due: '2026-10-22' }), task('B', { due: '2026-10-22' }), task('C', { due: '2026-10-23' })]
    expect(reordered(today, 'A', { by: 1 }, 'upcoming')).toEqual(['B', 'A'])
    expect(reordered(today, 'B', { by: 1 }, 'upcoming')).toBeNull()
    expect(reordered(today, 'B', { by: 1 }, 'lists')).toEqual(['C', 'B'])
  })

  it('gives every task a place', () => {
    const placed = withOrder([task('X', { position: 1 }), ...list], ['Coffee', 'Bread'])
    expect(placed.toSorted((a, b) => a.position! - b.position!).map((t) => t.title)).toEqual(['X', 'Milk', 'Coffee', 'Eggs', 'Bread'])
  })
})

describe('accounts’ lists', () => {
  it('are named by the account’s name, else its address', () => {
    const gmail = local.with({ id: 'a1:list', source: 'a1', kind: 'google', name: 'My Tasks' })
    const me = { id: 'a1', email: 'me@gmail.com' } as Account
    expect(listName(gmail, [me])).toBe('me@gmail.com · My Tasks')
    expect(listName(gmail, [{ ...me, label: 'Private' }])).toBe('Private · My Tasks')
  })
})

describe('lists on this Mac', () => {
  it('are named after this Mac, as other lists after their account', () => {
    expect(listName(local, [])).toBe('On this Mac · Tasks')
    expect(listName(local.with({ name: 'Home' }), [])).toBe('On this Mac · Home')
    expect(listName(local.with({ id: 'local:2', name: 'Errands' }), [])).toBe('On this Mac · Errands')
  })
})

describe('lists on Windows and Linux', () => {
  it('are on this computer, in English and German', async () => {
    vi.resetModules()
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
    try {
      const tasks = await import('./tasks')
      const i18n = await import('../i18n')
      expect(tasks.listName(local, [])).toBe('On this computer · Tasks')
      i18n.setLanguage('de')
      expect(tasks.listName(local, [])).toBe('Auf diesem Computer · Aufgaben')
      i18n.setLanguage('en')
    } finally {
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
      vi.resetModules()
    }
  })
})

describe('quick choices', () => {
  const labels = (choices: { label: string }[]) => choices.map((c) => c.label)

  it('offer the weekend from Monday to Thursday, as snoozing does', () => {
    expect(labels(snoozes(now))).toContain('This weekend')
    expect(labels(snoozes(new Date(2026, 9, 24, 9)))).toEqual(['Today', 'Tomorrow', 'Next week'])
  })

  it('remind in the morning snoozing wakes at, and this evening until four', () => {
    const due = task('Passport', { due: '2026-10-26' })
    expect(remindTimes(due, now).map((c) => [c.label, c.remind])).toEqual([
      ['That morning', new Date(2026, 9, 26, 8).toISOString()],
      ['This evening', new Date(2026, 9, 22, 18).toISOString()],
      ['Tomorrow morning', new Date(2026, 9, 23, 8).toISOString()],
      ['No reminder', null],
    ])
    expect(labels(remindTimes(due, new Date(2026, 9, 22, 16)))).not.toContain('This evening')
  })
})

