import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { calendarOf } from '../calendar/ical.ts'
import { midOf } from '../text/addresses.ts'
import * as tasks from './tasks.ts'
import { changeTodo, newTodo, readTodo } from './todos.ts'
import { here } from '../text/system.ts'
import { setLanguage } from '../text/words.ts'
import * as db from './db.ts'
import * as reading from './reading.ts'
import * as when from './when.ts'

const nextDue = (due, rule, now) => when.nextRepeat(due, rule, now)?.due ?? null
import * as tasksFiles from './files.ts'

let dir
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dispatch-tasks-'))
  db.open(dir)
})
afterEach(() => (db.close(), setLanguage('en')))

const titles = (list) => list.map((t) => t.title)

describe('the list on this Mac', () => {
  it('is there from the start, in a file only the user can read', () => {
    expect(reading.lists()).toEqual([{ id: 'local', source: 'local', kind: 'local', name: 'Tasks', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null, waiting: false }])
    if (process.platform !== 'win32') expect(statSync(join(dir, 'tasks.db')).mode & 0o777).toBe(0o600)
  })

  it('makes a task with what it is given', async () => {
    const made = await tasks.create('local', { title: '  Make the passport appointment ', due: '2026-10-22', important: true })
    expect(made).toMatchObject({ list: 'local', title: 'Make the passport appointment', notes: '', due: '2026-10-22', important: true, done: null, parent: null, mail: null })
    db.close()
    db.open(dir)
    expect(reading.all()).toEqual([made])
  })

  it('finds tasks by a search, in their list too', async () => {
    const passport = await tasks.create('local', { title: 'Renew the passport' })
    await tasks.create('local', { title: 'Buy milk' })
    expect(reading.search('passport').map((t) => t.id)).toEqual([passport.id])
    expect(reading.search('in:Tasks milk').map((t) => t.title)).toEqual(['Buy milk'])
    expect(reading.search('is:done')).toEqual([])
  })

  it('leaves out of a search the tasks of the sources and the mail of the accounts asked', async () => {
    await tasks.create('local', { title: 'Renew the passport' })
    const fromMail = await tasks.create('local', { title: 'Answer about the passport' }, { mail: { messageId: '<p@x>', accountId: 'work', subject: 'Passport', from: 'Anna', date: null } })
    expect(reading.search('passport', new Date(), { except: ['work'] }).map((t) => t.title)).toEqual(['Renew the passport'])
    expect(reading.search('passport', new Date(), { except: ['local'] })).toEqual([])
    expect(reading.search('passport').map((t) => t.id)).toContain(fromMail.id)
  })

  it('keeps the tasks and the changes waiting for a server in a file of the first version', async () => {
    const made = await tasks.create('local', { title: 'Renew the passport' })
    db.close()
    const old = new DatabaseSync(join(dir, 'tasks.db'))
    old.exec(`DROP TRIGGER files_gone; DROP TABLE files; DROP TABLE positions; DROP TABLE typed; ALTER TABLE tasks DROP COLUMN assigned;
      ALTER TABLE links DROP COLUMN address; ALTER TABLE lists DROP COLUMN stamp; ALTER TABLE lists DROP COLUMN own_name; ALTER TABLE lists DROP COLUMN own_color; INSERT INTO waiting (source, list, action) VALUES ('account', 'list', '{}'); PRAGMA user_version = 1`)
    old.close()
    db.open(dir)
    expect(reading.all()).toEqual([made])
    expect(db.data().prepare('SELECT count(*) AS n FROM waiting').get().n).toBe(1)
    expect(db.data().prepare('PRAGMA table_info(tasks)').all().map((c) => c.name)).toContain('assigned')
  })

  it('keeps the address of whom a task’s mail is from, and opens a store made without it', async () => {
    const mail = { messageId: '<offsite@acme.de>', accountId: 'a1', subject: 'Offsite', from: 'Anna Weber', address: 'anna@acme.de', date: null }
    const made = await tasks.create('local', { title: 'Book the room' }, { mail })
    expect(reading.all().find((t) => t.id === made.id).mail).toEqual(mail)
    db.close()
    const old = new DatabaseSync(join(dir, 'tasks.db'))
    old.exec('ALTER TABLE links DROP COLUMN address; ALTER TABLE lists DROP COLUMN stamp; ALTER TABLE lists DROP COLUMN own_name; ALTER TABLE lists DROP COLUMN own_color; PRAGMA user_version = 2')
    old.close()
    db.open(dir)
    expect(reading.all().find((t) => t.id === made.id).mail).toEqual({ ...mail, address: null })
  })

  it('is not made again from a newer Dispatch’s file', async () => {
    await tasks.create('local', { title: 'Renew the passport' })
    db.close()
    const newer = new DatabaseSync(join(dir, 'tasks.db'))
    newer.exec('PRAGMA user_version = 99')
    newer.close()
    expect(() => db.open(dir)).toThrow('The tasks were saved by a newer Dispatch.')
    const kept = new DatabaseSync(join(dir, 'tasks.db'))
    expect(kept.prepare('SELECT title FROM tasks').get().title).toBe('Renew the passport')
    kept.close()
  })

  it('keeps a due time as an instant', async () => {
    const made = await tasks.create('local', { title: 'Call Anna', due: '2026-10-23T10:00:00+02:00' })
    expect(made.due).toBe('2026-10-23T08:00:00.000Z')
  })

  it('refuses a task without a name, or a due day that is not one', async () => {
    await expect(tasks.create('local', { title: ' ' })).rejects.toThrow('Give the task a name.')
    await expect(tasks.create('local', { title: 'Call Anna', due: 'soon' })).rejects.toThrow('That is not a day or a time.')
    await expect(tasks.create('local', { title: 'Call Anna', due: '2026-02-30' })).rejects.toThrow('That is not a day or a time.')
    await expect(tasks.create('local', { title: 'Call Anna', due: '2026-13-01T10:00:00Z' })).rejects.toThrow('That is not a day or a time.')
    expect((await tasks.create('local', { title: 'Call Anna', due: '2028-02-29' })).due).toBe('2028-02-29')
  })

  it('keeps the conversation a task was made from', async () => {
    const mail = { messageId: '<q4@acme.de>', accountId: 'work', subject: 'Q4 roadmap review', from: 'Anna Weber', date: '2026-10-20T14:42:00.000Z' }
    const made = await tasks.create('local', { title: 'Check the cost estimate' }, { mail })
    expect(made.mail).toEqual({ ...mail, address: null })
  })

  it('marks a task done and not done again', async () => {
    const made = await tasks.create('local', { title: 'Book the table' })
    const done = await tasks.change(made.id, { done: true })
    expect(done.done).toEqual(expect.any(String))
    expect((await tasks.change(made.id, { done: true })).done).toBe(done.done)
    expect((await tasks.change(made.id, { done: false })).done).toBeNull()
  })

  it('changes only the fields it is given', async () => {
    const made = await tasks.create('local', { title: 'Book the table', notes: 'For four', due: '2026-10-24' })
    expect(await tasks.change(made.id, { title: 'Book the table for Saturday', due: null })).toMatchObject({ title: 'Book the table for Saturday', notes: 'For four', due: null })
  })

  it('lists tasks done in the last month, and not those done before', async () => {
    const old = await tasks.create('local', { title: 'Old', done: true })
    await tasks.create('local', { title: 'Open' })
    const later = Date.now() + 40 * 86_400_000
    expect(titles(reading.all(later))).toEqual(['Open'])
    expect(titles(reading.all())).toEqual(['Old', 'Open'])
    expect(reading.task(old.id).done).toEqual(expect.any(String))
  })
})

describe('hiding a list', () => {
  it('leaves its tasks out until it is shown again', async () => {
    await tasks.create('local', { title: 'Book the table' })
    expect(tasks.changeList('local', { hidden: true })).toMatchObject({ hidden: true })
    expect(reading.all()).toEqual([])
    tasks.changeList('local', { hidden: false })
    expect(titles(reading.all())).toEqual(['Book the table'])
    expect(() => tasks.changeList('gone', { hidden: true })).toThrow('That list no longer exists.')
  })
  it('says why it can’t in the language Dispatch shows', async () => {
    setLanguage('de')
    expect(() => tasks.changeList('gone', { hidden: true })).toThrow('Diese Liste gibt es nicht mehr.')
    await expect(tasks.create('local', { title: '' })).rejects.toThrow('Gib der Aufgabe einen Namen.')
  })
})

describe('more lists on this Mac', () => {
  it('makes, renames, colors and deletes them', async () => {
    const work = tasks.makeList({ name: ' Work ', color: '#3B82F6' })
    tasks.makeList({ name: 'Errands' })
    expect(reading.lists().map((l) => [l.name, l.kind, l.color])).toEqual([
      ['Tasks', 'local', null],
      ['Errands', 'local', null],
      ['Work', 'local', '#3b82f6'],
    ])
    expect(tasks.changeList(work.id, { name: 'Office', color: null })).toMatchObject({ name: 'Office', color: null })
    const made = await tasks.create(work.id, { title: 'Order toner' })
    await tasks.create(work.id, { title: 'Ask IT', parent: made.id })
    expect(tasks.deleteList(work.id)).toBe(1)
    expect(reading.all()).toEqual([])
    expect(reading.lists().map((l) => l.name)).toEqual(['Tasks', 'Errands'])
  })

  it('refuses a list without a name, a bad color and deleting the last', () => {
    expect(() => tasks.makeList({ name: '  ' })).toThrow('Give the list a name.')
    expect(() => tasks.makeList({ name: 'Work', color: 'blue' })).toThrow('That is not a color.')
    expect(() => tasks.deleteList('local')).toThrow(`The last list on ${here} can’t be deleted.`)
  })

  it('refuses a name another list has', () => {
    const work = tasks.makeList({ name: 'Work' })
    expect(() => tasks.makeList({ name: 'work ' })).toThrow('There is already a list named Work.')
    expect(() => tasks.changeList(work.id, { name: 'Tasks' })).toThrow('There is already a list named Tasks.')
    expect(tasks.changeList(work.id, { name: 'WORK' })).toMatchObject({ name: 'WORK' })
  })

  it('keeps the first deleted once another is there', () => {
    const errands = tasks.makeList({ name: 'Errands' })
    tasks.deleteList('local')
    db.close()
    db.open(dir)
    expect(reading.lists().map((l) => l.id)).toEqual([errands.id])
    expect(reading.firstList()).toBe(errands.id)
  })
})

describe('order', () => {
  const order = () => reading.all().sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.created.localeCompare(b.created)).map((t) => t.title)

  it('puts tasks in another order among themselves', async () => {
    for (const title of ['Milk', 'Bread', 'Eggs', 'Coffee']) await tasks.create('local', { title }), await new Promise((r) => setTimeout(r, 2))
    expect(order()).toEqual(['Milk', 'Bread', 'Eggs', 'Coffee'])
    const id = (title) => reading.all().find((t) => t.title === title).id
    tasks.order([id('Coffee'), id('Bread')])
    expect(order()).toEqual(['Milk', 'Coffee', 'Eggs', 'Bread'])
    tasks.order([id('Eggs'), id('Milk'), id('Coffee')])
    expect(order()).toEqual(['Eggs', 'Milk', 'Coffee', 'Bread'])
    await tasks.create('local', { title: 'Butter' })
    expect(order()).toEqual(['Eggs', 'Milk', 'Coffee', 'Bread', 'Butter'])
    db.close()
    db.open(dir)
    expect(order()).toEqual(['Eggs', 'Milk', 'Coffee', 'Bread', 'Butter'])
  })

  it('keeps a task’s place when it is deleted and given back', async () => {
    for (const title of ['Milk', 'Bread', 'Eggs']) await tasks.create('local', { title }), await new Promise((r) => setTimeout(r, 2))
    const id = (title) => reading.all().find((t) => t.title === title).id
    tasks.order([id('Eggs'), id('Milk')])
    expect(order()).toEqual(['Eggs', 'Bread', 'Milk'])
    await tasks.restore(await tasks.remove(id('Eggs')))
    expect(order()).toEqual(['Eggs', 'Bread', 'Milk'])
    const other = tasks.makeList({ name: 'Errands' })
    await tasks.change(id('Eggs'), { list: other.id })
    expect(order()).toEqual(['Eggs', 'Bread', 'Milk'])
  })

  it('finds a moved or restored task by the ID it had', async () => {
    const { id } = await tasks.create('local', { title: 'Milk' })
    const other = tasks.makeList({ name: 'Errands' })
    await tasks.change(id, { list: other.id })
    await tasks.change(id, { list: 'local' })
    await tasks.restore(await tasks.remove(id))
    expect(await tasks.change(id, { title: 'Oat milk' })).toMatchObject({ title: 'Oat milk', list: 'local' })
  })

  it('keeps the place of a task never put in order when it is deleted and given back', async () => {
    for (const title of ['Milk', 'Bread', 'Eggs']) await tasks.create('local', { title }), await new Promise((r) => setTimeout(r, 2))
    const id = (title) => reading.all().find((t) => t.title === title).id
    await tasks.restore(await tasks.remove(id('Bread')))
    expect(order()).toEqual(['Milk', 'Bread', 'Eggs'])
    const other = tasks.makeList({ name: 'Errands' })
    for (const title of ['Milk', 'Bread']) await tasks.change(id(title), { list: other.id })
    expect(order()).toEqual(['Milk', 'Bread', 'Eggs'])
  })

  it('gives back a task sent without when it was made, as made now', async () => {
    const back = await tasks.restore([{ list: 'local', title: 'Milk', notes: '', due: null, important: false, done: null, parent: null }])
    expect(back).toMatchObject({ title: 'Milk', done: null })
    expect(back.created).toEqual(expect.any(String))
  })

  it('refuses a task that is no longer there', async () => {
    const made = await tasks.create('local', { title: 'Milk' })
    expect(() => tasks.order([made.id, 'gone'])).toThrow('That task is no longer there.')
  })
})

describe('steps', () => {
  it('makes a step of a task, in the task’s list', async () => {
    const slides = await tasks.create('local', { title: 'Slides for the offsite' })
    const step = await tasks.create('elsewhere', { title: 'Ask Jonas for the demo', parent: slides.id })
    expect(step).toMatchObject({ list: 'local', parent: slides.id })
  })

  it('makes a task a step of another, and refuses steps of steps', async () => {
    const slides = await tasks.create('local', { title: 'Slides' })
    const demo = await tasks.create('local', { title: 'Demo' })
    expect((await tasks.change(demo.id, { parent: slides.id })).parent).toBe(slides.id)
    await expect(tasks.create('local', { title: 'Deeper', parent: demo.id })).rejects.toThrow('A step can’t have steps of its own.')
    await expect(tasks.change(slides.id, { parent: demo.id })).rejects.toThrow('A task can only be a step of a task in its own list.')
    expect((await tasks.change(demo.id, { parent: null })).parent).toBeNull()
  })

  it('goes with its task when the task is deleted', async () => {
    const mail = { messageId: '<offsite@acme.de>', subject: 'Offsite' }
    const slides = await tasks.create('local', { title: 'Slides', due: '2026-10-23' }, { mail })
    await tasks.create('local', { title: 'Usage numbers', parent: slides.id, done: true })
    await tasks.create('local', { title: 'Ask Jonas', parent: slides.id })
    const gone = await tasks.remove(slides.id)
    expect(titles(gone)).toEqual(['Slides', 'Usage numbers', 'Ask Jonas'])
    expect(reading.all()).toEqual([])
    const back = await tasks.restore(gone)
    expect(back).toMatchObject({ title: 'Slides', due: '2026-10-23', mail: { messageId: '<offsite@acme.de>', subject: 'Offsite' } })
    const steps = reading.all().filter((t) => t.parent === back.id)
    expect(steps.map((s) => [s.title, Boolean(s.done)])).toEqual([
      ['Usage numbers', true],
      ['Ask Jonas', false],
    ])
  })
})

describe('lists that cannot be written to', () => {
  it('says so', async () => {
    await expect(tasks.create('nowhere', { title: 'Lost' })).rejects.toThrow('That list no longer exists.')
    await expect(tasks.change('nothing', { title: 'Lost' })).rejects.toThrow('That task is no longer there.')
  })
})

describe('tasks as iCalendar', () => {
  const now = new Date('2026-10-22T09:00:00Z')

  it('writes a new task and reads it back', () => {
    const { uid, ics } = newTodo({ title: 'Send Anna the contract; signed', notes: 'Both copies', due: '2026-10-23', important: true, parent: 'slides@x', messageId: '<renewal/1@acme.de>' }, { uid: 'contract@dispatch', now })
    expect(uid).toBe('contract@dispatch')
    expect(ics).toContain('DUE;VALUE=DATE:20261023\r\n')
    expect(ics).toContain('PRIORITY:1\r\n')
    expect(ics).toContain('RELATED-TO;RELTYPE=PARENT:slides@x\r\n')
    expect(ics).toContain(`URL:${midOf('<renewal/1@acme.de>')}\r\n`)
    expect(ics).toContain('STATUS:NEEDS-ACTION\r\n')
    const read = calendarOf(ics)
    expect(readTodo(read.todos[0], read.zones)).toEqual({
      uid: 'contract@dispatch',
      title: 'Send Anna the contract; signed',
      notes: 'Both copies',
      due: '2026-10-23',
      done: null,
      cancelled: false,
      important: true,
      parent: 'slides@x',
      created: '2026-10-22T09:00:00.000Z',
      remind: null,
      repeat: null,
      messageId: '<renewal/1@acme.de>',
      attachments: [],
    })
  })

  it('writes a due time in UTC', () => {
    const { ics } = newTodo({ title: 'Call', due: '2026-10-23T08:00:00.000Z' }, { now })
    expect(ics).toContain('DUE:20261023T080000Z\r\n')
  })

  it('changes a task another app wrote', () => {
    const theirs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Apple Inc.//Reminders//EN',
      'BEGIN:VTODO',
      'UID:theirs',
      'SUMMARY:Water the plants',
      'X-APPLE-SORT-ORDER:12',
      'PRIORITY:5',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER;VALUE=DATE-TIME:20261023T160000Z',
      'END:VALARM',
      'END:VTODO',
      'END:VCALENDAR',
      '',
    ].join('\r\n')
    const done = changeTodo(theirs, 'theirs', { done: true, important: false }, { now })
    expect(done).toContain('X-APPLE-SORT-ORDER:12\r\n')
    expect(done).toContain('PRIORITY:5\r\n')
    expect(done).toContain('BEGIN:VALARM\r\n')
    expect(done).toContain('STATUS:COMPLETED\r\n')
    expect(done).toContain('COMPLETED:20261022T090000Z\r\n')
    const read = calendarOf(done)
    expect(readTodo(read.todos[0])).toMatchObject({ title: 'Water the plants', done: '2026-10-22T09:00:00.000Z', important: false })
    const again = changeTodo(done, 'theirs', { done: false }, { now })
    expect(again).not.toContain('COMPLETED:')
    expect(again).toContain('STATUS:NEEDS-ACTION\r\n')
    expect(() => changeTodo(done, 'other', { done: true })).toThrow('That task is no longer in its list.')
  })

  it('reads a task done without saying when as done', () => {
    const read = calendarOf(['BEGIN:VCALENDAR', 'BEGIN:VTODO', 'UID:a', 'SUMMARY:A', 'STATUS:COMPLETED', 'LAST-MODIFIED:20261020T100000Z', 'END:VTODO', 'BEGIN:VTODO', 'UID:b', 'STATUS:CANCELLED', 'END:VTODO', 'END:VCALENDAR'].join('\r\n'))
    expect(readTodo(read.todos[0]).done).toBe('2026-10-20T10:00:00.000Z')
    expect(readTodo(read.todos[1]).cancelled).toBe(true)
  })
})

describe('reminders', () => {
  const at = (h, m = 0) => new Date(2026, 9, 22, h, m).getTime()

  it('reminds of a task at its reminder or due time, once and not once it is done', async () => {
    await tasks.create('local', { title: 'Call Anna', due: new Date(at(10)).toISOString() })
    const flight = await tasks.create('local', { title: 'Check in', due: '2026-10-23', remind: new Date(at(18)).toISOString() })
    await tasks.create('local', { title: 'No time', due: '2026-10-22' })
    expect(titles(when.due(at(9, 59), at(10)))).toEqual(['Call Anna'])
    expect(when.due(at(10), at(10, 1))).toEqual([])
    expect(titles(when.due(at(17, 59), at(18)))).toEqual(['Check in'])
    await tasks.change(flight.id, { done: true })
    expect(when.due(at(17, 59), at(18))).toEqual([])
    await expect(tasks.create('local', { title: 'Bad', remind: 'tomorrow' })).rejects.toThrow('That is not a time to remind at.')
  })

  it('counts what is due today or overdue for the morning', async () => {
    const offsite = await tasks.create('local', { title: 'Offsite', due: '2026-10-22' })
    await tasks.create('local', { title: 'Slides', parent: offsite.id, due: '2026-10-22' })
    await tasks.create('local', { title: 'Receipts', due: '2026-10-20' })
    await tasks.create('local', { title: 'Later', due: '2026-10-23' })
    await tasks.create('local', { title: 'Done', due: '2026-10-22', done: true })
    expect(when.dueToday(new Date(at(9))).map((t) => t.title)).toEqual(['Receipts', 'Offsite'])
  })

  it('tells the morning once a day, from its time on', () => {
    expect(when.morningDue('09:00', new Date(at(8, 59)))).toBe(false)
    expect(when.morningDue('09:00', new Date(at(11)))).toBe(true)
    expect(when.morningDue('09:00', new Date(at(12)))).toBe(false)
    expect(when.morningDue('09:00', new Date(2026, 9, 23, 9))).toBe(true)
    expect(when.morningDue('later', new Date(2026, 9, 24, 9))).toBe(false)
  })

  it('writes a reminder as an alarm at its time', () => {
    const { ics } = newTodo({ title: 'Check in', due: '2026-10-23', remind: '2026-10-23T16:00:00.000Z' })
    expect(ics).toContain('TRIGGER;VALUE=DATE-TIME:20261023T160000Z\r\n')
    expect(readTodo(calendarOf(ics).todos[0]).remind).toBe('2026-10-23T16:00:00.000Z')
    const relative = calendarOf(['BEGIN:VCALENDAR', 'BEGIN:VTODO', 'UID:a', 'DUE:20261023T100000Z', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'END:VALARM', 'END:VTODO', 'END:VCALENDAR'].join('\r\n'))
    expect(readTodo(relative.todos[0]).remind).toBe('2026-10-23T09:45:00.000Z')
    expect(changeTodo(ics, readTodo(calendarOf(ics).todos[0]).uid, { remind: null })).not.toContain('VALARM')
  })
})

describe('repeating tasks', () => {
  const today = new Date().toLocaleDateString('sv')
  const inDays = (n) => {
    const day = new Date()
    day.setDate(day.getDate() + n)
    return day.toLocaleDateString('sv')
  }

  it('makes the next one when one is ticked off, with its steps undone', async () => {
    const plants = await tasks.create('local', { title: 'Water the plants', due: today, repeat: 'FREQ=WEEKLY' })
    await tasks.create('local', { title: 'Fill the can', parent: plants.id, done: true })
    const done = await tasks.change(plants.id, { done: true })
    expect(done).toMatchObject({ repeat: null, done: expect.any(String), next: expect.any(String) })
    expect(reading.task(done.next)).toMatchObject({ title: 'Water the plants', due: inDays(7), repeat: 'FREQ=WEEKLY', done: null })
    expect(reading.all().filter((t) => t.parent === done.next).map((t) => [t.title, t.done])).toEqual([['Fill the can', null]])
  })

  it('makes the next one today or later for one done late', async () => {
    const late = inDays(-3)
    const remind = new Date(`${late}T08:00:00`).toISOString()
    const pills = await tasks.create('local', { title: 'Vitamins', due: late, repeat: 'FREQ=DAILY', remind })
    const { next } = await tasks.change(pills.id, { done: true })
    expect(reading.task(next)).toMatchObject({ due: today, remind: new Date(`${today}T08:00:00`).toISOString() })
  })

  it('moves the reminder of a task with no day to the day the next one is due', async () => {
    const remind = new Date(`${today}T08:00:00`).toISOString()
    const pills = await tasks.create('local', { title: 'Vitamins', repeat: 'FREQ=DAILY', remind })
    const { next } = await tasks.change(pills.id, { done: true })
    expect(reading.task(next)).toMatchObject({ due: inDays(1), remind: new Date(`${inDays(1)}T08:00:00`).toISOString() })
  })

  it('keeps its reminder at the same time of day across a clock change', async () => {
    for (const [late, now, next] of [['2026-10-22', '2026-10-25T12:00:00', '2026-10-25'], ['2027-03-25', '2027-03-28T12:00:00', '2027-03-28']]) {
      vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] })
      try {
        const pills = await tasks.create('local', { title: 'Vitamins', due: late, repeat: 'FREQ=DAILY', remind: new Date(`${late}T08:00:00`).toISOString() })
        const { next: made } = await tasks.change(pills.id, { done: true })
        expect(reading.task(made)).toMatchObject({ due: next, remind: new Date(`${next}T08:00:00`).toISOString() })
      } finally {
        vi.useRealTimers()
      }
    }
  })

  it('comes back to a time the clocks skipped, the day after', async () => {
    const at = (day, time) => new Date(`${day}T${time}:00`).toISOString()
    const ticked = async (id, day) => {
      vi.useFakeTimers({ now: new Date(`${day}T12:00:00`), toFake: ['Date'] })
      try {
        return reading.task((await tasks.change(id, { done: true })).next)
      } finally {
        vi.useRealTimers()
      }
    }
    const night = await tasks.create('local', { title: 'Feed the baby', due: at('2027-03-27', '02:30'), remind: at('2027-03-27', '02:30'), repeat: 'FREQ=DAILY' })
    const skipped = await ticked(night.id, '2027-03-27')
    expect(skipped).toMatchObject({ due: at('2027-03-28', '03:30'), remind: at('2027-03-28', '03:30') })
    expect(await ticked(skipped.id, '2027-03-28')).toMatchObject({ due: at('2027-03-29', '02:30'), remind: at('2027-03-29', '02:30') })
  })

  it('keeps a month’s day where it can', async () => {
    expect(nextDue('2027-01-31', 'FREQ=MONTHLY', new Date(2027, 0, 1))).toBe('2027-02-28')
    expect(nextDue('2027-01-15', 'FREQ=YEARLY;INTERVAL=2', new Date(2027, 0, 1))).toBe('2029-01-15')
    await expect(tasks.create('local', { title: 'Odd', repeat: 'FREQ=SECONDLY' })).rejects.toThrow('That is not a way to repeat.')
  })

  it('refuses a repeat an event would refuse', async () => {
    for (const repeat of ['FREQ=DAILY;COUNT=3;UNTIL=20271231', 'FREQ=WEEKLY;BYDAY=XX', 'FREQ=DAILY;X-NAME=1']) {
      await expect(tasks.create('local', { title: 'Odd', repeat })).rejects.toThrow('That is not a way to repeat.')
    }
  })

  it('keeps the 31st the last of the month after a shorter month', async () => {
    const rent = await tasks.create('local', { title: 'Pay the rent', due: '2027-01-31', repeat: 'FREQ=MONTHLY' })
    const { next: inFebruary } = await tasks.change(rent.id, { done: true })
    expect(reading.task(inFebruary)).toMatchObject({ due: '2027-02-28' })
    const { next: inMarch } = await tasks.change(inFebruary, { done: true })
    expect(reading.task(inMarch)).toMatchObject({ due: '2027-03-31' })

    const february = when.nextRepeat('2027-01-31', 'FREQ=MONTHLY', new Date(2027, 0, 1))
    expect(february).toEqual({ due: '2027-02-28', repeat: 'FREQ=MONTHLY;BYMONTHDAY=-1' })
    expect(nextDue(february.due, february.repeat, new Date(2027, 1, 1))).toBe('2027-03-31')
    const thirtieth = when.nextRepeat('2027-01-30', 'FREQ=MONTHLY', new Date(2027, 0, 1))
    expect(thirtieth).toEqual({ due: '2027-02-28', repeat: 'FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1' })
    expect(nextDue(thirtieth.due, thirtieth.repeat, new Date(2027, 1, 1))).toBe('2027-03-30')
    const leap = when.nextRepeat('2028-02-29', 'FREQ=YEARLY', new Date(2028, 0, 1))
    expect(leap).toEqual({ due: '2029-02-28', repeat: 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1' })
    expect(nextDue('2031-02-28', leap.repeat, new Date(2031, 0, 1))).toBe('2032-02-29')
  })

  it('follows the days a rule picks, and ends where it says', async () => {
    expect(nextDue('2027-01-08', 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', new Date(2027, 0, 1))).toBe('2027-01-11')
    expect(nextDue('2027-01-06', 'FREQ=WEEKLY;BYDAY=MO,WE,FR', new Date(2027, 0, 1))).toBe('2027-01-08')
    expect(nextDue('2027-01-04', 'FREQ=MONTHLY;BYDAY=1MO', new Date(2027, 0, 1))).toBe('2027-02-01')
    expect(nextDue('2027-01-04T09:30:00.000Z', 'FREQ=WEEKLY;BYDAY=MO,TH', new Date(2027, 0, 1))).toBe('2027-01-07T09:30:00.000Z')
    expect(nextDue('2027-01-04', 'FREQ=WEEKLY;UNTIL=20270110', new Date(2027, 0, 1))).toBeNull()
    expect(when.nextRepeat('2027-01-04', 'FREQ=WEEKLY;COUNT=3', new Date(2027, 0, 1))).toEqual({ due: '2027-01-11', repeat: 'FREQ=WEEKLY;COUNT=2' })
    expect(when.nextRepeat('2027-01-04', 'FREQ=WEEKLY;COUNT=5', new Date(2027, 0, 20))).toEqual({ due: '2027-01-25', repeat: 'FREQ=WEEKLY;COUNT=2' })
    expect(nextDue('2027-01-04', 'FREQ=WEEKLY;COUNT=1', new Date(2027, 0, 1))).toBeNull()
    const daily = (until) => nextDue('2026-10-26T07:00:00.000Z', `FREQ=DAILY;UNTIL=${until}`, new Date('2026-10-26T10:00:00Z'))
    expect(daily('20261027T070000Z')).toBe('2026-10-27T07:00:00.000Z')
    expect(daily('20261027T060000Z')).toBeNull()
    expect(daily('20261027T080000')).toBe('2026-10-27T07:00:00.000Z')
    expect(daily('20261027T070000')).toBeNull()

    const standup = await tasks.create('local', { title: 'Write the standup notes', due: inDays(1), repeat: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=2' })
    const { next } = await tasks.change(standup.id, { done: true })
    expect(reading.task(next)).toMatchObject({ repeat: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=1' })
    const last = await tasks.change(next, { done: true })
    expect(last).toMatchObject({ repeat: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=1', done: expect.any(String) })
    expect(last).not.toHaveProperty('next')
    expect(reading.all().filter((t) => !t.done)).toEqual([])
  })

  it('keeps repeating when moved to another list', async () => {
    const plants = await tasks.create('local', { title: 'Water the plants', due: inDays(1), repeat: 'FREQ=WEEKLY' })
    const home = tasks.makeList({ name: 'Home' })
    expect(await tasks.change(plants.id, { list: home.id })).toMatchObject({ list: home.id, repeat: 'FREQ=WEEKLY' })
  })

  it('keeps repeating when deleted and given back', async () => {
    const plants = await tasks.create('local', { title: 'Water the plants', due: inDays(1), repeat: 'FREQ=WEEKLY' })
    expect(await tasks.restore(await tasks.remove(plants.id))).toMatchObject({ title: 'Water the plants', repeat: 'FREQ=WEEKLY' })
  })

  it('reads a whole rule from CalDAV, and writes it back as it was', () => {
    const rule = 'FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20271231T230000Z'
    const read = calendarOf(['BEGIN:VCALENDAR', 'BEGIN:VTODO', 'UID:gym', 'DUE;VALUE=DATE:20261026', 'DTSTART;VALUE=DATE:20261026', `RRULE:${rule}`, 'SUMMARY:Gym', 'END:VTODO', 'END:VCALENDAR'].join('\r\n'))
    expect(readTodo(read.todos[0]).repeat).toBe(rule)
    expect(newTodo({ title: 'Gym', due: '2026-10-28', repeat: rule }).ics).toContain(`RRULE:${rule}\r\n`)
  })

  it('writes a repeat as an RRULE and reads one back', () => {
    const { ics } = newTodo({ title: 'Plants', due: '2026-10-23', repeat: 'FREQ=WEEKLY;INTERVAL=2' })
    expect(ics).toContain('RRULE:FREQ=WEEKLY;INTERVAL=2\r\n')
    expect(ics).toContain('DTSTART;VALUE=DATE:20261023\r\n')
    expect(readTodo(calendarOf(ics).todos[0]).repeat).toBe('FREQ=WEEKLY;INTERVAL=2')
  })

  it('keeps a start for a repeating task given another day', () => {
    const { uid, ics } = newTodo({ title: 'Plants', due: '2026-10-26', repeat: 'FREQ=WEEKLY' })
    const moved = changeTodo(ics, uid, { due: '2026-10-28' })
    expect(moved).toContain('DUE;VALUE=DATE:20261028\r\n')
    expect(moved).toContain('DTSTART;VALUE=DATE:20261028\r\n')
    expect(moved).toContain('RRULE:FREQ=WEEKLY\r\n')
    const once = newTodo({ title: 'Once', due: '2026-10-26' })
    const withStart = once.ics.replace('END:VTODO', 'DTSTART;VALUE=DATE:20261001\r\nEND:VTODO')
    expect(changeTodo(withStart, once.uid, { due: '2026-10-28' })).not.toContain('DTSTART')
  })
})

describe('files', () => {
  const pdf = { filename: 'contract.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1.4 signed').toString('base64') }

  it('keeps a file on a task on this Mac', async () => {
    const made = await tasks.create('local', { title: 'Send Anna the contract' })
    const withFile = await tasksFiles.attach(made.id, pdf)
    expect(withFile.attachments).toEqual([{ id: expect.any(String), name: 'contract.pdf', type: 'application/pdf', size: 15 }])
    expect(reading.all()[0].attachments).toEqual(withFile.attachments)
    const file = await tasksFiles.file(withFile.attachments[0].id)
    expect(file).toMatchObject({ name: 'contract.pdf', type: 'application/pdf' })
    expect(file.content.toString()).toBe('%PDF-1.4 signed')
    expect((await tasksFiles.detach(made.id, withFile.attachments[0].id)).attachments).toEqual([])
    expect(await tasksFiles.file(withFile.attachments[0].id)).toBeNull()
  })

  it('keeps them when Dispatch opens again', async () => {
    const made = await tasks.create('local', { title: 'Send Anna the contract' })
    const { attachments } = await tasksFiles.attach(made.id, pdf)
    db.close()
    db.open(dir)
    expect((await tasksFiles.file(attachments[0].id)).content.toString()).toBe('%PDF-1.4 signed')
    await tasks.remove(made.id)
    expect(await tasksFiles.file(attachments[0].id)).toBeNull()
  })

  it('gives them back when a delete is undone', async () => {
    const made = await tasks.create('local', { title: 'Send Anna the contract' })
    await tasksFiles.attach(made.id, pdf)
    const back = await tasks.restore(await tasks.remove(made.id))
    expect(back.attachments).toMatchObject([{ name: 'contract.pdf', size: 15 }])
  })

  it('refuses what is not a file, one too large, and a step’s', async () => {
    const made = await tasks.create('local', { title: 'Send Anna the contract' })
    const step = await tasks.create('local', { title: 'Sign', parent: made.id })
    await expect(tasksFiles.attach(made.id, { ...pdf, content: '***' })).rejects.toThrow('That file could not be read.')
    await expect(tasksFiles.attach(made.id, { ...pdf, content: undefined })).rejects.toThrow('That file could not be read.')
    await expect(tasksFiles.attach(step.id, pdf)).rejects.toThrow('A step can’t have files.')
    await expect(tasksFiles.attach(made.id, { ...pdf, content: Buffer.alloc(tasksFiles.LARGEST + 1).toString('base64') })).rejects.toThrow('too large')
  })

  it('names a file safely, whatever the name it came with', async () => {
    const made = await tasks.create('local', { title: 'Send Anna the contract' })
    expect((await tasksFiles.attach(made.id, { ...pdf, filename: '../a"b\n.pdf' })).attachments[0].name).toBe('a b.pdf')
    expect((await tasksFiles.attach(made.id, { ...pdf, filename: 'Q3: plan?.pdf' })).attachments[1].name).toBe('Q3 plan .pdf')
  })

  it('keeps an empty file', async () => {
    const made = await tasks.create('local', { title: 'Fill in the form' })
    expect((await tasksFiles.attach(made.id, { ...pdf, filename: 'blank.txt', content: '' })).attachments).toMatchObject([{ name: 'blank.txt', size: 0 }])
  })

  it('writes a file into a task as an inline ATTACH', () => {
    const { ics } = newTodo({ title: 'Send Anna the contract' }, { uid: 'contract@dispatch' })
    const written = changeTodo(ics, 'contract@dispatch', { attach: { name: 'contract.pdf', type: 'application/pdf', content: pdf.content } })
    expect(written.replace(/\r\n /g, '')).toContain('ATTACH;ENCODING=BASE64;VALUE=BINARY;FMTTYPE=application/pdf;FILENAME="contract.pdf"')
    const read = calendarOf(written)
    const [file] = readTodo(read.todos[0], read.zones).attachments
    expect(file).toMatchObject({ name: 'contract.pdf', type: 'application/pdf', content: pdf.content, size: 15 })
    const cleared = calendarOf(changeTodo(written, 'contract@dispatch', { detach: file.id }))
    expect(readTodo(cleared.todos[0], cleared.zones).attachments).toEqual([])
  })
})
