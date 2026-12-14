import * as v from 'valibot'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as accounts from '../accounts/accounts.ts'
import * as calendars from '../calendar/calendars.ts'
import * as sources from '../calendar/sources.ts'
import * as scheduler from '../scheduler.ts'
import * as shown from '../settings.ts'
import * as reading from '../tasks/reading.ts'
import * as when from '../tasks/when.ts'
import * as tasks from '../tasks/tasks.ts'
import { Task } from '../api/tasks.ts'
import { Settings } from '../api/settings.ts'
import { answerTaskReminder, startReminding } from './reminding.ts'

vi.mock('../settings.ts', { spy: true })
vi.mock('../accounts/accounts.ts', { spy: true })
vi.mock('../calendar/calendars.ts', { spy: true })
vi.mock('../calendar/sources.ts', { spy: true })
vi.mock('../tasks/when.ts', { spy: true })
vi.mock('../tasks/reading.ts', { spy: true })
vi.mock('../tasks/tasks.ts', { spy: true })

const call = new Task({ id: 't1', list: 'l1', title: 'Call the bank', notes: '', due: null, remind: null, repeat: null, important: false, done: null, parent: null, created: '2026-10-01T09:00:00.000Z', attachments: [], mail: null })

afterEach(() => (scheduler.stopAll(), vi.useRealTimers()))

function remind(given) {
  vi.useFakeTimers()
  const settings = v.parse(Settings, given)
  standIn(shown, { settings: () => settings, isOn: () => true })
  standIn(accounts, { listAccounts: () => [{ id: 'a1', color: 145 }] })
  standIn(calendars, { due: () => [{ id: 'e1', calendar: 'c1', summary: 'Standup' }] })
  standIn(sources, { list:() => [{ id: 'c1', source: 'a1', color: null }] })
  standIn(when, { due: () => [call], morningDue: () => false, dueToday: () => [] })
  standIn(reading, { lists: () => [{ id: 'l1', source: 'local', color: '#e03a22' }] })
  const onReminder = vi.fn()
  const onTaskReminder = vi.fn()
  startReminding({ onReminder, onTaskReminder, onTasksDue: vi.fn() })
  vi.advanceTimersByTime(20_000)
  return { onReminder, onTaskReminder }
}

describe('reminders', () => {
  it('reminds of events and tasks as they come due', () => {
    const { onReminder, onTaskReminder } = remind({})
    expect(onReminder).toHaveBeenCalledWith({ id: 'e1', calendar: 'c1', summary: 'Standup', color: '#3bce78' }, { sound: true })
    expect(onTaskReminder).toHaveBeenCalledWith({ ...call, color: '#e03a22' }, { sound: true })
  })

  it('makes the sound picked for reminders, not mail’s', () => {
    const { onReminder } = remind({ notifications: { tone: 'pop', reminderTone: 'rise' } })
    expect(onReminder).toHaveBeenCalledWith(expect.anything(), { sound: true, tone: 'dispatch-rise.wav' })
  })

  it('reminds whatever mail’s notifications do', () => {
    expect(remind({ notifications: { on: false, sound: false } }).onReminder).toHaveBeenCalledWith(expect.anything(), { sound: true })
    expect(remind({ notifications: { reminderSound: false } }).onReminder).toHaveBeenCalledWith(expect.anything(), { sound: false })
  })

  it('tells of the tasks due today in the morning snoozing wakes at, unless set otherwise', () => {
    remind({})
    expect(when.morningDue).toHaveBeenLastCalledWith('08:00', expect.any(Date))
  })

  it('still reminds of tasks once event reminders are turned off', () => {
    const { onReminder, onTaskReminder } = remind({ notifications: { events: false } })
    expect(onReminder).not.toHaveBeenCalled()
    expect(onTaskReminder).toHaveBeenCalled()
  })
})

describe('a task reminder’s Tomorrow', () => {
  const answer = async (due: string) => {
    vi.useFakeTimers({ now: new Date(2026, 10, 22, 0, 10) })
    vi.mocked(tasks.change).mockClear()
    standIn(tasks, { change: async () => ({}) })
    standIn(reading, { task: () => ({ id: 't1', due, remind: null }) })
    await answerTaskReminder('t1', 'tomorrow')
    return vi.mocked(tasks.change).mock.calls[0][1]
  }

  it('keeps the time of a task due later today', async () => {
    expect(await answer(new Date(2026, 10, 22, 0, 30).toISOString())).toEqual({ due: new Date(2026, 10, 23, 0, 30).toISOString() })
  })

  it('moves a task overdue since yesterday to tomorrow', async () => {
    expect(await answer(new Date(2026, 10, 21, 23, 0).toISOString())).toEqual({ due: '2026-11-23' })
  })
})
