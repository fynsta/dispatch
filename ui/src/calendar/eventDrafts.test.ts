import { afterEach, describe, expect, it } from 'vitest'
import { defaultCalendar, remember } from './eventDrafts'
import { listFor } from '../tasks/tasks'
import type { CalendarInfo } from '../../../server/api/calendar.ts'
import type { TaskList } from '../../../server/api/tasks.ts'

afterEach(() => localStorage.clear())

describe('where something new goes', () => {
  const calendar = (id: string, more: Partial<CalendarInfo> = {}) => ({ id, source: 'work', name: id, color: null, writable: true, hidden: false, ...more }) as CalendarInfo

  it('is never a hidden calendar while a shown one can take it', () => {
    remember('old')
    expect(defaultCalendar([calendar('old', { hidden: true }), calendar('home')])?.id).toBe('home')
    expect(defaultCalendar([calendar('main', { hidden: true, main: true }), calendar('home')], 'work')?.id).toBe('home')
    expect(defaultCalendar([calendar('old', { hidden: true })])?.id).toBe('old')
  })

  it('is an account’s main calendar until another was used', () => {
    const calendars = [calendar('birthdays'), calendar('home', { main: true })]
    expect(defaultCalendar(calendars)?.id).toBe('home')
    remember('birthdays')
    expect(defaultCalendar(calendars)?.id).toBe('birthdays')
  })

  it('takes a hidden list only when none is shown, as for calendars', () => {
    const list = (id: string, hidden: boolean) => ({ id, source: 'local', name: id, writable: true, hidden }) as TaskList
    expect(listFor([list('a', true), list('b', false)])?.id).toBe('b')
    expect(listFor([list('a', true)])?.id).toBe('a')
  })
})
