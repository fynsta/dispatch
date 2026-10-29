import { afterEach, describe, expect, it, vi } from 'vitest'

// The settings, and an event and a task coming due at each look, stand in for what accounts.js, calendars.js and tasks.js keep.
const shown = vi.hoisted(() => ({ settings: {} }))
vi.mock('./accounts/accounts.js', () => ({ settings: () => shown.settings }))
vi.mock('./calendar/calendars.js', () => ({ due: () => [{ id: 'e1', summary: 'Standup' }] }))
vi.mock('./tasks/tasks.js', () => ({ due: () => [{ id: 't1', title: 'Call the bank' }], morningDue: () => false, dueToday: () => [] }))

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
  it('reminds of events and tasks as they come due', () => {
    const { onReminder, onTaskReminder } = remind({})
    expect(onReminder).toHaveBeenCalledWith({ id: 'e1', summary: 'Standup' }, { sound: true })
    expect(onTaskReminder).toHaveBeenCalledWith({ id: 't1', title: 'Call the bank' }, { sound: true })
  })

  it('leaves events out once Settings → Notifications turns their reminders off, and tasks still remind', () => {
    const { onReminder, onTaskReminder } = remind({ notifications: { events: false } })
    expect(onReminder).not.toHaveBeenCalled()
    expect(onTaskReminder).toHaveBeenCalled()
  })
})
