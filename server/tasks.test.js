import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { calendarOf, readTodo } from './ical.js'
import * as tasks from './tasks.js'
import { changeTodo, midOf, newTodo } from './todos.js'

let dir
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dispatch-tasks-'))
  tasks.open(dir)
})
afterEach(() => tasks.close())

const titles = (list) => list.map((t) => t.title)

describe('the list on this Mac', () => {
  it('is there from the start, kept in a file of its own that only the user can read', () => {
    expect(tasks.lists()).toEqual([{ id: 'local', source: 'local', kind: 'local', name: 'On this Mac', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true }, error: null }])
    expect(statSync(join(dir, 'tasks.db')).mode & 0o777).toBe(0o600)
  })

  it('makes a task with what it is given, and keeps it when Dispatch opens again', async () => {
    const made = await tasks.create('local', { title: '  Make the passport appointment ', due: '2026-10-22', important: true })
    expect(made).toMatchObject({ list: 'local', title: 'Make the passport appointment', notes: '', due: '2026-10-22', important: true, done: null, parent: null, mail: null })
    tasks.close()
    tasks.open(dir)
    expect(tasks.all()).toEqual([made])
  })

  it('keeps a due time as an instant', async () => {
    const made = await tasks.create('local', { title: 'Call Anna', due: '2026-10-23T10:00:00+02:00' })
    expect(made.due).toBe('2026-10-23T08:00:00.000Z')
  })

  it('refuses a task without a name, or a due day that is not one', async () => {
    await expect(tasks.create('local', { title: ' ' })).rejects.toThrow('Give the task a name.')
    await expect(tasks.create('local', { title: 'Call Anna', due: 'soon' })).rejects.toThrow('That is not a day or a time.')
  })

  it('keeps the conversation a task was made from', async () => {
    const mail = { messageId: '<q4@acme.de>', accountId: 'work', subject: 'Q4 roadmap review', from: 'Anna Weber', date: '2026-10-20T14:42:00.000Z' }
    const made = await tasks.create('local', { title: 'Check the cost estimate' }, { mail })
    expect(made.mail).toEqual(mail)
  })

  it('marks a task done and not done again, keeping when it was first done', async () => {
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
    expect(titles(tasks.all(later))).toEqual(['Open'])
    expect(titles(tasks.all())).toEqual(['Old', 'Open'])
    expect(tasks.task(old.id).done).toEqual(expect.any(String))
  })
})

describe('hiding a list', () => {
  it('leaves its tasks out until it is shown again', async () => {
    await tasks.create('local', { title: 'Book the table' })
    expect(tasks.setHidden('local', true)).toMatchObject({ hidden: true })
    expect(tasks.all()).toEqual([])
    tasks.setHidden('local', false)
    expect(titles(tasks.all())).toEqual(['Book the table'])
    expect(() => tasks.setHidden('gone', true)).toThrow('That list no longer exists.')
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

  it('goes with its task when the task is deleted, and comes back with it', async () => {
    const mail = { messageId: '<offsite@acme.de>', subject: 'Offsite' }
    const slides = await tasks.create('local', { title: 'Slides', due: '2026-10-23' }, { mail })
    await tasks.create('local', { title: 'Usage numbers', parent: slides.id, done: true })
    await tasks.create('local', { title: 'Ask Jonas', parent: slides.id })
    const gone = await tasks.remove(slides.id)
    expect(titles(gone)).toEqual(['Slides', 'Usage numbers', 'Ask Jonas'])
    expect(tasks.all()).toEqual([])
    const back = await tasks.restore(gone)
    expect(back).toMatchObject({ title: 'Slides', due: '2026-10-23', mail: { messageId: '<offsite@acme.de>', subject: 'Offsite' } })
    const steps = tasks.all().filter((t) => t.parent === back.id)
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

  it('writes a new task, with its due day, importance, parent and the mail it came from, and reads it back', () => {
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
      messageId: '<renewal/1@acme.de>',
    })
  })

  it('writes a due time in UTC', () => {
    const { ics } = newTodo({ title: 'Call', due: '2026-10-23T08:00:00.000Z' }, { now })
    expect(ics).toContain('DUE:20261023T080000Z\r\n')
  })

  it('changes a task another app wrote, keeping what Dispatch does not know of it', () => {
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

  it('reads a task done without saying when as done, and leaves out what was called off', () => {
    const read = calendarOf(['BEGIN:VCALENDAR', 'BEGIN:VTODO', 'UID:a', 'SUMMARY:A', 'STATUS:COMPLETED', 'LAST-MODIFIED:20261020T100000Z', 'END:VTODO', 'BEGIN:VTODO', 'UID:b', 'STATUS:CANCELLED', 'END:VTODO', 'END:VCALENDAR'].join('\r\n'))
    expect(readTodo(read.todos[0]).done).toBe('2026-10-20T10:00:00.000Z')
    expect(readTodo(read.todos[1]).cancelled).toBe(true)
  })
})
