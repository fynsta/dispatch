import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeServer } from '../../../test/fake-backend'
import { FOLDER_COLORS } from '../../../server/mail/foldercolors.ts'
import { dayKey } from '../../../server/text/dates.ts'
import { calendarName } from './calendar'
import { colorOf } from '../placing'
import { CalendarSettings } from './Calendars'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarInfo, HoursByWeekday } from '../../../server/api/calendar.ts'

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
  const HOURS: HoursByWeekday = { 0: [], 1: [['08:00', '22:00']], 2: [], 3: [], 4: [], 5: [], 6: [] }
  const accounts = [{ id: 'work', label: 'Work', email: 'ana@example.com', kind: 'google', color: 145, calendar: true }] as unknown as Account[]
  const calendars = [
    { id: 'work:plan', source: 'work', name: 'Plan', color: null, writable: true, hidden: false },
    { id: 'team', source: 'subscription', name: 'Team', color: null, writable: false, hidden: false },
  ] as CalendarInfo[]
  const shown = (props: Pick<Parameters<typeof CalendarSettings>[0], 'plan' | 'onPlan' | 'onBatches' | 'moves' | 'onMoves' | 'moveHours' | 'onMoveHours' | 'daysOff' | 'onDaysOff'> & { weekStart?: number }) =>
    render(<CalendarSettings accounts={accounts} calendars={calendars} onZone={() => {}} weekStart={1} onWeekStart={() => {}} doneHidden declinedHidden onSubscribe={() => {}} onChanged={async () => {}} onPlan={() => {}} onBatches={() => {}} moves moveHours={HOURS} onMoves={() => {}} onMoveHours={() => {}} {...props} />)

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
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...HOURS, 1: [['08:00', '20:30']] })
    fireEvent.click(moves)
    expect(onMoves).toHaveBeenCalledWith(false)
  })

  it('keeps the hours’ start before their end', () => {
    const onMoveHours = vi.fn()
    shown({ plan: 'work:plan', onMoveHours })
    pickTime('From', '22:30')
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...HOURS, 1: [['22:30', '23:45']] })
    pickTime('Until', '07:00')
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...HOURS, 1: [['00:00', '07:00']] })
  })

  it('takes another pair of hours at a click, and keeps the only one it has', () => {
    const onMoveHours = vi.fn()
    shown({ plan: 'work:plan', onMoveHours })
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add hours on Monday' }))
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...HOURS, 1: [['08:00', '22:00'], ['13:00', '17:00']] })
  })

  it('changes and gives up the pair of hours it is asked to, and leaves the others', () => {
    const onMoveHours = vi.fn()
    shown({ plan: 'work:plan', onMoveHours, moveHours: { ...HOURS, 1: [['08:00', '12:00'], ['18:00', '22:00']] } })
    const evening = within(screen.getByRole('group', { name: '18:00 – 22:00' }))
    const pick = (picker: HTMLElement, time: string) => (fireEvent.focus(picker), fireEvent.change(picker, { target: { value: time } }), fireEvent.keyDown(picker, { key: 'Enter' }))
    pick(evening.getByRole('combobox', { name: 'Until' }), '21:00')
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...HOURS, 1: [['08:00', '12:00'], ['18:00', '21:00']] })
    pick(evening.getByRole('combobox', { name: 'From' }), '19:00')
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...HOURS, 1: [['08:00', '12:00'], ['19:00', '22:00']] })
    fireEvent.click(screen.getByRole('button', { name: 'Remove 18:00 – 22:00' }))
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...HOURS, 1: [['08:00', '12:00']] })
  })

  it('has a row for each weekday, from the day the week starts on', () => {
    shown({ plan: 'work:plan', weekStart: 6 })
    const days = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
    const hours = within(screen.getByRole('group', { name: 'Hours for moving' }))
    expect(hours.getAllByRole('checkbox').map((day) => day.parentElement?.textContent)).toEqual(days)
    expect(hours.getAllByText('Nothing is moved')).toHaveLength(6)
  })

  it('leaves a weekday without hours when it is unticked, and gives it 08:00 to 22:00 when it is ticked', () => {
    const onMoveHours = vi.fn()
    shown({ plan: 'work:plan', onMoveHours })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Monday' }))
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...HOURS, 1: [] })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Saturday' }))
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...HOURS, 6: [['08:00', '22:00']] })
  })

  it('changes the hours of the weekday a time is picked for alone', () => {
    const onMoveHours = vi.fn()
    const hours: HoursByWeekday = { ...HOURS, 5: [['08:00', '21:00']] }
    shown({ plan: 'work:plan', onMoveHours, moveHours: hours })
    const picker = within(screen.getByRole('group', { name: '08:00 – 21:00' })).getByRole('combobox', { name: 'Until' })
    fireEvent.focus(picker)
    fireEvent.change(picker, { target: { value: '16:00' } })
    fireEvent.keyDown(picker, { key: 'Enter' })
    expect(onMoveHours).toHaveBeenLastCalledWith({ ...hours, 5: [['08:00', '16:00']] })
  })

  describe('days on which nothing is moved', () => {
    const [christmas, easter] = [{ from: '2026-12-24', to: '2026-12-26' }, { from: '2027-03-26', to: '2027-03-29' }]

    it('begin as today, after the ones there are', () => {
      const onDaysOff = vi.fn()
      const { unmount } = shown({ plan: 'work:plan', daysOff: [], onDaysOff })
      expect(screen.getByText('No days off yet.')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: /Add days off/ }))
      const today = dayKey(new Date())
      expect(onDaysOff).toHaveBeenLastCalledWith([{ from: today, to: today }])
      unmount()
      shown({ plan: 'work:plan', daysOff: [christmas], onDaysOff })
      fireEvent.click(screen.getByRole('button', { name: /Add days off/ }))
      expect(onDaysOff).toHaveBeenLastCalledWith([christmas, { from: today, to: today }])
    })

    it('are changed where they are listed, so that they are never gone meanwhile', () => {
      const onDaysOff = vi.fn()
      shown({ plan: 'work:plan', daysOff: [christmas, easter], onDaysOff })
      fireEvent.click(screen.getAllByRole('button', { name: 'Last day off' })[1])
      fireEvent.click(screen.getByRole('gridcell', { name: 'Tuesday, March 30, 2027' }))
      expect(onDaysOff).toHaveBeenLastCalledWith([christmas, { from: '2027-03-26', to: '2027-03-30' }])
    })

    it('end with their first day when that is set after their last', () => {
      const onDaysOff = vi.fn()
      shown({ plan: 'work:plan', daysOff: [christmas], onDaysOff })
      fireEvent.click(screen.getByRole('button', { name: 'First day off' }))
      fireEvent.click(screen.getByRole('gridcell', { name: 'Thursday, December 31, 2026' }))
      expect(onDaysOff).toHaveBeenLastCalledWith([{ from: '2026-12-31', to: '2026-12-31' }])
    })

    it('come back every year when ticked', () => {
      const onDaysOff = vi.fn()
      shown({ plan: 'work:plan', daysOff: [christmas, easter], onDaysOff })
      fireEvent.click(screen.getAllByRole('checkbox', { name: 'Every year' })[0])
      expect(onDaysOff).toHaveBeenLastCalledWith([{ ...christmas, yearly: true }, easter])
    })

    it('still come back every year when their first or last day changes', () => {
      const onDaysOff = vi.fn()
      shown({ plan: 'work:plan', daysOff: [{ ...christmas, yearly: true }], onDaysOff })
      expect(screen.getByRole('checkbox', { name: 'Every year' })).toBeChecked()
      fireEvent.click(screen.getByRole('button', { name: 'First day off' }))
      fireEvent.click(screen.getByRole('gridcell', { name: 'Wednesday, December 23, 2026' }))
      expect(onDaysOff).toHaveBeenLastCalledWith([{ from: '2026-12-23', to: '2026-12-26', yearly: true }])
      fireEvent.click(screen.getByRole('button', { name: 'Last day off' }))
      fireEvent.click(screen.getByRole('gridcell', { name: 'Sunday, December 27, 2026' }))
      expect(onDaysOff).toHaveBeenLastCalledWith([{ from: '2026-12-24', to: '2026-12-27', yearly: true }])
    })

    it('are given up one range at a time', () => {
      const onDaysOff = vi.fn()
      shown({ plan: 'work:plan', daysOff: [christmas, easter], onDaysOff })
      fireEvent.click(screen.getAllByRole('button', { name: /^Remove / })[1])
      expect(onDaysOff).toHaveBeenLastCalledWith([christmas])
    })
  })

  it('asks for no days off while nothing is moved', () => {
    shown({ plan: 'work:plan', moves: false, daysOff: [], onDaysOff: () => {} })
    expect(screen.queryByRole('button', { name: /Add days off/ })).toBeNull()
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
