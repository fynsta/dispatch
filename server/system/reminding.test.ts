import { afterEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as accounts from '../accounts/accounts.ts'
import * as calendars from '../calendar/calendars.ts'
import * as copy from '../calendar/copy.ts'
import * as scheduler from '../scheduler.ts'
import * as shown from '../settings.ts'
import * as reading from '../tasks/reading.ts'
import * as when from '../tasks/when.ts'
import { startReminding } from './reminding.ts'

vi.mock('../settings.ts', { spy: true })
vi.mock('../accounts/accounts.ts', { spy: true })
vi.mock('../calendar/calendars.ts', { spy: true })
vi.mock('../calendar/copy.ts', { spy: true })
vi.mock('../tasks/when.ts', { spy: true })
vi.mock('../tasks/reading.ts', { spy: true })

afterEach(() => (scheduler.stopAll(), vi.useRealTimers()))

// The settings, and an event and a task coming due at each look, stand in for what the accounts, calendars and task lists keep.
function remind(settings) {
  vi.useFakeTimers()
  standIn(shown, { settings: () => settings })
  standIn(accounts, { listAccounts: () => [{ id: 'a1', color: 145 }] })
  standIn(calendars, { due: () => [{ id: 'e1', calendar: 'c1', summary: 'Standup' }] })
  standIn(copy, { list: () => [{ id: 'c1', source: 'a1', color: null }] })
  standIn(when, { due: () => [{ id: 't1', list: 'l1', title: 'Call the bank' }], morningDue: () => false, dueToday: () => [] })
  standIn(reading, { lists: () => [{ id: 'l1', source: 'local', color: '#e03a22' }] })
  const onReminder = vi.fn()
  const onTaskReminder = vi.fn()
  startReminding({ onReminder, onTaskReminder, calendarOn: () => true, tasksOn: () => true })
  vi.advanceTimersByTime(20_000)
  return { onReminder, onTaskReminder }
}

describe('reminders', () => {
  it('reminds of events and tasks as they come due, in their calendar’s and list’s colors', () => {
    const { onReminder, onTaskReminder } = remind({})
    expect(onReminder).toHaveBeenCalledWith({ id: 'e1', calendar: 'c1', summary: 'Standup', color: 'hsl(145 65% 50%)' }, { sound: true })
    expect(onTaskReminder).toHaveBeenCalledWith({ id: 't1', list: 'l1', title: 'Call the bank', color: '#e03a22' }, { sound: true })
  })

  it('makes the sound picked for reminders, not mail’s', () => {
    const { onReminder } = remind({ notifications: { tone: 'pop', reminderTone: 'rise' } })
    expect(onReminder).toHaveBeenCalledWith(expect.anything(), { sound: true, tone: 'dispatch-rise.wav' })
  })

  it('reminds whatever mail’s notifications do, with a sound of its own', () => {
    expect(remind({ notifications: { on: false, sound: false } }).onReminder).toHaveBeenCalledWith(expect.anything(), { sound: true })
    expect(remind({ notifications: { reminderSound: false } }).onReminder).toHaveBeenCalledWith(expect.anything(), { sound: false })
  })

  it('leaves events out once Settings → Notifications turns their reminders off, and tasks still remind', () => {
    const { onReminder, onTaskReminder } = remind({ notifications: { events: false } })
    expect(onReminder).not.toHaveBeenCalled()
    expect(onTaskReminder).toHaveBeenCalled()
  })
})
