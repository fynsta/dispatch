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

describe('the plan calendar in Settings', () => {
  const accounts = [{ id: 'work', label: 'Work', email: 'ana@example.com', kind: 'google', color: 145, calendar: true }] as unknown as Account[]
  const calendars = [
    { id: 'work:plan', source: 'work', name: 'Plan', color: null, writable: true, hidden: false },
    { id: 'team', source: 'subscription', name: 'Team', color: null, writable: false, hidden: false },
  ] as CalendarInfo[]
  const shown = (props: Pick<Parameters<typeof CalendarSettings>[0], 'plan' | 'onPlan' | 'onBatches' | 'moves' | 'onMoves' | 'moveHours' | 'onMoveHours'>) =>
    render(<CalendarSettings accounts={accounts} calendars={calendars} onZone={() => {}} weekStart={1} onWeekStart={() => {}} doneHidden declinedHidden onSubscribe={() => {}} onChanged={async () => {}} onPlan={() => {}} onBatches={() => {}} moves moveHours={['08:00', '22:00']} onMoves={() => {}} onMoveHours={() => {}} {...props} />)

  it('is picked among the calendars Dispatch can change', () => {
    const onPlan = vi.fn()
    shown({ onPlan })
    const choice = screen.getByRole('radiogroup', { name: 'Plan calendar' })
    expect([...choice.querySelectorAll('[role=radio]')].map((option) => option.textContent)).toEqual(['None', 'Work · Plan'])
    expect(screen.queryByRole('combobox', { name: 'Batch 1' })).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Work · Plan' }))
    expect(onPlan).toHaveBeenCalledWith('work:plan')
  })

  it('sets when the day’s batches start once one is picked', () => {
    const onBatches = vi.fn()
    shown({ plan: 'work:plan', onBatches })
    expect(screen.getByRole('combobox', { name: 'Batch 1' })).toHaveAttribute('data-value', '09:00')
    const second = screen.getByRole('combobox', { name: 'Batch 2' })
    fireEvent.focus(second)
    fireEvent.change(second, { target: { value: '14:00' } })
    fireEvent.keyDown(second, { key: 'Enter' })
    expect(onBatches).toHaveBeenCalledWith(['09:00', '14:00'])
  })

  const pickTime = (name: string, time: string) => {
    const picker = screen.getByRole('combobox', { name })
    fireEvent.focus(picker)
    fireEvent.change(picker, { target: { value: time } })
    fireEvent.keyDown(picker, { key: 'Enter' })
  }

  it('moves what is not done when switched on, between the hours it is given', () => {
    const [onMoves, onMoveHours] = [vi.fn(), vi.fn()]
    shown({ plan: 'work:plan', onMoves, onMoveHours })
    const moves = screen.getByRole('switch', { name: 'Move what is not done to the next free time' })
    expect(moves).toBeChecked()
    expect(screen.getByRole('combobox', { name: 'From' })).toHaveAttribute('data-value', '08:00')
    expect(screen.getByRole('combobox', { name: 'Until' })).toHaveAttribute('data-value', '22:00')
    pickTime('Until', '20:30')
    expect(onMoveHours).toHaveBeenLastCalledWith(['08:00', '20:30'])
    fireEvent.click(moves)
    expect(onMoves).toHaveBeenCalledWith(false)
  })

  it('keeps the hours’ start before their end', () => {
    const onMoveHours = vi.fn()
    shown({ plan: 'work:plan', onMoveHours })
    pickTime('From', '22:30')
    expect(onMoveHours).toHaveBeenLastCalledWith(['22:30', '23:45'])
    pickTime('Until', '07:00')
    expect(onMoveHours).toHaveBeenLastCalledWith(['00:00', '07:00'])
  })

  it('asks for no hours while nothing is moved, nor without a plan calendar', () => {
    const { unmount } = shown({ plan: 'work:plan', moves: false })
    expect(screen.getByRole('switch', { name: 'Move what is not done to the next free time' })).not.toBeChecked()
    expect(screen.queryByRole('combobox', { name: 'From' })).toBeNull()
    unmount()
    shown({})
    expect(screen.queryByRole('switch', { name: 'Move what is not done to the next free time' })).toBeNull()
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
