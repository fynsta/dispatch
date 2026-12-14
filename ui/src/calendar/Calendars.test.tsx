import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeServer } from '../../../test/fake-backend'
import { FOLDER_COLORS } from '../../../server/mail/foldercolors.ts'
import { calendarName } from './calendar'
import { colorOf } from '../placing'
import { CalendarSettings } from './Calendars'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarInfo } from '../../../server/api/calendar.ts'

afterEach(() => (cleanup(), vi.unstubAllGlobals()))

describe('a calendar’s color in Settings', () => {
  it('is the color it shows with, its account’s when it has none of its own', () => {
    const accounts = [{ id: 'work', label: 'Work', email: 'ana@example.com', kind: 'google', color: 145, calendar: true }] as unknown as Account[]
    const home = { id: 'work:home', source: 'work', name: 'Home', color: null, writable: true, hidden: false } as CalendarInfo
    render(<CalendarSettings accounts={accounts} calendars={[home]} onZone={() => {}} weekStart={1} onWeekStart={() => {}} doneHidden declinedHidden onSubscribe={() => {}} onChanged={async () => {}} />)
    expect(screen.getByRole('button', { name: 'Color of Home' })).toHaveStyle({ background: colorOf(home, accounts) })
  })

  it('is picked from the named colors', async () => {
    const server = new FakeServer({ accounts: [] }).install()
    const home = { id: 'home', source: 'subscription', name: 'Home', color: null, writable: false, hidden: false } as CalendarInfo
    render(<CalendarSettings accounts={[]} calendars={[home]} onZone={() => {}} weekStart={1} onWeekStart={() => {}} doneHidden declinedHidden onSubscribe={() => {}} onChanged={async () => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Color of Home' }))
    fireEvent.click(screen.getByText('Red'))
    await waitFor(() => expect(server.requests('PATCH calendars/home')[0]?.body).toEqual({ color: FOLDER_COLORS[0].shown }))
  })
})

describe('a calendar’s name beside other accounts’', () => {
  const accounts = [{ id: 'work', label: 'Work', email: 'ana@example.com' }] as Account[]

  it('is the account’s name alone for its default calendar, whatever its provider calls it', () => {
    expect(calendarName({ source: 'work', name: 'Calendar', main: true }, accounts)).toBe('Work')
    expect(calendarName({ source: 'work', name: 'ana@example.com', main: true }, accounts)).toBe('Work')
  })

  it('names its default calendar as renamed in Dispatch', () => {
    expect(calendarName({ source: 'work', name: 'Family', main: true, named: true }, accounts)).toBe('Work · Family')
  })

  it('names the account and the calendar for any other', () => {
    expect(calendarName({ source: 'work', name: 'Team' }, accounts)).toBe('Work · Team')
    expect(calendarName({ source: 'subscription', name: 'Holidays' }, accounts)).toBe('Holidays')
  })
})
