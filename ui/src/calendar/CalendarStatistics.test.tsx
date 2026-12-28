import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnsweringWorker } from '../../../test/answering-worker'
import { FakeServer, occurrence, Refusal } from '../../../test/fake-backend'
import { CalendarStatistics } from './CalendarStatistics'
import { BEGUN, type Search, type SearchMessage } from './matching'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarInfo } from '../../../server/api/calendar.ts'

const now = new Date(2026, 9, 21, 10, 15)
const at = (month: number, day: number, hour = 18) => new Date(2026, month - 1, day, hour).toISOString()
const hour = (month: number, day: number, title: string, fields = {}) => occurrence(title, at(month, day), at(month, day, 19), { calendar: 'home', ...fields })

const calendar = (id: string, source: string, name: string, fields = {}) => ({ id, source, name, color: null, writable: true, hidden: false, ...fields }) as CalendarInfo
const accounts = [
  { id: 'a1', label: 'Home', email: 'mila@example.com', kind: 'google' },
  { id: 'a2', label: 'Work', email: 'mila@northwind.example', kind: 'microsoft' },
] as unknown as Account[]
const calendars = [calendar('home', 'a1', 'Sport'), calendar('work', 'a2', 'Team'), calendar('old', 'a1', 'Archive', { hidden: true })]

const searches: HeldWorker[] = []
class HeldWorker {
  term = ''
  ended = false
  onmessage: ((message: { data: SearchMessage }) => void) | null = null
  onerror: (() => void) | null = null
  onmessageerror: (() => void) | null = null
  postMessage({ term }: Search) {
    this.term = term
    searches.push(this)
  }
  terminate() {
    this.ended = true
  }
  says(data: SearchMessage) {
    act(() => this.onmessage?.({ data }))
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now })
  vi.stubGlobal('Worker', AnsweringWorker)
  searches.length = 0
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function shown(change: (server: FakeServer) => void = () => {}) {
  const server = new FakeServer({ accounts: [] })
  server.calendars = calendars
  server.occurrences = [
    hour(8, 24, 'Gym'),
    hour(9, 14, 'Gym with Tom'),
    hour(10, 19, 'GYM'),
    hour(10, 19, 'Lunch'),
    hour(10, 11, 'Gym', { calendar: 'work' }),
    hour(10, 13, 'Gym', { status: 'cancelled' }),
    hour(10, 14, 'Gym', { answer: 'declined' }),
    hour(10, 21, 'Gym'),
    hour(10, 22, 'Gym'),
  ]
  change(server)
  server.install()
  const dialog = (version: number) => <CalendarStatistics accounts={accounts} calendars={calendars} version={version} onClose={() => {}} />
  const { rerender } = render(dialog(1))
  return { server, changed: () => rerender(dialog(2)) }
}

const search = (term: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Search term' }), { target: { value: term } })
const rows = (name: string) => within(screen.getByRole('list', { name })).getAllByRole('listitem').map((row) => row.textContent)
const pick = (name: string) => fireEvent.change(screen.getByRole('combobox', { name: 'Calendar' }), { target: { value: name } })
const flip = (name: string) => fireEvent.click(screen.getByRole('switch', { name }))
const months = (n: string) => {
  fireEvent.click(screen.getByRole('radio', { name: 'Last months' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Number of months' }), { target: { value: n } })
}

describe('the calendar statistics', () => {
  it('count the events whose title matches in the last 365 days, and average them', async () => {
    shown()
    search('gym')
    expect(await screen.findByText('4 matches')).toBeTruthy()
    expect(screen.getByText(/Oct 21, 2025 – .*Oct 21, 2026 · 365 days/)).toBeTruthy()
    expect(screen.getByText('0.08 a week')).toBeTruthy()
    expect(screen.getByText('0.33 a month')).toBeTruthy()
  })

  it('leave out what was canceled or declined, and what lies after now', async () => {
    shown()
    search('^gym$')
    expect(await screen.findByText('3 matches')).toBeTruthy()
  })

  it('say when the term is no pattern', async () => {
    shown()
    search('gym(')
    expect(await screen.findByRole('alert')).toHaveTextContent('That is not a search pattern: try “gym” or “^gym$”.')
    expect(screen.getByRole('textbox', { name: 'Search term' })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByText(/\d match/)).toBeNull()
  })

  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const spinner = () => document.querySelector('.spinner')
  const results = () => document.querySelector('.statistics-results')
  const heldSearch = async (term: string) => {
    vi.useFakeTimers({ now })
    vi.stubGlobal('Worker', HeldWorker)
    const opened = shown()
    search(term)
    await pass(300)
    return opened
  }

  it('say when a pattern takes too long, and end its search', async () => {
    await heldSearch('gym')
    searches[0].says(BEGUN)
    await pass(900)
    expect(spinner()).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    await pass(100)
    expect(screen.getByRole('alert')).toHaveTextContent('That pattern takes too long: try a simpler one.')
    expect(spinner()).toBeNull()
    expect(results()).toBeNull()
    expect(searches.map(({ term, ended }) => [term, ended])).toEqual([['gym', true]])
  })

  it('time a search only once it has begun', async () => {
    await heldSearch('gym')
    await pass(3000)
    expect(screen.queryByRole('alert')).toBeNull()
    searches[0].says(BEGUN)
    searches[0].says([0, 1])
    expect(screen.getByText('2 matches')).toBeTruthy()
    await pass(3000)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('leave out an answer that comes after the limit', async () => {
    await heldSearch('gym')
    searches[0].says(BEGUN)
    await pass(1000)
    searches[0].says([0, 1])
    expect(screen.getByRole('alert')).toHaveTextContent('That pattern takes too long')
    expect(results()).toBeNull()
  })

  it.each(['onerror', 'onmessageerror'] as const)('say when the search itself fails (%s)', async (failure) => {
    await heldSearch('gym')
    act(() => searches[0][failure]?.())
    expect(screen.getByRole('alert')).toHaveTextContent('The titles could not be searched. Restart Dispatch and try again.')
    expect(spinner()).toBeNull()
    expect(searches[0].ended).toBe(true)
  })

  it('count again once a term that took too long is changed', async () => {
    await heldSearch('gym')
    searches[0].says(BEGUN)
    await pass(1000)
    expect(screen.getByRole('alert')).toBeTruthy()
    search('tom')
    expect(screen.queryByRole('alert')).toBeNull()
    searches[1].says([1])
    expect(screen.getByText('1 match')).toBeTruthy()
  })

  it('end the search before when the term changes', async () => {
    await heldSearch('gym')
    search('tom')
    expect(searches.map(({ term, ended }) => [term, ended])).toEqual([['gym', true], ['tom', false]])
  })

  it('start no search for a term that is no pattern', async () => {
    await heldSearch('gym(')
    expect(searches).toEqual([])
  })

  it('keep the last results, marked as busy, while the next term is searched', async () => {
    await heldSearch('gym')
    searches[0].says([0, 1])
    expect(results()).not.toHaveAttribute('aria-busy')
    search('tom')
    expect(screen.getByText('2 matches')).toBeTruthy()
    expect(results()).toHaveAttribute('aria-busy', 'true')
    expect(spinner()).toBeNull()
    searches[1].says([1])
    expect(screen.getByText('1 match')).toBeTruthy()
    expect(results()).not.toHaveAttribute('aria-busy')
  })

  it('take counts from before the calendars were read again as no answer', async () => {
    const { changed } = await heldSearch('gym')
    searches[0].says([0, 1])
    changed()
    await pass(300)
    expect(screen.getByText('2 matches')).toBeTruthy()
    expect(results()).toHaveAttribute('aria-busy', 'true')
    searches[1].says(BEGUN)
    await pass(1000)
    expect(screen.getByRole('alert')).toHaveTextContent('That pattern takes too long')
    expect(results()).toBeNull()
  })

  it('show no counts of another calendar while the one picked is searched', async () => {
    await heldSearch('gym')
    searches[0].says([0, 1])
    pick('work')
    expect(results()).toBeNull()
    expect(spinner()).toBeTruthy()
  })

  it('show the range and no more when nothing matches', async () => {
    shown()
    search('swim')
    expect(await screen.findByText('0 matches')).toBeTruthy()
    expect(screen.getByText(/365 days/)).toBeTruthy()
    expect(screen.queryByText(/a week/)).toBeNull()
    expect(screen.queryByRole('list', { name: 'By weekday' })).toBeNull()
  })

  it('count by weekday, Monday first', async () => {
    shown()
    search('gym')
    await screen.findByText('4 matches')
    expect(rows('By weekday')).toEqual(['Monday3', 'Tuesday0', 'Wednesday0', 'Thursday0', 'Friday0', 'Saturday0', 'Sunday1'])
  })

  it('give each month its average a week and its count when months are asked for', async () => {
    shown()
    search('gym')
    months('2')
    expect(await screen.findByText('2.00 a month')).toBeTruthy()
    expect(screen.getByText('4 matches')).toBeTruthy()
    expect(rows('Average a week, by month')).toEqual(['Aug0.7 1 match', 'Sep0.2 1 match', 'Oct0.7 2 matches'])
  })

  it('name the year of each month when the range lies in two', async () => {
    shown()
    search('gym')
    months('12')
    await screen.findByText('0.33 a month')
    expect(rows('Average a week, by month').filter((row) => /Oct/.test(row))).toEqual(['Oct ’250.0 0 matches', 'Oct ’260.7 2 matches'])
  })

  it('refuse a number of days that is none from 1 to a hundred years', async () => {
    shown()
    search('gym')
    await screen.findByText('4 matches')
    for (const typed of ['0', '1.5', '36501']) {
      fireEvent.change(screen.getByRole('textbox', { name: 'Number of days' }), { target: { value: typed } })
      expect(await screen.findByRole('alert')).toHaveTextContent('Enter a whole number from 1 to 36,500.')
      expect(screen.queryByText(/\d match/)).toBeNull()
    }
  })

  it('refuse a number of months that is none from 1 to a hundred years', async () => {
    shown()
    search('gym')
    months('0')
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a whole number from 1 to 1,200.')
  })

  it('count the whole of the last day between two dates', async () => {
    shown()
    search('gym')
    await screen.findByText('4 matches')
    fireEvent.click(screen.getByRole('radio', { name: 'Dates' }))
    expect(await screen.findByText('5 matches')).toBeTruthy()
    expect(screen.getByText(/Oct 21, 2025 – .*Oct 21, 2026 · 366 days/)).toBeTruthy()
  })

  it('offer the calendars that are shown, and count one when it is picked', async () => {
    shown()
    search('gym')
    await screen.findByText('4 matches')
    expect(within(screen.getByRole('combobox', { name: 'Calendar' })).getAllByRole('option').map((option) => option.textContent)).toEqual(['All calendars', 'Home · Sport', 'Work · Team'])
    pick('work')
    expect(await screen.findByText('1 match')).toBeTruthy()
  })

  it('count an event that is in the picked calendar too, and list it as that calendar’s', async () => {
    shown((server) => server.occurrences.push(hour(10, 5, 'Climbing', { alsoIn: ['work'] })))
    search('climb')
    pick('work')
    flip('Show events')
    expect(await screen.findByText('1 match')).toBeTruthy()
    expect(rows('Matching events')).toEqual([expect.stringMatching(/Climbing.*Work · Team$/)])
  })

  it('count from the first match when asked', async () => {
    shown()
    search('tom')
    await screen.findByText(/365 days/)
    flip('Count from the first match')
    expect(await screen.findByText(/Sep 14, 2026 – .*Oct 21, 2026 · 36 days/)).toBeTruthy()
    expect(screen.getByText('0.19 a week')).toBeTruthy()
  })

  it('list the events when asked, with their day, time, title and calendar', async () => {
    shown()
    search('tom|^gym$')
    await screen.findByText('4 matches')
    expect(screen.queryByRole('list', { name: 'Matching events' })).toBeNull()
    flip('Show events')
    expect(rows('Matching events')[1]).toMatch(/^Mon, Sep 14, 2026.*6:00.*7:00.*Gym with Tom.*Sport$/)
    expect(rows('Matching events')).toHaveLength(4)
  })

  it('list the first 500 events, and say how many more there are', async () => {
    shown((server) => (server.occurrences = Array.from({ length: 502 }, (_, n) => occurrence('Run', new Date(2026, 8, 1, 0, n).toISOString(), new Date(2026, 8, 1, 0, n + 1).toISOString(), { calendar: 'home' }))))
    search('run')
    flip('Show events')
    expect(await screen.findByText('502 matches')).toBeTruthy()
    expect(rows('Matching events')).toHaveLength(500)
    expect(screen.getByText('and 2 more events')).toBeTruthy()
  })

  const lastDays = (n: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Number of days' }), { target: { value: n } })

  it('say that Outlook calendars hold no events from more than a year ago, when the range goes further back', async () => {
    shown()
    search('gym')
    await screen.findByText('4 matches')
    const note = 'Events in Outlook calendars from more than a year ago are not counted.'
    expect(screen.queryByText(note)).toBeNull()
    lastDays('391')
    await screen.findByText(/391 days/)
    expect(screen.getByText(note)).toBeTruthy()
    flip('Count from the first match')
    await screen.findByText(/57 days/)
    expect(screen.getByText(note)).toBeTruthy()
    lastDays('390')
    await screen.findByText(/57 days/)
    expect(screen.queryByText(note)).toBeNull()
  })

  it('say nothing of Outlook when none of its calendars is counted', async () => {
    shown()
    search('gym')
    lastDays('500')
    await screen.findByText('4 matches')
    pick('home')
    await screen.findByText('3 matches')
    expect(screen.queryByText(/Outlook/)).toBeNull()
  })

  it('ask for the events of the range once, however the term changes', async () => {
    const { server } = shown()
    search('gym')
    await screen.findByText('4 matches')
    search('lunch')
    await screen.findByText('1 match')
    expect(server.requests('GET occurrences')).toHaveLength(1)
  })

  it('keep showing what they counted while the calendars are read again', async () => {
    const { server, changed } = shown()
    search('gym')
    await screen.findByText('4 matches')
    server.occurrences.push(hour(10, 20, 'Gym'))
    changed()
    expect(screen.getByText('4 matches')).toBeTruthy()
    expect(await screen.findByText('5 matches')).toBeTruthy()
  })

  it('say why the events could not be read', async () => {
    shown((server) => server.on('GET occurrences', () => {
      throw new Refusal('The calendars could not be read.')
    }))
    search('gym')
    expect(await screen.findByRole('alert')).toHaveTextContent('The calendars could not be read.')
    await waitFor(() => expect(document.querySelector('.spinner')).toBeNull())
  })
})
