import { afterEach, describe, expect, it, vi } from 'vitest'

// The settings, and an event and a task coming due at each look, stand in for what accounts.js, calendars.js and tasks.js keep.
const shown = vi.hoisted(() => ({ settings: {} }))
vi.mock('./settings.js', () => ({ settings: () => shown.settings }))
vi.mock('./accounts/accounts.js', () => ({ listAccounts: () => [{ id: 'a1', color: 145 }] }))
vi.mock('./calendar/calendars.js', () => ({
  due: () => [{ id: 'e1', calendar: 'c1', summary: 'Standup' }],
  list: () => [{ id: 'c1', source: 'a1', color: null }],
}))
vi.mock('./tasks/tasks.js', () => ({
  due: () => [{ id: 't1', list: 'l1', title: 'Call the bank' }],
  lists: () => [{ id: 'l1', source: 'local', color: '#e03a22' }],
  morningDue: () => false,
  dueToday: () => [],
}))

const { startReminding } = await import('./reminding.js')
const scheduler = await import('./scheduler.js')

afterEach(() => (scheduler.stopAll(), vi.useRealTimers()))

function remind(settings) {
  vi.useFakeTimers()
  shown.settings = settings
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
