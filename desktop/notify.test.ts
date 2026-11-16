import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: class {}, Notification: class {}, powerMonitor: {} }))
const { reminderWhen } = await import('./notify.ts')

describe('when an event reminder says it is', () => {
  const now = new Date(2026, 10, 16, 21, 0)

  it('names an all-day event’s day, as a hotel stay reminded of the evening before', () => {
    expect(reminderWhen({ start: '2026-11-16', allDay: true }, now)).toBe('Today')
    expect(reminderWhen({ start: '2026-11-17', allDay: true }, now)).toBe('Tomorrow')
    expect(reminderWhen({ start: '2026-11-19', allDay: true }, now)).toBe('Thursday')
  })

  it('counts minutes for the next hour, and names the day further ahead', () => {
    expect(reminderWhen({ start: new Date(2026, 10, 16, 21, 10).toISOString(), allDay: false }, now)).toMatch(/^In 10 minutes, /)
    expect(reminderWhen({ start: new Date(2026, 10, 17, 15, 0).toISOString(), allDay: false }, now)).toMatch(/^Tomorrow, /)
  })
})
