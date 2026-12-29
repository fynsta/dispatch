import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { account, emit, FakeServer, mail, occurrence, Refusal } from '../../test/fake-backend'
import { dragTo, firstShown, opensAboveItsRow, palette, railItem, subjects, title } from '../../test/app'
import { App } from './App'
import { STANDARD_HOUR } from './calendar/grid'
import { fixedDay } from './times'

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }

let today = new Date()
beforeEach(() => (today = new Date()))
const at = (days: number, hour: number, minute = 0) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hour, minute).toISOString()
const dayOf = (days: number) => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function withCalendar() {
  const server = new FakeServer({ accounts: [me], mail: [mail({ subject: 'Lunch on Friday?', from: anna })] })
  server.calendars = [{ id: 'c1', source: 'subscription', name: 'Team', color: '#1badf8', writable: false, hidden: false, error: null, checked: null, url: 'https://team.example/cal.ics' }]
  server.occurrences = [
    occurrence('Standup', at(0, 9), at(0, 9, 15), { repeats: true }),
    occurrence('Planning', at(0, 14), at(0, 15), { location: 'Room 4' }),
    occurrence('Holiday', dayOf(1), dayOf(2), { busy: false }),
    occurrence('Review', at(1, 10), at(1, 11), { answer: 'declined', busy: false }),
  ]
  server.eventDetails['Planning@' + at(0, 14)] = { description: 'Agenda: https://docs.example/plan', meeting: 'https://meet.google.com/abc-defg-hij', attendees: [{ name: 'Anna', address: 'anna@example.com', status: 'accepted' }, { name: '', address: 'me@example.com', status: 'tentative', me: true }] }
  return server
}

async function start(server = withCalendar()) {
  server.install()
  render(<App />)
  await waitFor(() => expect(firstShown('.list-row')).toBeTruthy())
  return server
}

const viewRequests = (server: FakeServer) => server.requests('GET occurrences').filter((c) => Date.parse(c.params.get('to')!) - Date.parse(c.params.get('from')!) > 30 * 60_000)
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const go = (key: string) => (press('g'), press(key))
const pickRepeat = (typed: string) => {
  const field = screen.getByRole('textbox', { name: 'How it repeats' })
  fireEvent.change(field, { target: { value: typed } })
  fireEvent.keyDown(field, { key: 'Enter' })
}
const agendaRows = () => [...document.querySelectorAll('.agenda-row .agenda-what')].map((n) => n.textContent)

afterEach(() => {
  vi.useRealTimers()
})

describe('the calendar’s sidebar', () => {
  it('hides a calendar and shows it again', async () => {
    const server = await start()
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    const team = within(sidebar).getByRole('button', { name: 'Team' })
    expect(team).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(team)
    await waitFor(() => expect(server.requests('PATCH calendars/c1')[0]?.body).toEqual({ hidden: true }))
    await waitFor(() => expect(within(sidebar).getByRole('button', { name: 'Team' })).toHaveAttribute('aria-pressed', 'false'))
    fireEvent.click(within(sidebar).getByRole('button', { name: 'Team' }))
    await waitFor(() => expect(server.requests('PATCH calendars/c1')[1]?.body).toEqual({ hidden: false }))
    fireEvent.click(within(sidebar).getByRole('button', { name: 'Month after' }))
    const next = new Date(today.getFullYear(), today.getMonth() + 1, 15)
    fireEvent.click(within(sidebar).getByRole('gridcell', { name: next.toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) }))
    await waitFor(() => expect(document.querySelector('.section-head-heading')?.textContent).toContain(next.toLocaleDateString('en', { month: 'long' })))
  })

  it('orders accounts and calendars by dragging, the accounts in Mail too', async () => {
    const server = withCalendar()
    server.accounts.push(account('a2', 'me@work.org', 'Work'))
    const calendar = (id: string, source: string, name: string) => ({ ...server.calendars[0], id, source, name, url: undefined })
    server.calendars.push(calendar('k1', 'a1', 'Home'), calendar('k2', 'a1', 'Family'), calendar('k3', 'a2', 'Office'))
    await start(server)
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    const groups = () => [...sidebar.querySelectorAll<HTMLElement>('.nav-group')].filter((g) => g.querySelector('.nav-group-head'))
    const heads = () => groups().map((g) => g.querySelector('.nav-group-head .name')!.textContent)
    const calendarNamed = (name: string) => within(sidebar).getByRole('button', { name })
    await waitFor(() => expect(heads()).toEqual(['me@example.com', 'me@work.org', 'Subscriptions', 'On this Mac']))

    fireEvent.dragStart(groups()[1].querySelector('.nav-group-head')!)
    dragTo('dragover', groups()[0], 0)
    expect(groups()[0]).toHaveClass('drop-before')
    dragTo('dragover', calendarNamed('Home'), 0)
    expect(calendarNamed('Home')).not.toHaveClass('drop-before')
    dragTo('dragover', groups()[0], 0)
    dragTo('drop', groups()[0], 0)
    expect(heads()).toEqual(['me@work.org', 'me@example.com', 'Subscriptions', 'On this Mac'])
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { accounts: ['a2', 'a1'] } })

    fireEvent.dragStart(calendarNamed('Family'))
    dragTo('dragover', calendarNamed('Office'), 0)
    expect(calendarNamed('Office')).not.toHaveClass('drop-before')
    dragTo('dragover', calendarNamed('Home'), 0)
    dragTo('drop', calendarNamed('Home'), 0)
    expect([...groups()[1].querySelectorAll('.item .name')].map((n) => n.textContent)).toEqual(['Family', 'Home'])
    expect(server.requests('POST settings').at(-1)!.body.sidebar.order.calendars).toEqual(['c1', 'k2', 'k1', 'k3'])

    go('i')
    await waitFor(() => expect([...document.querySelectorAll('.nav-group:not(.sidebar-together) .nav-group-head .name')].map((n) => n.textContent)).toEqual(['me@work.org', 'me@example.com']))
  })

  it('heads an account’s one task list named as the account with the account', async () => {
    const server = withCalendar()
    server.taskLists.push({ ...server.taskLists[0], id: 'mine', source: 'a1', kind: 'caldav', name: 'me@example.com' })
    await start(server)
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    const account = await waitFor(() => within(sidebar).getByRole('button', { name: 'me@example.com', pressed: true }).closest<HTMLElement>('.nav-group')!)
    expect(account.querySelector('.nav-group-head .name')?.textContent).toBe('me@example.com')
  })

  it('follows the calendar to the day it shows', async () => {
    await start()
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    const chosen = () => within(sidebar).getByRole('gridcell', { selected: true }).getAttribute('aria-label')
    const named = (d: Date) => d.toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    expect(chosen()).toBe(named(today))
    for (let i = 0; i < 5; i++) press('ArrowRight')
    const later = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 35)
    await waitFor(() => expect(chosen()).toBe(named(later)))
    press('t')
    await waitFor(() => expect(chosen()).toBe(named(today)))
  })

  it('renames and colors a calendar from its right-click menu', async () => {
    const server = await start()
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    fireEvent.contextMenu(within(sidebar).getByRole('button', { name: 'Team' }), { clientX: 40, clientY: 80 })
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Show only this', 'Rename…', 'Color…', 'Hide', 'Fetch now', 'Unsubscribe…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    const field = screen.getByPlaceholderText('New name for Team…')
    fireEvent.change(field, { target: { value: 'Crew' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(server.requests('PATCH calendars/c1')[0]?.body).toEqual({ name: 'Crew' }))
    fireEvent.contextMenu(await within(sidebar).findByRole('button', { name: 'Crew' }), { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Color…' }))
    fireEvent.click(screen.getByText('Green'))
    await waitFor(() => expect(server.requests('PATCH calendars/c1')[1]?.body).toEqual({ color: '#0f9d58' }))
  })

  it('shows only one calendar, or hides an account’s', async () => {
    const server = withCalendar()
    server.calendars.push({ ...server.calendars[0], id: 'k1', source: 'a1', name: 'Home', writable: true, url: undefined }, { ...server.calendars[0], id: 'k2', source: 'a1', name: 'Family', url: undefined })
    await start(server)
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    const shown = () => within(sidebar).getAllByRole('button', { pressed: true }).map((b) => b.textContent)
    const menuOf = (target: HTMLElement) => (fireEvent.contextMenu(target, { clientX: 40, clientY: 80 }), screen.getAllByRole('menuitem').map((b) => b.textContent))

    expect(menuOf(within(sidebar).getByRole('button', { name: 'Home' }))).toEqual(['New event in it…', 'Show only this', 'Rename…', 'Color…', 'Hide', 'Fetch now'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show only this' }))
    await waitFor(() => expect(shown()).toEqual(['Home']))
    expect(menuOf(within(sidebar).getByRole('button', { name: 'Home' }))).toContain('Show all')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show all' }))
    await waitFor(() => expect(shown()).toEqual(['Home', 'Family', 'Team', 'Tasks']))

    const head = [...sidebar.querySelectorAll<HTMLElement>('.nav-group-head')].find((h) => h.textContent?.includes('me@example.com'))!
    expect(menuOf(head)).toEqual(['Hide all', 'Fetch now'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fetch now' }))
    await waitFor(() => expect(server.requests('POST calendars/refresh').map((r) => r.body)).toEqual([{ id: 'k1' }, { id: 'k2' }]))
    menuOf(head)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide all' }))
    await waitFor(() => expect(shown()).toEqual(['Team', 'Tasks']))
  })

  it('tries mail and calendars again from either section’s menu', async () => {
    const server = withCalendar()
    server.calendars[0].error = 'Could not reach it'
    server.outbox = { offline: ['a1'], cutOff: false, waiting: [] }
    await start(server)
    await waitFor(() => expect(railItem(/^Calendar/)).toHaveAccessibleName(/could not be fetched/))
    fireEvent.contextMenu(railItem(/^Calendar/), { clientX: 10, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Try again now' }))
    await waitFor(() => expect(server.requests('POST calendars/refresh').map((r) => r.body)).toEqual([{}]))
    expect(server.requests('POST outbox/retry')).toHaveLength(1)
  })

  it('starts an event in the calendar right-clicked', async () => {
    const server = withCalendar()
    server.calendars.push({ ...server.calendars[0], id: 'k1', source: 'a1', name: 'Home', writable: true, url: undefined })
    await start(server)
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    fireEvent.contextMenu(within(sidebar).getByRole('button', { name: 'Home' }), { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'New event in it…' }))
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    expect(within(editor).getByRole('combobox', { name: 'Calendar' })).toHaveValue('k1')
  })

  it('imports the events of a dropped calendar file into the calendar picked', async () => {
    const server = withCalendar()
    server.calendars.push({ ...server.calendars[0], id: 'k1', source: 'a1', name: 'Home', writable: true, url: undefined }, { ...server.calendars[0], id: 'k2', source: 'a1', name: 'Work', writable: true, url: undefined })
    server.on('POST calendars/k2/import', () => ({ added: 2, known: 0, failed: 1 }))
    await start(server)
    const app = document.querySelector('.app')!
    const file = new File(['BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'], 'concerts.ics', { type: 'text/calendar' })
    const dropped = { dataTransfer: { types: ['Files'], items: [{ kind: 'file', type: 'text/calendar' }], files: [file] } }
    fireEvent.dragOver(app, dropped)
    expect(document.querySelector('.files-over')).toHaveTextContent('Drop to add to a calendar')
    fireEvent.drop(app, dropped)
    await screen.findByPlaceholderText('Add events to…')
    fireEvent.click(palette().getByText('Work'))
    await waitFor(() => expect(server.requests('POST calendars/k2/import').map((r) => r.body)).toEqual([{ files: ['BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'] }]))
    await screen.findByText('Added 2 events to me@example.com · Work (1 couldn’t be read)')
  })

  it('offers to subscribe to a webcal link', async () => {
    await start()
    emit({ type: 'link', url: 'webcal://team.example/cal.ics' })
    expect(await screen.findByPlaceholderText(/Subscribe to a calendar/)).toHaveValue('webcal://team.example/cal.ics')
  })

  it('unsubscribes again with Z', async () => {
    const server = await start()
    emit({ type: 'link', url: 'webcal://holidays.example/cal.ics' })
    fireEvent.submit(await screen.findByPlaceholderText(/Subscribe to a calendar/))
    expect(await screen.findByText('Subscribed to holidays.example')).toBeInTheDocument()
    press('z')
    await waitFor(() => expect(server.calendars.map((c) => c.name)).toEqual(['Team']))
    expect(await screen.findByText('Undone')).toBeInTheDocument()
  })

  it('names the palette’s key as set when there is no calendar to add to', async () => {
    const server = withCalendar()
    server.settings = { ...server.settings, keys: { palette: ['⌘P'] } }
    await start(server)
    press('b')
    expect(await screen.findByText('No calendar to add events to yet. Show an account’s in ⌘P → Manage calendars.')).toBeInTheDocument()
  })

  it('subscribes and unsubscribes', async () => {
    const server = await start()
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    fireEvent.contextMenu(sidebar.querySelector('.sidebar-month')!, { clientX: 40, clientY: 80 })
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Subscribe to a calendar…', 'Manage calendars'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Subscribe to a calendar…' }))
    expect(await screen.findByPlaceholderText(/Subscribe to a calendar/)).toBeInTheDocument()
    press('Escape')

    const subscriptions = [...sidebar.querySelectorAll<HTMLElement>('.nav-group-head')].find((h) => h.textContent?.includes('Subscriptions'))!
    fireEvent.contextMenu(subscriptions, { clientX: 40, clientY: 80 })
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Subscribe to a calendar…', 'Hide all', 'Fetch now'])
    press('Escape')

    fireEvent.contextMenu(within(sidebar).getByRole('button', { name: 'Team' }), { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unsubscribe…' }))
    expect(server.requests('DELETE calendars/c1')).toEqual([])
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Unsubscribe from Team?' })).getByRole('button', { name: /^Unsubscribe/ }))
    await waitFor(() => expect(within(sidebar).queryByRole('button', { name: 'Team' })).toBeNull())
    expect(server.requests('DELETE calendars/c1')).toHaveLength(1)
  })
})

describe('the calendar', () => {
  it('opens with G then C in place of the list', async () => {
    const server = await start()
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    expect(firstShown('.list-row')).toBeNull()
    expect(screen.getByRole('button', { name: 'Calendar' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: /^Week/ })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(document.querySelector('.week-day.today')).toBeTruthy())
    const days = [...document.querySelectorAll('.week-day')]
    const events = days.findIndex((d) => d.classList.contains('today')) < days.length - 1 ? 3 : 2
    await waitFor(() => expect(document.querySelectorAll('.week .event').length).toBeGreaterThanOrEqual(events))
    expect(viewRequests(server)[0].params.get('from')).toBeTruthy()
    fireEvent.click(railItem(/^Mail/))
    await waitFor(() => expect(firstShown('.calendar')).toBeNull())
    expect(firstShown('.list-row')).toBeTruthy()
  })

  it('opens the grid a little above the hour before now', async () => {
    await start()
    go('c')
    await waitFor(() => expect(document.querySelector('.week-grid')).toBeTruthy())
    const hour = new Date().getHours()
    expect((document.querySelector('.week-grid') as HTMLElement).scrollTop).toBe(Math.max(0, (hour - 1) * 64 - 16))
  })

  it('goes back to the inbox under it with G then I', async () => {
    await start()
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    go('i')
    await waitFor(() => expect(firstShown('.calendar')).toBeNull())
    expect(firstShown('.list-row')).toBeTruthy()
  })

  it('lists the agenda with ⌘4', async () => {
    await start()
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toEqual(['Standup', 'Planning', 'Holiday']))
    press('j')
    const first = document.querySelector('.agenda-row.selected .agenda-what')!.textContent
    press('j')
    const second = document.querySelector('.agenda-row.selected .agenda-what')!.textContent
    expect(agendaRows().indexOf(second)).toBe(Math.min(agendaRows().indexOf(first) + 1, 2))
    press('k')
    expect(document.querySelector('.agenda-row.selected .agenda-what')!.textContent).toBe(first === second ? agendaRows()[1] : first)
    press('Enter')
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    const opened = document.querySelector('.agenda-row.selected .agenda-what')!.textContent!
    await waitFor(() => expect(within(detail).getByRole('heading', { name: opened })).toBeTruthy())
    press('e')
    expect(firstShown('.calendar')).toBeTruthy()
    press('Escape')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Event' })).toBeNull())
  })

  it('goes past a stay’s check-in and check-out with J', async () => {
    const server = withCalendar()
    const stay = { hotel: 'Krone', checkIn: `${dayOf(0)}T15:00`, checkOut: `${dayOf(2)}T10:00` }
    server.occurrences = [occurrence('Stay at Krone', dayOf(0), dayOf(2), { stay }), occurrence('Dinner', at(1, 19), at(1, 21))]
    await start(server)
    go('c')
    await waitFor(() => expect(document.querySelector('.calendar')).toBeTruthy())
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toContain('Dinner'))
    const selected = () => [...new Set([...document.querySelectorAll('.agenda-row.selected .agenda-what')].map((n) => n.textContent))]
    press('j')
    expect(selected()).toEqual(['Stay at Krone', 'Check-in · Krone', 'Check-out · Krone'])
    press('j')
    expect(selected()).toEqual(['Dinner'])
    press('k')
    expect(selected()).toEqual(['Stay at Krone', 'Check-in · Krone', 'Check-out · Krone'])
  })

  it('shows an event in full', async () => {
    const server = withCalendar()
    server.on('GET people', () => [])
    await start(server)
    go('c')
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toContain('Planning'))
    fireEvent.click(screen.getByText('Planning'))
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect(within(detail).getByRole('link', { name: 'Join Google Meet' })).toHaveAttribute('href', 'https://meet.google.com/abc-defg-hij'))
    expect(detail).toHaveTextContent('Room 4')
    expect(detail).toHaveTextContent('Team')
    expect(within(detail).getByText('Anna').closest('li')).toHaveTextContent('Accepted')
    expect([...detail.querySelectorAll('.attendees li')].map((li) => li.textContent)).toEqual(['MMeMaybe', 'AAnnaAccepted'])
    expect(within(detail).getByRole('link', { name: 'https://docs.example/plan' })).toBeTruthy()
    const tools = within(detail).getByRole('toolbar', { name: 'Event' })
    expect(within(tools).getAllByRole('button').at(-1)).toHaveAccessibleName('Close')
    fireEvent.click(within(detail).getByRole('button', { name: 'Anna' }))
    await waitFor(() => expect(firstShown('.contacts')).toBeTruthy())
    await waitFor(() => expect(screen.getByRole('option', { selected: true })).toHaveTextContent('anna@example.com'))
  })

  it('lists an event’s organizer first among its guests', async () => {
    const server = withCalendar()
    server.eventDetails['Planning@' + at(0, 14)] = {
      organizer: { name: 'Ben', address: 'ben@example.com' },
      attendees: [{ name: 'Anna', address: 'anna@example.com', status: 'declined' }, { name: '', address: 'me@example.com', status: 'accepted', me: true }, { name: 'Ben', address: 'ben@example.com', status: 'accepted' }],
    }
    await start(server)
    go('c')
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toContain('Planning'))
    fireEvent.click(screen.getByText('Planning'))
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect([...detail.querySelectorAll('.attendees li')].map((li) => li.textContent)).toEqual(['BBen · OrganizerAccepted', 'MMeAccepted', 'AAnnaDeclined']))
    expect(detail).toHaveTextContent('3 guests · 2 going')
    expect(within(detail).queryByLabelText('Organizer')).toBeNull()
  })

  it('shows an organizer who isn’t among the guests', async () => {
    const server = withCalendar()
    server.eventDetails['Planning@' + at(0, 14)] = { organizer: { name: 'Ben', address: 'ben@example.com' }, attendees: [{ name: 'Anna', address: 'anna@example.com', status: 'accepted' }] }
    await start(server)
    go('c')
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toContain('Planning'))
    fireEvent.click(screen.getByText('Planning'))
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect(within(detail).getByLabelText('Organizer').closest('div')).toHaveTextContent('Ben · Organizer'))
    expect([...detail.querySelectorAll('.attendees li')].map((li) => li.textContent)).toEqual(['AAnnaAccepted'])
  })

  it('shows the place of an event on a map when it is clicked', async () => {
    const server = await start()
    server.on('POST maps', () => ({}))
    go('c')
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toContain('Planning'))
    fireEvent.click(screen.getByText('Planning'))
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    fireEvent.click(await within(detail).findByRole('button', { name: 'Room 4' }))
    await waitFor(() => expect(server.requests('POST maps')[0]?.body).toEqual({ place: 'Room 4' }))
  })

  it('comes back at the week it was left at without asking again', async () => {
    const server = await start()
    go('c')
    await waitFor(() => expect(viewRequests(server)).toHaveLength(1))
    press('ArrowRight')
    await waitFor(() => expect(viewRequests(server)).toHaveLength(2))
    const week = title()
    go('m')
    await waitFor(() => expect(title()).toBe('Inbox'))
    go('c')
    expect(title()).toBe(week)
    expect(viewRequests(server)).toHaveLength(2)
  })

  it('shows a week seen before at once', async () => {
    const server = await start()
    go('c')
    await waitFor(() => expect(document.querySelectorAll('.week .event').length).toBeGreaterThan(0))
    const events = document.querySelectorAll('.week .event').length
    press('ArrowRight')
    await waitFor(() => expect(viewRequests(server)).toHaveLength(2))
    server.on('GET occurrences', () => new Promise(() => {}))
    press('ArrowLeft')
    await waitFor(() => expect(viewRequests(server)).toHaveLength(3))
    expect(document.querySelectorAll('.week .event')).toHaveLength(events)
  })

  it('moves a period with ← and →, and back to today with T', async () => {
    const server = await start()
    go('c')
    await waitFor(() => expect(viewRequests(server)).toHaveLength(1))
    const fromOf = (i: number) => Date.parse(viewRequests(server)[i].params.get('from')!)
    press('ArrowRight')
    await waitFor(() => expect(viewRequests(server)).toHaveLength(2))
    expect(Math.round((fromOf(1) - fromOf(0)) / 86_400_000)).toBe(7)
    press('t')
    await waitFor(() => expect(viewRequests(server)).toHaveLength(3))
    expect(fromOf(2)).toBe(fromOf(0))
  })

  it('goes to a typed date with G then G', async () => {
    const server = await start()
    const goTo = async (typed: string) => {
      go('g')
      const field = await screen.findByRole('textbox', { name: 'Go to date' })
      fireEvent.change(field, { target: { value: typed } })
      fireEvent.keyDown(field, { key: 'Enter' })
    }
    const shows = (day: Date) => viewRequests(server).some((c) => Date.parse(c.params.get('from')!) <= day.getTime() && day.getTime() < Date.parse(c.params.get('to')!))
    await goTo('2031-03-12')
    await waitFor(() => expect(shows(new Date(2031, 2, 12, 12))).toBe(true))
    expect(title()).toContain('2031')
    await goTo('1.2.2020')
    await waitFor(() => expect(shows(new Date(2020, 1, 1, 12))).toBe(true))
    expect(title()).toContain('2020')
  })

  it('gives the second zone’s hour by the side', async () => {
    const server = withCalendar()
    server.settings.calendarZone = 'America/New_York'
    server.settings.weekStart = 0
    await start(server)
    emit({ type: 'link', url: 'dispatch://calendar?date=2026-11-03&view=week' })
    await waitFor(() => expect(document.querySelectorAll('.week .day-column')).toHaveLength(7))
    expect(document.querySelector('.week-day .week-day-date')!.textContent).toBe('1')
    const twoAm = document.querySelectorAll('.hours span')[1]
    expect(twoAm.querySelector('small')!.textContent).toMatch(/^8\sPM$/)
    const [sunday, ...rest] = [...document.querySelectorAll('.week .day-column')]
    const sundays = [...sunday.querySelectorAll('.zone-hour')].map((n) => n.textContent)
    expect(sundays).toHaveLength(6)
    expect(sundays[1]).toMatch(/^9\sPM$/)
    expect(rest.flatMap((c) => [...c.querySelectorAll('.zone-hour')])).toEqual([])
  })

  it('marks an event by its kind', async () => {
    const server = withCalendar()
    server.calendars.push({ id: 'birthdays:1', source: 'birthdays', name: 'Birthdays', color: null, writable: false, hidden: false, error: null, checked: null })
    server.occurrences.push(
      occurrence('Anna Weber', dayOf(0), dayOf(1), { calendar: 'birthdays:1', busy: false, repeats: true, kind: 'birthday' }),
      occurrence('Flight to Lisbon (TP 579)', at(0, 11), at(0, 13), { kind: 'flights' }),
    )
    await start(server)
    go('c')
    const icons = (name: string) => [...document.querySelectorAll('.event, .agenda-row')].filter((e) => e.textContent?.includes(name)).map((e) => e.querySelector('svg[aria-label]')?.getAttribute('aria-label') ?? null)
    await waitFor(() => expect(icons('Anna Weber')).toEqual(['Birthday']))
    expect(icons('Lisbon')).toEqual(['Flight'])
    expect(icons('Planning')).toEqual([null])
    press('m')
    await waitFor(() => expect(document.querySelector('.month')).toBeTruthy())
    expect(icons('Anna Weber')).toEqual(['Birthday'])
    press('a')
    await waitFor(() => expect(document.querySelector('.agenda-row')).toBeTruthy())
    expect([...icons('Anna Weber'), ...icons('Lisbon')]).toEqual(['Birthday', 'Flight'])
  })

  it('marks what you said to an all-day event', async () => {
    const server = withCalendar()
    server.occurrences.push(occurrence('Coworking', dayOf(0), dayOf(1), { answer: 'tentative' }), occurrence('Retreat', dayOf(0), dayOf(1), { answer: 'declined' }))
    server.settings.calendarDeclinedHidden = false
    await start(server)
    go('c')
    const classes = (name: string) => [...document.querySelectorAll('.all-day-event')].find((e) => e.textContent?.includes(name))?.className
    await waitFor(() => expect(classes('Coworking')).toContain('tentative'))
    expect(classes('Retreat')).toContain('declined')
  })

  it('draws an unanswered invitation hollow', async () => {
    const server = withCalendar()
    server.occurrences.push(occurrence('Kick-off', at(0, 11), at(0, 12), { answer: 'needs-action' }), occurrence('Day off', dayOf(0), dayOf(1), { busy: false }))
    await start(server)
    go('c')
    const event = (name: string) => [...document.querySelectorAll('.week .event')].find((e) => e.textContent?.includes(name))!
    await waitFor(() => expect(event('Kick-off').className).toContain('unanswered'))
    expect(within(event('Kick-off') as HTMLElement).getByRole('img', { name: 'Not answered yet' })).toBeTruthy()
    expect(event('Planning').className).not.toMatch(/unanswered|free/)
    expect(event('Day off').className).toContain('free')
  })

  it('leaves out events you declined', async () => {
    const server = await start()
    go('c')
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toEqual(['Standup', 'Planning', 'Holiday']))
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Show declined events'))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ calendarDeclinedHidden: false })
    await waitFor(() => expect(agendaRows()).toEqual(['Standup', 'Planning', 'Holiday', 'Review']))
    expect(document.querySelector('.agenda-row.declined')?.textContent).toContain('Review')
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Calendar' }))
    const hide = screen.getByRole('switch', { name: 'Hide declined events' })
    expect(hide).not.toBeChecked()
    fireEvent.click(hide)
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ calendarDeclinedHidden: true })
    await waitFor(() => expect(agendaRows()).not.toContain('Review'))
  })

  it('shows the month with M', async () => {
    const server = withCalendar()
    server.calendars.push({ id: 'c2', source: 'a1', name: 'Home', color: '#ff2968', writable: true, hidden: false, error: null, checked: null })
    server.occurrences.push(occurrence('Dentist', at(0, 16), at(0, 17), { calendar: 'c2' }))
    await start(server)
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    press('m')
    await waitFor(() => expect(document.querySelector('.month')).toBeTruthy())
    expect(document.querySelector('.section-head-heading')!.textContent).toBe(new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(today))
    const cell = (days: number) => screen.getByRole('button', { name: fixedDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)) }).closest('.month-day') as HTMLElement
    await waitFor(() => expect(cell(0).textContent).toContain('Planning'))
    expect(cell(0).classList.contains('today')).toBe(true)
    expect([...cell(0).querySelectorAll('.event-title')].map((n) => n.textContent)).toEqual(['Standup', 'Planning', 'Dentist'])
    const other = today.getDate() > 1 ? -1 : 1
    const dataTransfer = { types: ['application/x-dispatch-event'], setData: vi.fn(), effectAllowed: '', dropEffect: '' }
    const dentist = [...cell(0).querySelectorAll('.month-event')].find((e) => e.textContent?.includes('Dentist'))!
    expect(dentist.getAttribute('draggable')).toBe('true')
    fireEvent.dragStart(dentist, { dataTransfer })
    expect(dataTransfer.setData).toHaveBeenCalledWith('DownloadURL', expect.stringMatching(/^text\/calendar:Dentist\.ics:http.*\/api\/event\/ics\?id=/))
    fireEvent.dragOver(cell(other), { dataTransfer })
    fireEvent.drop(cell(other), { dataTransfer })
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Dentist@' + at(0, 16), which: 'all', start: at(other, 16), end: at(other, 17), allDay: false } }]))
    fireEvent.click(screen.getByRole('button', { name: fixedDay(today) }))
    await waitFor(() => expect(document.querySelector('.week.days-1')).toBeTruthy())
  })

  it('asks which occurrences a dragged repeating event moves', async () => {
    const server = withCalendar()
    server.calendars.push({ id: 'c2', source: 'a1', name: 'Home', color: '#ff2968', writable: true, hidden: false, error: null, checked: null })
    server.occurrences.push(occurrence('Yoga', at(0, 7), at(0, 8), { calendar: 'c2', repeats: true }))
    await start(server)
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    press('m')
    const cell = (days: number) => screen.getByRole('button', { name: fixedDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)) }).closest('.month-day') as HTMLElement
    await waitFor(() => expect(cell(0).textContent).toContain('Yoga'))
    const other = today.getDate() > 1 ? -1 : 1
    const dataTransfer = { types: ['application/x-dispatch-event'], setData: () => {}, effectAllowed: '', dropEffect: '' }
    fireEvent.dragStart([...cell(0).querySelectorAll('.month-event')].find((e) => e.textContent?.includes('Yoga'))!, { dataTransfer })
    fireEvent.dragOver(cell(other), { dataTransfer })
    fireEvent.drop(cell(other), { dataTransfer })
    const asked = await screen.findByRole('alertdialog', { name: 'Move “Yoga”?' })
    expect(within(asked).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel Esc', 'All events A', 'This and following F', 'This event T'])
    expect(server.changed).toEqual([])
    fireEvent.keyDown(asked, { key: 'f' })
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Yoga@' + at(0, 7), which: 'following', start: at(other, 7), end: at(other, 8), allDay: false } }]))
  })

  it('moves an all-day event dragged to another day of the week', async () => {
    const server = withCalendar()
    server.calendars.push({ id: 'c2', source: 'a1', name: 'Home', color: '#ff2968', writable: true, hidden: false, error: null, checked: null })
    server.occurrences.push(occurrence('Retreat', dayOf(0), dayOf(1), { calendar: 'c2', repeats: true }))
    await start(server)
    go('c')
    await waitFor(() => expect(document.querySelector('.week-day.today')?.textContent).toContain('Retreat'))
    const days = [...document.querySelectorAll<HTMLElement>('.week-head .week-day')]
    const from = days.findIndex((d) => d.classList.contains('today'))
    const to = from > 0 ? from - 1 : from + 1
    const dataTransfer = { types: ['application/x-dispatch-event'], setData: () => {}, effectAllowed: '', dropEffect: '' }
    fireEvent.dragStart(within(days[from]).getByText('Retreat'), { dataTransfer })
    fireEvent.dragOver(days[to], { dataTransfer })
    fireEvent.drop(days[to], { dataTransfer })
    const asked = await screen.findByRole('alertdialog', { name: 'Move “Retreat”?' })
    fireEvent.keyDown(asked, { key: 't' })
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Retreat@' + dayOf(0), which: 'one', start: dayOf(to - from), end: dayOf(to - from + 1), allDay: true } }]))
  })

  it('loads again when the server says the calendars changed', async () => {
    const server = await start()
    go('c')
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toHaveLength(3))
    server.occurrences.push(occurrence('Dinner', at(0, 19), at(0, 21)))
    emit({ type: 'calendar' })
    await waitFor(() => expect(agendaRows()).toContain('Dinner'))
  })

  it('keeps an event open when its server replaces its ID', async () => {
    const server = await start()
    go('c')
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toContain('Planning'))
    fireEvent.click(screen.getByText('Planning'))
    await screen.findByRole('complementary', { name: 'Event' })
    const was = server.occurrences.find((o) => o.summary === 'Planning')!
    server.occurrences = server.occurrences.map((o) => (o === was ? o.with({ id: 'made' }) : o))
    server.eventDetails.made = server.eventDetails['Planning@' + at(0, 14)]
    server.occurrences.push(occurrence('Dinner', at(0, 19), at(0, 21)))
    const shown: string[] = []
    const changes = new MutationObserver(() => shown.push(document.querySelector('.event-detail h2')?.textContent ?? 'nothing'))
    changes.observe(document.body, { childList: true, subtree: true, characterData: true })
    emit({ type: 'calendar', renamed: { [was.id]: 'made' } })
    await waitFor(() => expect(agendaRows()).toContain('Dinner'))
    changes.disconnect()
    expect(new Set(shown)).toEqual(new Set(['Planning']))
    expect(document.querySelector('.agenda-row.selected .agenda-what')?.textContent).toBe('Planning')
    expect(within(screen.getByRole('complementary', { name: 'Event' })).getByRole('heading', { name: 'Planning' })).toBeTruthy()
  })

  it('offers to set calendars up when there are none', async () => {
    const server = withCalendar()
    server.calendars = []
    server.occurrences = []
    await start(server)
    go('c')
    fireEvent.click(await screen.findByRole('button', { name: 'Set up calendars' }))
    expect(await screen.findByRole('heading', { name: 'Calendar' })).toBeTruthy()
  })
})

describe('events in search', () => {
  const field = () => screen.getByRole('combobox', { name: 'Search' }) as HTMLInputElement
  const search = (text: string) => {
    press('/')
    fireEvent.change(field(), { target: { value: text } })
    fireEvent.submit(field().closest('form')!)
  }
  const events = () => [...document.querySelectorAll('.result-row')].map((r) => r.getAttribute('aria-label'))

  it('lists the events a search finds with the mail, and opens one in the calendar', async () => {
    const server = await start()
    search('planning')
    await waitFor(() => expect(events()).toEqual([expect.stringMatching(/^Planning, .*Room 4/)]))
    expect(server.requests('GET occurrences/search').at(-1)!.params.get('q')).toBe('planning')
    expect(screen.getByRole('button', { name: /^1 Events$/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: /^Planning/ }))
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect(detail).toHaveTextContent('Room 4'))
  })

  it('previews an event beside the list as the calendar shows it', async () => {
    const server = withCalendar()
    server.settings = { appearance: { readingPane: 'right' } }
    await start(server)
    search('planning')
    fireEvent.click(await screen.findByRole('option', { name: /^Planning/ }))
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect(detail).toHaveTextContent('Room 4'))
    expect(firstShown('.calendar')).toBeNull()
  })

  it('lists every event found among the mail found', async () => {
    const server = withCalendar()
    server.mail.push(mail({ subject: 'Lunch planning', from: anna }))
    server.occurrences.push(
      occurrence('Planning poker', at(2, 10), at(2, 11)),
      occurrence('Release planning', at(3, 10), at(3, 11)),
      occurrence('Planning retro', at(4, 10), at(4, 11)),
    )
    await start(server)
    search('planning')
    await waitFor(() => expect(events()).toHaveLength(4))
    await waitFor(() => expect(subjects()).toEqual(['Lunch planning']))

    fireEvent.change(field(), { target: { value: 'quarterly' } })
    fireEvent.submit(field().closest('form')!)
    await waitFor(() => expect(events()).toEqual([]))
  })

  it('says where to turn the calendar on', async () => {
    const server = withCalendar()
    server.settings = { calendar: false }
    await start(server)
    for (const keys of [['g', 'c'], ['b'], ['d']]) {
      keys.forEach((key) => press(key))
      expect(screen.getByRole('status')).toHaveTextContent('The calendar is off. Turn it on in Settings → Sections.')
    }
    expect(document.querySelector('.calendar')).toBeNull()
    press('?')
    const sheet = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
    expect(within(sheet).queryByRole('heading', { name: 'Calendar' })).toBeNull()
  })

  it('asks for no events with the calendar off', async () => {
    const server = withCalendar()
    server.settings = { calendar: false }
    await start(server)
    search('planning')
    await waitFor(() => expect(server.requests('GET messages').at(-1)?.params.get('q')).toBe('planning'))
    expect(server.requests('GET occurrences/search')).toEqual([])
    expect(events()).toEqual([])
  })
})

describe('managing calendars', () => {
  it('goes back from subscribing to where it was asked for', async () => {
    await start()
    press('k', { metaKey: true })
    fireEvent.click(await screen.findByText('Subscribe to a calendar…', { selector: '.palette *' }))
    fireEvent.keyDown(await screen.findByRole('textbox', { name: 'Calendar address' }), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Calendar address' })).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()

    press('k', { metaKey: true })
    fireEvent.click(await screen.findByText('Manage calendars'))
    fireEvent.click(await screen.findByRole('button', { name: 'Subscribe to a calendar…' }))
    fireEvent.keyDown(await screen.findByRole('textbox', { name: 'Calendar address' }), { key: 'Escape' })
    expect(await screen.findByRole('heading', { name: 'Calendar' })).toBeInTheDocument()
  })

  it('shows a Google account’s calendars once signing in again allows them', async () => {
    const google = { ...account('g1', 'me@gmail.com', 'Me'), kind: 'google' as const }
    const server = withCalendar()
    server.accounts.push(google)
    let allowed = false
    server.on('POST accounts/g1/calendar', () => {
      if (!allowed) throw Object.assign(new Refusal('Sign in again to let Dispatch read this account’s calendars.', 403), { access: 'google', permission: 'calendars' })
      server.calendars.push({ id: 'g1:mine', source: 'g1', name: 'Mine', color: '#9fe1e7', writable: true, hidden: false, error: null, checked: null })
      return Object.assign(google, { calendar: 'https://www.googleapis.com/calendar/v3' })
    })
    server.on('POST oauth', () => ({ state: 'signing-in', url: 'https://accounts.example.com/sign-in', opened: true }))
    server.on('GET oauth/signing-in', () => ((allowed = true), { status: 'done' }))
    await start(server)
    press('k', { metaKey: true })
    fireEvent.click(await screen.findByText('Manage calendars'))
    const sheet = (await screen.findByRole('heading', { name: 'Calendar' })).closest<HTMLElement>('.settings-page')!
    const group = within(sheet).getByRole('heading', { name: 'me@gmail.com' }).parentElement!
    fireEvent.click(within(group).getByRole('button', { name: /Access its calendars/ }))
    expect(await within(group).findByText(/Sign in to Google again to allow it/)).toBeTruthy()
    fireEvent.click(within(group).getByRole('button', { name: 'Sign in to Google again' }))
    await waitFor(() => expect(within(group).getByLabelText('Name of Mine')).toBeTruthy(), { timeout: 4000 })
    expect(server.requests('POST oauth')[0].body).toEqual({ provider: 'google', email: 'me@gmail.com', ask: ['calendars'] })
  })
})

describe('Microsoft calendars', () => {
  it('signs in again asking for the calendars', async () => {
    const work = { ...account('m1', 'me@northwind.test', 'Me'), kind: 'microsoft' as const }
    const server = withCalendar()
    server.accounts.push(work)
    server.on('POST accounts/m1/calendar', () => {
      throw Object.assign(new Refusal('Sign in again to let Dispatch read this account’s calendars. At work or school, an admin may need to approve it first.', 403), { access: 'microsoft', permission: 'calendars' })
    })
    server.on('POST oauth', () => ({ state: 'waiting', url: 'https://login.example.com/sign-in', opened: true }))
    server.on('GET oauth/waiting', () => ({ status: 'waiting' }))
    await start(server)
    press('k', { metaKey: true })
    fireEvent.click(await screen.findByText('Manage calendars'))
    const sheet = (await screen.findByRole('heading', { name: 'Calendar' })).closest<HTMLElement>('.settings-page')!
    const group = within(sheet).getByRole('heading', { name: 'me@northwind.test' }).parentElement!
    fireEvent.click(within(group).getByRole('button', { name: /Access its calendars/ }))
    expect(await within(group).findByText(/an admin may need to approve it/, { selector: '.allow-access p' })).toBeTruthy()
    fireEvent.click(within(group).getByRole('button', { name: 'Sign in to Microsoft again' }))
    await waitFor(() => expect(server.requests('POST oauth')[0]?.body).toEqual({ provider: 'microsoft', email: 'me@northwind.test', ask: ['calendars'] }))
  })
})

describe('the day beside the mail', () => {
  it('shows today with D', async () => {
    await start()
    press('d')
    const panel = await screen.findByRole('complementary', { name: 'Day' })
    expect(panel).toHaveTextContent('Today')
    await waitFor(() => expect(within(panel).getByText('Planning')).toBeTruthy())
    press('d')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Day' })).toBeNull())
  })

  it('keeps an event open when its server replaces its ID', async () => {
    const server = await start()
    press('d')
    const panel = await screen.findByRole('complementary', { name: 'Day' })
    fireEvent.click(await within(panel).findByText('Planning'))
    await within(panel).findByRole('heading', { name: 'Planning' })
    const was = server.occurrences.find((o) => o.summary === 'Planning')!
    server.occurrences = server.occurrences.map((o) => (o === was ? o.with({ id: 'made', summary: 'Planning, made' }) : o))
    server.eventDetails.made = server.eventDetails['Planning@' + at(0, 14)]
    emit({ type: 'calendar', renamed: { [was.id]: 'made' } })
    await waitFor(() => expect(panel).toHaveTextContent(/Planning, made|no longer in the calendar/))
    expect(panel).not.toHaveTextContent('no longer in the calendar')
    expect(within(panel).getByRole('heading', { name: 'Planning, made' })).toBeTruthy()
  })

  it('closes when dragged hard to the right, not if dragged back', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(288)
    await start()
    press('d')
    await screen.findByRole('complementary', { name: 'Day' })
    const edge = screen.getByRole('separator', { name: 'Resize the day' })
    const hiding = () => document.querySelector('.beside')!.classList.contains('day-hiding')
    fireEvent.pointerDown(edge, { button: 0, clientX: 900 })
    fireEvent.pointerMove(edge, { clientX: 1100 })
    expect(hiding()).toBe(true)
    fireEvent.pointerMove(edge, { clientX: 940 })
    expect(hiding()).toBe(false)
    fireEvent.pointerMove(edge, { clientX: 1100 })
    fireEvent.pointerUp(edge)
    expect(screen.queryByRole('complementary', { name: 'Day' })).toBeNull()
    expect(hiding()).toBe(false)
  })
})

describe('invitations', () => {
  it('say what they clash with', async () => {
    const server = withCalendar()
    const [message] = server.mail
    server.bodies.set(message.messageId!, {
      invite: { method: 'REQUEST', uid: 'offsite', summary: 'Offsite', location: '', description: '', start: at(0, 14, 30), end: at(0, 16), allDay: false, repeat: null, lastEnds: null, cancelled: false, organizer: anna, attendees: [], answer: null, files: [] },
    })
    await start(server)
    press('Enter')
    await waitFor(() => expect(document.querySelector('.invite-clash')).toHaveTextContent(/Clashes with Planning/))
  })

  it('counts none of the account’s addresses as a guest', async () => {
    const server = withCalendar()
    server.sendAs.a1 = [{ name: 'Me', email: 'team@example.com', source: 'google' }]
    const [message] = server.mail
    server.bodies.set(message.messageId!, {
      invite: {
        method: 'REQUEST', uid: 'offsite', summary: 'Offsite', location: '', description: '', start: at(1, 9), end: at(1, 10), allDay: false, repeat: null, lastEnds: null, cancelled: false, organizer: anna,
        attendees: [{ name: '', address: 'team@example.com', status: 'needs-action' }, { ...anna, status: 'accepted' }],
        answer: null,
        files: [],
      },
    })
    await start(server)
    press('Enter')
    await waitFor(() => expect(document.querySelector('.invite')).toHaveTextContent('From Anna Schmidt'))
    await waitFor(() => expect(server.requests('GET identities').length).toBeGreaterThan(0))
    expect(document.querySelector('.invite')).not.toHaveTextContent(/guest/)
  })

  it('marks a conversation done once answered, but not when the answer fails', async () => {
    const server = withCalendar()
    const [message] = server.mail
    server.bodies.set(message.messageId!, {
      invite: { method: 'REQUEST', uid: 'offsite', summary: 'Offsite', location: '', description: '', start: at(1, 9), end: at(1, 10), allDay: false, repeat: null, lastEnds: null, cancelled: false, organizer: anna, attendees: [], answer: null, files: [] },
    })
    let refused = true
    server.on('POST rsvp', ({ body }) => {
      if (refused) throw new Refusal('The Id is invalid.', 400)
      return { answer: body.answer }
    })
    await start(server)
    press('Enter')
    fireEvent.click(await screen.findByRole('button', { name: 'No' }))
    await waitFor(() => expect(document.querySelector('.invite .error')).toHaveTextContent('The Id is invalid.'))
    expect(screen.getByRole('button', { name: 'No' })).toHaveAttribute('aria-pressed', 'false')
    expect(server.requests('POST move')).toHaveLength(0)
    refused = false
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(server.requests('POST move')[0].body).toMatchObject({ to: 'archive' })
  })

  it('shows an answer given on one mail on its other mails', async () => {
    const offsite = { method: 'REQUEST', uid: 'offsite', summary: 'Offsite', location: '', description: '', start: at(1, 9), end: at(1, 10), allDay: false, repeat: null, lastEnds: null, cancelled: false, organizer: anna, attendees: [], answer: null, files: [] }
    const invitation = mail({ subject: 'Invitation: Offsite', from: anna, threadId: 't1' })
    const update = mail({ subject: 'Updated invitation: Offsite', from: anna, threadId: 't1' })
    const server = new FakeServer({ accounts: [me], mail: [invitation, update] })
    for (const m of [invitation, update]) server.bodies.set(m.messageId!, { invite: offsite })
    server.on('POST rsvp', ({ body }) => {
      for (const m of [invitation, update]) server.bodies.set(m.messageId!, { invite: { ...offsite, answer: body.answer } })
      return { answer: body.answer }
    })
    await start(server)
    press('Enter')
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Yes' })).toHaveLength(2))
    const [first, second] = [...document.querySelectorAll('.invite')] as HTMLElement[]
    fireEvent.click(within(first).getByRole('button', { name: 'Yes' }))
    await waitFor(() => expect(server.requests('POST rsvp')).toHaveLength(1))
    emit({ type: 'calendar' })
    await waitFor(() => expect(second.querySelector('.invite-answered')).toHaveTextContent('You said yes · Change'))
    expect(server.requests('POST rsvp')).toHaveLength(1)
  })

  it('shows on an invitation what mail coming later changed', async () => {
    const offsite = { method: 'REQUEST', uid: 'offsite', summary: 'Offsite', location: 'Room 2', description: '', start: at(1, 9), end: at(1, 10), allDay: false, repeat: null, lastEnds: null, cancelled: false, organizer: anna, attendees: [], answer: null, files: [] }
    const invitation = mail({ subject: 'Invitation: Offsite', from: anna })
    const server = new FakeServer({ accounts: [me], mail: [invitation] })
    server.bodies.set(invitation.messageId!, { invite: offsite })
    await start(server)
    press('Enter')
    await screen.findByRole('button', { name: 'Yes' })
    const update = { messageId: '<update@example.com>', accountId: 'a1', subject: 'Updated invitation: Offsite', from: 'Anna', date: at(0, 8) }
    server.bodies.set(invitation.messageId!, { invite: { ...offsite, change: { mail: update, start: offsite.start, end: offsite.end, location: 'Room 4' } } })
    emit({ type: 'mail', accountId: 'a1' })
    await waitFor(() => expect(document.querySelector('.invite .booked-now')).toHaveTextContent('Room 4'))
  })

  it('removes a meeting called off from the calendar at once', async () => {
    const server = withCalendar()
    server.calendars.push({ id: 'c2', source: 'a1', name: 'Work', color: '#0078d4', writable: true, hidden: false, error: null, checked: null })
    const called = occurrence('Abgesagt: Mentoring', at(0, 16, 30), at(0, 17, 30), { calendar: 'c2', status: 'cancelled', answer: 'accepted', busy: false })
    server.occurrences.push(called)
    const [message] = server.mail
    server.bodies.set(message.messageId!, { meeting: { subject: 'Abgesagt: Mentoring', topic: 'Mentoring', organizer: 'anna@example.com', messageId: message.messageId! } })
    const invite = { method: 'CANCEL', uid: called.uid, summary: 'Mentoring', location: '', description: '', start: called.start, end: called.end, allDay: false, repeat: null, lastEnds: null, cancelled: true, organizer: anna, attendees: [], answer: null, files: [] }
    server.on('GET meeting', () => ({ invite: server.occurrences.includes(called) ? { ...invite, event: called.id } : invite, calendars: true }))
    await start(server)
    press('Enter')
    fireEvent.click(await screen.findByRole('button', { name: 'Remove from calendar' }))
    await waitFor(() => expect(server.changed).toEqual([{ deleted: called.id, which: 'all' }]))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(server.requests('POST move')[0].body).toMatchObject({ to: 'archive' })
  })
})

describe('making and changing events', () => {
  function withHome() {
    const server = withCalendar()
    server.calendars.push({ id: 'c2', source: 'a1', name: 'Home', color: '#ff2968', writable: true, hidden: false, error: null, checked: null })
    server.occurrences.push(occurrence('Dentist', at(0, 16), at(0, 17), { calendar: 'c2' }), occurrence('Party', at(1, 20), at(1, 23), { calendar: 'c2', answer: 'needs-action' }))
    return server
  }
  const openAgenda = async () => {
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(agendaRows()).toContain('Dentist'))
  }
  const pick = (summary: string) => fireEvent.click([...document.querySelectorAll('.agenda-row')].find((r) => r.textContent?.includes(summary))!)

  it('starts an event from the open conversation with B', async () => {
    const server = withHome()
    server.mail[0] = mail({ subject: 'Re: Lunch on Friday?', from: anna, to: [{ name: 'Me', address: 'me@example.com' }, { name: 'Ben Okafor', address: 'ben@example.com' }] })
    await start(server)
    press('Enter')
    await waitFor(() => expect(firstShown('.reader')).toBeTruthy())
    press('b')
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    expect(within(editor).getByRole('textbox', { name: 'Title' })).toHaveValue('Lunch on Friday?')
    for (const guest of ['Anna Schmidt', 'Ben Okafor']) expect(within(editor).getByText(guest)).toBeTruthy()
    expect(within(editor).queryByText('Me')).toBeNull()
    fireEvent.keyDown(editor, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(server.changed).toHaveLength(1))
    expect(server.changed[0].made).toMatchObject({
      calendar: 'c2',
      summary: 'Lunch on Friday?',
      guests: [{ address: 'anna@example.com' }, { address: 'ben@example.com' }],
      mail: { messageId: server.mail[0].messageId, subject: 'Re: Lunch on Friday?' },
    })
  })

  it('makes an event from one line with B', async () => {
    const server = await start(withHome())
    press('b')
    const input = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.change(input, { target: { value: 'Lunch with Anna tomorrow 12:30 for 1h at Café Rosa' } })
    const read = document.querySelector('.quick-event .quick-line-read')!
    expect(read.textContent).toContain('Lunch with Anna')
    expect(read.textContent).toContain('Café Rosa')
    expect(screen.getByText(/in me@example.com · Home/)).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toEqual([{ made: { calendar: 'c2', summary: 'Lunch with Anna', location: 'Café Rosa', allDay: false, start: at(1, 12, 30), end: at(1, 13, 30) } }]))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'New event' })).toBeNull())
    expect(await screen.findByText(/Made “Lunch with Anna” in me@example.com · Home/)).toBeTruthy()
  })

  it('reads an event past midnight with each day once', async () => {
    await start(withHome())
    press('b')
    const input = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.change(input, { target: { value: 'Call tomorrow 23:30 for 2h' } })
    const read = document.querySelector('.quick-event .quick-line-read')!.textContent!
    const after = new Intl.DateTimeFormat('en', { weekday: 'long' }).format(new Date(at(2, 12)))
    expect(read.split('Tomorrow')).toHaveLength(2)
    expect(read).toContain(`– ${after}, `)
    expect(read).not.toContain('Today')
  })

  it('ends an event the next day at an end time before its start', async () => {
    const server = await start(withHome())
    press('b')
    const input = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.change(input, { target: { value: 'Party fri 10pm' } })
    fireEvent.keyDown(input, { key: 'Tab' })
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    const end = within(editor).getByRole('combobox', { name: 'End time' })
    fireEvent.focus(end)
    fireEvent.change(end, { target: { value: '0:30' } })
    fireEvent.keyDown(end, { key: 'Enter' })
    expect(within(editor).getByRole('combobox', { name: 'End time' })).toHaveAttribute('data-value', '00:30')
    fireEvent.keyDown(editor, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(server.changed).toHaveLength(1))
    const { start: from, end: to } = server.changed[0].made as { start: string; end: string }
    expect(new Date(to).getTime() - new Date(from).getTime()).toBe(150 * 60_000)
  })

  it('opens the editor from the line with Tab', async () => {
    const server = await start(withHome())
    press('b')
    const input = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.change(input, { target: { value: 'Review fri 3pm' } })
    fireEvent.keyDown(input, { key: 'Tab' })
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    expect(within(editor).getByRole('textbox', { name: 'Title' })).toHaveValue('Review')
    expect(within(editor).getByRole('combobox', { name: 'Start time' })).toHaveAttribute('data-value','15:00')
    expect(within(editor).getByRole('combobox', { name: 'End time' })).toHaveAttribute('data-value','16:00')
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Where' }), { target: { value: 'Room 4' } })
    fireEvent.keyDown(editor, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(server.changed).toEqual([{ made: expect.objectContaining({ calendar: 'c2', summary: 'Review', location: 'Room 4', reminders: [10], guests: [] }) }]))
  })

  it('makes an event over a range of days from the line', async () => {
    const server = await start(withHome())
    press('b')
    const input = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.change(input, { target: { value: 'Trip today - tomorrow' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toEqual([{ made: expect.objectContaining({ summary: 'Trip', allDay: true, start: dayOf(0), end: dayOf(2) }) }]))
  })

  it('deletes an event after asking, not one in a subscription', async () => {
    const server = await start(withHome())
    await openAgenda()
    press('c')
    const input = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'New event' })).toBeNull())
    pick('Dentist')
    press('#')
    const asked = await screen.findByRole('alertdialog', { name: 'Delete “Dentist”?' })
    fireEvent.click(within(asked).getByRole('button', { name: /Delete/ }))
    await waitFor(() => expect(server.changed).toEqual([{ deleted: 'Dentist@' + at(0, 16), which: 'all' }]))
    pick('Planning')
    press('#')
    expect(await screen.findByText(/“Planning” is in a calendar Dispatch cannot change/)).toBeTruthy()
  })

  it('makes an event with the button at the header’s end', async () => {
    await start(withHome())
    await openAgenda()
    const button = document.querySelector('header button.compose') as HTMLElement
    expect(button).toHaveAccessibleName('New event…')
    fireEvent.click(button)
    expect(await screen.findByRole('textbox', { name: 'New event' })).toBeInTheDocument()
    expect(screen.queryByText('New message')).toBeNull()
  })

  it('asks whether to delete one occurrence or all', async () => {
    const server = withHome()
    server.occurrences.push(occurrence('Yoga', at(0, 7), at(0, 8), { calendar: 'c2', repeats: true }))
    await start(server)
    await openAgenda()
    pick('Yoga')
    press('#')
    const asked = await screen.findByRole('alertdialog', { name: 'Delete “Yoga”?' })
    fireEvent.keyDown(asked, { key: 't' })
    await waitFor(() => expect(server.changed).toEqual([{ deleted: 'Yoga@' + at(0, 7), which: 'one' }]))
  })

  it('answers an invitation in the calendar', async () => {
    const server = await start(withHome())
    await openAgenda()
    pick('Party')
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect(within(detail).getByRole('group', { name: 'Going?' })).toBeTruthy())
    expect(within(detail).queryByRole('button', { name: /Delete/ })).toBeNull()
    press('y')
    await waitFor(() => expect(server.changed).toEqual([{ answered: 'Party@' + at(1, 20), answer: 'accepted' }]))
    fireEvent.click(within(detail).getByRole('button', { name: 'No' }))
    await waitFor(() => expect(server.changed.at(-1)).toEqual({ answered: 'Party@' + at(1, 20), answer: 'declined' }))
    expect(await screen.findByText(/You said no to “Party”/)).toBeTruthy()
  })

  it('asks whether to answer one occurrence or all', async () => {
    const server = withHome()
    server.occurrences.push(occurrence('Retro', at(0, 7), at(0, 8), { calendar: 'c2', repeats: true, mine: false, answer: 'needs-action' }))
    await start(server)
    await openAgenda()
    pick('Retro')
    press('y')
    const asked = await screen.findByRole('alertdialog', { name: 'Say yes to “Retro”?' })
    expect(within(asked).getByRole('button', { name: /All events/ })).toHaveFocus()
    expect(within(asked).queryByRole('button', { name: /This and following/ })).toBeNull()
    fireEvent.keyDown(asked, { key: 't' })
    await waitFor(() => expect(server.changed).toEqual([{ answered: 'Retro@' + at(0, 7), answer: 'accepted', which: 'one' }]))
  })

  it('gives an event a meeting link as a Join line', async () => {
    const server = await start(withHome())
    await openAgenda()
    pick('Dentist')
    press('e')
    let editor = await screen.findByRole('dialog', { name: 'Edit event' })
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Meeting link' }), { target: { value: 'zoom.us/j/123' } })
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Notes' }), { target: { value: 'Bring the card.' } })
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Dentist@' + at(0, 16), which: 'all', description: 'Join: https://zoom.us/j/123\n\nBring the card.' } }]))
    server.eventDetails['Dentist@' + at(0, 16)] = { description: 'Join: https://zoom.us/j/123\n\nBring the card.', meeting: 'https://zoom.us/j/123' }
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit event' })).toBeNull())
    press('e')
    editor = await screen.findByRole('dialog', { name: 'Edit event' })
    expect(within(editor).getByRole('textbox', { name: 'Meeting link' })).toHaveValue('https://zoom.us/j/123')
    expect(within(editor).getByRole('textbox', { name: 'Notes' })).toHaveValue('Bring the card.')
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Meeting link' }), { target: { value: 'not a link' } })
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    expect(await within(editor).findByRole('alert')).toHaveTextContent('not a web address')
  })

  it('shows an event called off struck through and removes it without asking', async () => {
    const server = withHome()
    const called = occurrence('Mentoring', at(1, 16), at(1, 17), { calendar: 'c2', status: 'cancelled', answer: 'accepted', busy: false })
    server.occurrences.push(called)
    server.eventDetails[called.id] = { meeting: 'https://teams.microsoft.com/l/meetup-join/1' }
    await start(server)
    await openAgenda()
    pick('Mentoring')
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect(within(detail).getByRole('heading', { name: 'Mentoring' })).toHaveClass('cancelled'))
    within(detail).getByText('Canceled')
    expect(within(detail).queryByRole('link', { name: /Join/ })).toBeNull()
    fireEvent.click(within(detail).getByRole('button', { name: 'Remove from calendar' }))
    await waitFor(() => expect(server.changed).toEqual([{ deleted: called.id, which: 'all' }]))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('changes an invitation’s reminders alone', async () => {
    const server = withHome()
    server.eventDetails['Party@' + at(1, 20)] = { organizer: { name: 'Lena Vogel', address: 'lena@example.com' }, reminders: [10] }
    await start(server)
    await openAgenda()
    pick('Party')
    press('e')
    let editor = await screen.findByRole('dialog', { name: 'Edit event' })
    expect(within(editor).getByRole('heading', { name: 'Party' })).toBeTruthy()
    for (const field of ['Title', 'Where', 'Notes', 'Guests', 'Meeting link']) expect(within(editor).queryByRole('textbox', { name: field })).toBeNull()
    expect(within(editor).queryByTitle('How it repeats')).toBeNull()
    fireEvent.change(within(editor).getByRole('combobox', { name: 'Reminder 1' }), { target: { value: '30' } })
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Party@' + at(1, 20), which: 'all', reminders: [30] } }]))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit event' })).toBeNull())

    server.eventDetails['Party@' + at(1, 20)] = { organizer: { name: 'Lena Vogel', address: 'lena@example.com' }, guestsCanModify: true }
    press('e')
    editor = await screen.findByRole('dialog', { name: 'Edit event' })
    expect(within(editor).getByRole('textbox', { name: 'Title' })).toHaveValue('Party')
    expect(within(editor).getByRole('textbox', { name: 'Where' })).toBeTruthy()
    expect(within(editor).queryByRole('textbox', { name: 'Guests' })).toBeNull()
  })

  it('declines an invitation for #, never deleting it', async () => {
    const server = withHome()
    server.eventDetails['Party@' + at(1, 20)] = { organizer: { name: 'Lena Vogel', address: 'lena@example.com' } }
    await start(server)
    await openAgenda()
    pick('Party')
    press('#')
    const asked = await screen.findByRole('alertdialog', { name: 'Decline “Party”?' })
    expect(asked).toHaveTextContent('Only Lena Vogel can delete it')
    fireEvent.click(within(asked).getByRole('button', { name: /Decline/ }))
    await waitFor(() => expect(server.changed).toEqual([{ answered: 'Party@' + at(1, 20), answer: 'declined' }]))
    expect(server.requests('DELETE event')).toEqual([])
  })

  it('duplicates an event with ⌘D', async () => {
    const server = await start(withHome())
    await openAgenda()
    pick('Dentist')
    press('d', { metaKey: true })
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    expect(within(editor).getByRole('textbox', { name: 'Title' })).toHaveValue('Dentist')
    expect(within(editor).getByRole('combobox', { name: 'Start time' })).toHaveAttribute('data-value','16:00')
    fireEvent.click(within(editor).getByRole('button', { name: /Make event/ }))
    await waitFor(() => expect(server.changed).toEqual([{ made: expect.objectContaining({ calendar: 'c2', summary: 'Dentist', start: at(0, 16), end: at(0, 17) }) }]))
  })

  it('shows start and end each on its own zone’s clock', async () => {
    const server = withHome()
    server.eventDetails['Dentist@' + at(0, 16)] = { timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' }
    const clock = (iso: string, timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
    await start(server)
    await openAgenda()
    pick('Dentist')
    press('d', { metaKey: true })
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    expect(within(editor).getByRole('combobox', { name: 'Start time' })).toHaveAttribute('data-value',clock(at(0, 16), 'Asia/Qatar'))
    expect(within(editor).getByRole('combobox', { name: 'End time' })).toHaveAttribute('data-value',clock(at(0, 17), 'Asia/Hong_Kong'))
    expect(within(editor).getByLabelText('Start time zone')).toHaveValue('Asia/Qatar')
    expect(within(editor).getByLabelText('End time zone')).toHaveValue('Asia/Hong_Kong')
    expect([...editor.querySelectorAll('.event-when-line .event-zone-name')].map((z) => z.textContent)).toEqual(['Qatar', 'Hong Kong'])
    fireEvent.change(within(editor).getByLabelText('End time zone'), { target: { value: 'Asia/Qatar' } })
    expect(within(editor).getByRole('combobox', { name: 'End time' })).toHaveAttribute('data-value',clock(at(0, 17), 'Asia/Qatar'))
    expect([...editor.querySelectorAll('.event-when-line .event-zone-name')].map((z) => z.textContent)).toEqual(['Qatar'])
    fireEvent.change(within(editor).getByLabelText('Time zone'), { target: { value: 'Asia/Tokyo' } })
    expect(within(editor).getByRole('combobox', { name: 'Start time' })).toHaveAttribute('data-value',clock(at(0, 16), 'Asia/Tokyo'))
    expect(within(editor).getByRole('combobox', { name: 'End time' })).toHaveAttribute('data-value',clock(at(0, 17), 'Asia/Tokyo'))
    fireEvent.change(within(editor).getByLabelText('Time zone'), { target: { value: 'Asia/Qatar' } })
    fireEvent.click(within(editor).getByRole('button', { name: /Make event/ }))
    await waitFor(() => expect(server.changed).toEqual([{ made: expect.objectContaining({ start: at(0, 16), end: at(0, 17), timeZone: 'Asia/Qatar' }) }]))
    expect(server.changed[0]).not.toHaveProperty('made.endTimeZone')
  })

  it('offers an invitation to answer and edit, not delete, on a right-click, with each key, as its page does', async () => {
    const server = await start(withHome())
    await openAgenda()
    const party = [...document.querySelectorAll('.agenda-row')].find((r) => r.textContent?.includes('Party'))!
    fireEvent.contextMenu(party, { clientX: 300, clientY: 200 })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['OpenO', 'Edit…E', 'Color…L', 'Duplicate…⌘D', 'Save as .ics…', 'Going: YesY', 'Going: Maybe⇧M', 'Going: NoN'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Going: Maybe/ }))
    await waitFor(() => expect(server.changed).toEqual([{ answered: 'Party@' + at(1, 20), answer: 'tentative' }]))
    pick('Party')
    await waitFor(() => expect(document.querySelector('.event-detail-tools')).toBeTruthy())
    expect([...document.querySelectorAll('.event-detail-tools button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Edit…', 'Color…', 'Duplicate…', 'Save as .ics…', 'Close'])
    const dentist = [...document.querySelectorAll('.agenda-row')].find((r) => r.textContent?.includes('Dentist'))!
    fireEvent.contextMenu(dentist, { clientX: 300, clientY: 200 })
    const own = await screen.findByRole('menu')
    expect(within(own).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['OpenO', 'Edit…E', 'Move to calendar…V', 'Color…L', 'Duplicate…⌘D', 'Save as .ics…', 'Delete…#'])
  })

  it('moves an event to another calendar with V, and opens its menu with .', async () => {
    const server = withHome()
    server.calendars.push({ id: 'c3', source: 'a1', name: 'Work', color: null, writable: true, hidden: false, error: null, checked: null })
    await start(server)
    await openAgenda()
    pick('Dentist')
    await opensAboveItsRow(() => press('.'))
    expect((await screen.findAllByRole('menuitem')).map((b) => b.textContent)).toContain('Move to calendar…V')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    press('v')
    await screen.findByPlaceholderText('Move “Dentist” to…')
    fireEvent.click(palette().getByText('Work'))
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Dentist@' + at(0, 16), which: 'all', calendar: 'c3' } }]))
    await screen.findByText('Moved “Dentist” to me@example.com · Work')
  })

  it('colors an event with L from its calendar’s colors', async () => {
    const server = withHome()
    server.eventColors = { c2: [{ id: '11', color: 'red', name: 'Tomato' }, { id: '2', color: 'mediumseagreen', name: 'Sage' }] }
    server.occurrences = server.occurrences.map((o) => (o.summary === 'Party' ? o.with({ color: 'red' }) : o))
    await start(server)
    await openAgenda()
    const row = (summary: string) => [...document.querySelectorAll<HTMLElement>('.agenda-row')].find((r) => r.textContent?.includes(summary))!
    expect([row('Party'), row('Dentist')].map((r) => [r.style.getPropertyValue('--event'), r.style.getPropertyValue('--calendar')])).toEqual([
      ['#d50000', '#ff2968'],
      ['#ff2968', ''],
    ])
    pick('Dentist')
    press('l')
    await screen.findByPlaceholderText('Color for “Dentist”…')
    expect([...document.querySelectorAll('.palette-item > .dot + span')].map((o) => o.textContent)).toEqual(['Tomato', 'Sage', 'The calendar’s color'])
    fireEvent.click(palette().getByText('Sage'))
    const id = 'Dentist@' + at(0, 16)
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id, which: 'all', color: { id: '2', color: 'mediumseagreen' } } }]))
  })

  it('moves an event to another calendar', async () => {
    const server = withHome()
    server.calendars.push({ id: 'c3', source: 'a1', name: 'Work', color: null, writable: true, hidden: false, error: null, checked: null })
    await start(server)
    await openAgenda()
    const dentist = () => [...document.querySelectorAll('.agenda-row')].find((r) => r.textContent?.includes('Dentist'))!
    fireEvent.contextMenu(dentist(), { clientX: 300, clientY: 200 })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /Move to calendar…/ }))
    expect(await screen.findByPlaceholderText('Move “Dentist” to…')).toBeInTheDocument()
    expect(palette().queryByText('Home')).toBeNull()
    fireEvent.click(palette().getByText('Work'))
    const id = 'Dentist@' + at(0, 16)
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id, which: 'all', calendar: 'c3' } }]))
    pick('Dentist')
    press('e')
    const editor = await screen.findByRole('dialog', { name: 'Edit event' })
    const calendar = within(editor).getByRole('combobox', { name: 'Calendar' })
    await waitFor(() => expect(calendar).toHaveValue('c3'))
    fireEvent.change(calendar, { target: { value: 'c2' } })
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(server.changed[1]).toEqual({ changed: { id, which: 'all', calendar: 'c2' } }))
  })

  it('keeps what was typed into a repeating event when asking which is canceled or the change is refused', async () => {
    const server = withHome()
    server.occurrences.push(occurrence('Yoga', at(0, 7), at(0, 8), { calendar: 'c2', repeats: true }))
    await start(server)
    server.on('PATCH event', () => {
      throw new Refusal('The calendar is locked.', 400)
    })
    await openAgenda()
    pick('Yoga')
    press('e')
    const editor = await screen.findByRole('dialog', { name: 'Edit event' })
    const title = within(editor).getByRole('textbox', { name: 'Title' })
    const asked = async () => {
      fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
      return screen.findByRole('alertdialog', { name: 'Change “Yoga”?' })
    }
    fireEvent.change(title, { target: { value: 'Pilates' } })
    fireEvent.keyDown(await asked(), { key: 'Escape' })
    await waitFor(() => expect(title).toHaveFocus())
    expect(title).toHaveValue('Pilates')
    fireEvent.keyDown(await asked(), { key: 'a' })
    expect(await within(editor).findByRole('alert')).toHaveTextContent('The calendar is locked.')
    expect(title).toHaveValue('Pilates')
  })

  it('gives focus back to the repeat button when its picker closes', async () => {
    const server = await start(withHome())
    await openAgenda()
    pick('Dentist')
    press('e')
    const editor = await screen.findByRole('dialog', { name: 'Edit event' })
    const button = within(editor).getByTitle('How it repeats')
    for (const key of ['Escape', 'Enter']) {
      button.focus()
      fireEvent.click(button)
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'How it repeats' }), { key })
      await waitFor(() => expect(button).toHaveFocus())
    }
    expect(server.changed).toEqual([])
  })

  it('moves all of a repeating event changed and put in another calendar, without asking which', async () => {
    const server = withHome()
    server.calendars.push({ id: 'c3', source: 'a1', name: 'Work', color: null, writable: true, hidden: false, error: null, checked: null })
    server.occurrences.push(occurrence('Yoga', at(0, 7), at(0, 8), { calendar: 'c2', repeats: true }))
    await start(server)
    await openAgenda()
    pick('Yoga')
    press('e')
    const editor = await screen.findByRole('dialog', { name: 'Edit event' })
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Title' }), { target: { value: 'Pilates' } })
    fireEvent.change(within(editor).getByRole('combobox', { name: 'Calendar' }), { target: { value: 'c3' } })
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(server.changed).toEqual([{ changed: expect.objectContaining({ which: 'all', summary: 'Pilates', calendar: 'c3' }) }]))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('makes an event longer by dragging its bottom edge', async () => {
    const server = await start(withHome())
    go('c')
    await waitFor(() => expect(document.querySelector('.calendar')).toBeTruthy())
    press('d')
    await waitFor(() => expect([...document.querySelectorAll('.day-column .event')].some((e) => e.textContent?.includes('Dentist'))).toBe(true))
    document.elementsFromPoint = () => []
    const dentist = [...document.querySelectorAll('.day-column .event')].find((e) => e.textContent?.includes('Dentist'))!
    const edge = dentist.querySelector('.event-resize')!
    fireEvent.pointerDown(edge, { button: 0, clientY: 500 })
    fireEvent.pointerMove(edge, { clientY: 564 })
    fireEvent.pointerUp(edge, { clientY: 564 })
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Dentist@' + at(0, 16), which: 'all', start: at(0, 16), end: at(0, 18), allDay: false } }]))
    expect((await screen.findByText(/“Dentist” to/)).textContent).toMatch(/^Moved the end of “Dentist” to today, 6:00\sPMUndo/)
    press('z')
    await waitFor(() => expect(server.changed[1]).toEqual({ changed: { id: 'Dentist@' + at(0, 16), which: 'all', start: at(0, 16), end: at(0, 17), allDay: false } }))
  })

  describe('undone with Z', () => {
    const dentist = 'Dentist@' + at(0, 16)
    const undone = async () => {
      await waitFor(() => expect(document.querySelector('.toast button')).toBeTruthy())
      press('z')
      expect(await screen.findByText('Undone')).toBeInTheDocument()
    }

    it('takes a new event away again', async () => {
      const server = await start(withHome())
      press('b')
      const input = await screen.findByRole('textbox', { name: 'New event' })
      fireEvent.change(input, { target: { value: 'Lunch with Anna tomorrow 12:30' } })
      fireEvent.keyDown(input, { key: 'Enter' })
      await waitFor(() => expect(server.changed).toHaveLength(1))
      await undone()
      expect(server.changed[1]).toMatchObject({ deleted: expect.any(String), which: 'all' })
      expect(server.occurrences.some((o) => o.summary === 'Lunch with Anna')).toBe(false)
    })

    it('brings a deleted event back', async () => {
      const server = await start(withHome())
      await openAgenda()
      pick('Dentist')
      press('#')
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /Delete/ }))
      await waitFor(() => expect(server.occurrences.some((o) => o.id === dentist)).toBe(false))
      await undone()
      expect(server.occurrences.some((o) => o.id === dentist)).toBe(true)
    })

    it('gives an edited event its title back', async () => {
      const server = await start(withHome())
      await retitle('Dentist', 'Checkup')
      await waitFor(() => expect(server.changed).toHaveLength(1))
      await undone()
      expect(server.changed[1]).toEqual({ changed: { id: dentist, which: 'all', summary: 'Dentist' } })
    })

    const refused = async (done: RegExp) => {
      const said = await screen.findByText(done)
      expect(within(said.closest<HTMLElement>('.toast')!).queryByRole('button', { name: /Undo/ })).toBeNull()
      press('z')
      expect(await screen.findByText('That can’t be undone.')).toBeInTheDocument()
    }
    const retitle = async (event: string, title: string) => {
      await openAgenda()
      pick(event)
      press('e')
      const editor = await screen.findByRole('dialog', { name: 'Edit event' })
      fireEvent.change(within(editor).getByRole('textbox', { name: 'Title' }), { target: { value: title } })
      fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    }

    const withAnna = { attendees: [{ name: 'Anna Schmidt', address: 'anna@example.com', status: 'accepted' }] }

    it('does not change an event with guests again', async () => {
      const server = withHome()
      server.eventDetails[dentist] = withAnna
      await start(server)
      await retitle('Dentist', 'Checkup')
      await refused(/^Saved “Checkup”/)
      expect(server.changed).toHaveLength(1)
    })

    it('does not take back an event made with guests', async () => {
      const server = withHome()
      server.eventDetails[dentist] = withAnna
      await start(server)
      await openAgenda()
      pick('Dentist')
      press('d', { metaKey: true })
      fireEvent.click(within(await screen.findByRole('dialog', { name: 'New event' })).getByRole('button', { name: /Make event/ }))
      await refused(/^Made “Dentist”/)
      expect(server.changed).toHaveLength(1)
    })

    it('does not change a repeating event again', async () => {
      const server = withHome()
      server.occurrences.push(occurrence('Yoga', at(0, 7), at(0, 8), { calendar: 'c2', repeats: true }))
      await start(server)
      await retitle('Yoga', 'Pilates')
      fireEvent.keyDown(await screen.findByRole('alertdialog', { name: 'Change “Yoga”?' }), { key: 't' })
      await refused(/^Saved “Pilates”/)
      expect(server.changed).toHaveLength(1)
    })

    it('leaves an event in the calendar it was moved to', async () => {
      const server = withHome()
      server.calendars.push({ id: 'c3', source: 'a1', name: 'Work', color: null, writable: true, hidden: false, error: null, checked: null })
      await start(server)
      await openAgenda()
      pick('Dentist')
      press('v')
      await screen.findByPlaceholderText('Move “Dentist” to…')
      fireEvent.click(palette().getByText('Work'))
      await refused(/^Moved “Dentist” to/)
      expect(server.changed).toHaveLength(1)
    })

    it('takes the color off again', async () => {
      const server = withHome()
      server.eventColors = { c2: [{ id: '2', color: 'mediumseagreen', name: 'Sage' }] }
      await start(server)
      await openAgenda()
      pick('Dentist')
      press('l')
      await screen.findByPlaceholderText('Color for “Dentist”…')
      fireEvent.click(palette().getByText('Sage'))
      await waitFor(() => expect(server.changed).toHaveLength(1))
      await undone()
      expect(server.changed[1]).toEqual({ changed: { id: dentist, which: 'all', color: null } })
    })

    it('gives an invitation its answer back, but can’t unanswer it', async () => {
      const server = await start(withHome())
      await openAgenda()
      pick('Party')
      await screen.findByRole('group', { name: 'Going?' })
      const party = 'Party@' + at(1, 20)
      press('y')
      await waitFor(() => expect(server.changed).toEqual([{ answered: party, answer: 'accepted' }]))
      press('z')
      expect(await screen.findByText('That can’t be undone.')).toBeInTheDocument()
      emit({ type: 'calendar' })
      const detail = screen.getByRole('complementary', { name: 'Event' })
      await waitFor(() => expect(within(detail).getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-pressed', 'true'))
      fireEvent.click(within(detail).getByRole('button', { name: 'No' }))
      await waitFor(() => expect(server.changed).toHaveLength(2))
      await undone()
      expect(server.changed[2]).toEqual({ answered: party, answer: 'accepted' })
    })

    it('shows the calendars again that showing one alone hid', async () => {
      await start(withHome())
      go('c')
      const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
      const shown = () => within(sidebar).getAllByRole('button', { pressed: true }).map((b) => b.textContent)
      await waitFor(() => expect(shown()).toContain('Team'))
      const before = shown()
      fireEvent.contextMenu(within(sidebar).getByRole('button', { name: 'Home' }), { clientX: 40, clientY: 80 })
      fireEvent.click(screen.getByRole('menuitem', { name: 'Show only this' }))
      await waitFor(() => expect(shown()).toEqual(['Home']))
      press('z')
      await waitFor(() => expect(shown()).toEqual(before))
    })
  })

  it('shows when a half-hour event starts', async () => {
    const server = withHome()
    server.occurrences.push(occurrence('Call', at(0, 11), at(0, 11, 30), { calendar: 'c2' }))
    await start(server)
    go('c')
    press('d')
    await waitFor(() => expect([...document.querySelectorAll('.day-column .event')].some((e) => e.textContent?.includes('Call'))).toBe(true))
    const call = [...document.querySelectorAll('.day-column .event')].find((e) => e.textContent?.includes('Call'))!
    expect(call.querySelector('.event-when')?.textContent).toMatch(/^11:00\sAM$/)
  })

  it('starts an event at the time right-clicked in empty time', async () => {
    await start(withHome())
    go('c')
    await waitFor(() => expect(document.querySelectorAll('.week .day-column')).toHaveLength(7))
    const today = document.querySelector<HTMLElement>(`.week .day-column[data-day="${new Date(dayOf(0) + 'T00:00:00').toISOString()}"]`)!
    const right = createEvent.contextMenu(today, { clientX: 300, clientY: 200 })
    Object.defineProperty(right, 'offsetY', { value: 14.5 * STANDARD_HOUR })
    fireEvent(today, right)
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual([expect.stringMatching(/^New event at 2:30\sPM…$/), 'New all-day event…'])
    fireEvent.click(screen.getByRole('menuitem', { name: /New event at/ }))
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    expect(within(editor).getByRole('combobox', { name: 'Start time' })).toHaveAttribute('data-value', '14:30')
  })

  it('offers what to do with an event in the day beside the mail too', async () => {
    await start(withHome())
    press('d')
    await waitFor(() => expect([...document.querySelectorAll('.day-panel .event')].some((e) => e.textContent?.includes('Dentist'))).toBe(true))
    const dentist = [...document.querySelectorAll('.day-panel .event')].find((e) => e.textContent?.includes('Dentist'))!
    fireEvent.contextMenu(dentist, { clientX: 300, clientY: 200 })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Open', 'Edit…', 'Move to calendar…', 'Color…', 'Duplicate…', 'Save as .ics…', 'Delete…'])
  })

  it('closes an event in the day beside the mail once it leaves that day', async () => {
    const server = await start(withHome())
    press('d')
    await waitFor(() => expect([...document.querySelectorAll('.day-panel .event')].some((e) => e.textContent?.includes('Dentist'))).toBe(true))
    fireEvent.click([...document.querySelectorAll('.day-panel .event')].find((e) => e.textContent?.includes('Dentist'))!)
    await waitFor(() => expect(document.querySelector('.day-panel .event-detail h2')?.textContent).toBe('Dentist'))
    server.occurrences = server.occurrences.filter((o) => o.summary !== 'Dentist')
    emit({ type: 'calendar' })
    await waitFor(() => expect(document.querySelector('.day-panel .event-detail')).toBeNull())
  })

  it('edits an event of one’s own with E, sending only what changed', async () => {
    const server = await start(withHome())
    await openAgenda()
    pick('Dentist')
    press('e')
    const editor = await screen.findByRole('dialog', { name: 'Edit event' })
    expect(within(editor).getByRole('textbox', { name: 'Title' })).toHaveValue('Dentist')
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Title' }), { target: { value: 'Dentist, Dr. Weber' } })
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Dentist@' + at(0, 16), which: 'all', summary: 'Dentist, Dr. Weber' } }]))
  })

  it('edits an event Gmail made as one’s own', async () => {
    const server = withHome()
    const id = 'Dentist@' + at(0, 16)
    server.eventDetails[id] = { fromGmail: true }
    const stay = { name: 'Grand Fortune Hotel', address: '10F., No. 6-1 Sakura Street, 250-0311 Hakone', phone: '+81 3 5550 1234', checkIn: '2026-11-18T15:00', checkOut: '2026-11-20T11:00', reference: '5817132440' }
    server.bookings[id] = { mail: { messageId: '<stay@agoda>', accountId: 'a1', subject: 'Your booking is confirmed', from: 'Agoda', date: '2026-10-01T08:00:00.000Z' }, kind: 'hotels', booked: stay }
    await start(server)
    await openAgenda()
    pick('Dentist')
    press('e')
    const editor = await screen.findByRole('dialog', { name: 'Edit event' })
    expect(editor).toHaveTextContent('Saving makes it an event of your own in place of the one Gmail made.')
    expect(within(editor).getByRole('textbox', { name: 'Notes' })).toHaveValue(
      'Grand Fortune Hotel\n10F., No. 6-1 Sakura Street, 250-0311 Hakone\n+81 3 5550 1234\n\nCheck-in: Wed, Nov 18, 2026 3:00 PM\nCheck-out: Fri, Nov 20, 2026 11:00 AM\nBooking 5817132440',
    )
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Title' }), { target: { value: 'Dentist, Dr. Weber' } })
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    await waitFor(() =>
      expect(server.changed).toEqual([
        {
          made: expect.objectContaining({
            calendar: 'c2',
            summary: 'Dentist, Dr. Weber',
            description: expect.stringContaining('Booking 5817132440'),
            mail: { messageId: '<stay@agoda>', subject: 'Your booking is confirmed' },
          }),
        },
        { deleted: id, which: 'all' },
      ]),
    )
  })

  it('makes a repeating event', async () => {
    const server = await start(withHome())
    press('b')
    const input = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.change(input, { target: { value: 'Yoga every week 7am' } })
    expect(document.querySelector('.quick-event .quick-line-read')!.textContent).toMatch(/Every week on \w+day/)
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toEqual([{ made: expect.objectContaining({ summary: 'Yoga', repeat: 'FREQ=WEEKLY' }) }]))
    press('b')
    const again = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.change(again, { target: { value: 'Review fri 3pm' } })
    fireEvent.keyDown(again, { key: 'Tab' })
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    fireEvent.click(within(editor).getByRole('button', { name: 'Doesn’t repeat' }))
    pickRepeat('2 weeks')
    fireEvent.change(within(editor).getByRole('combobox', { name: 'Ends' }), { target: { value: 'after' } })
    fireEvent.change(within(editor).getByRole('spinbutton', { name: 'Times' }), { target: { value: '6' } })
    fireEvent.keyDown(editor, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(server.changed[1]).toEqual({ made: expect.objectContaining({ summary: 'Review', repeat: 'FREQ=WEEKLY;INTERVAL=2;COUNT=6' }) }))
  })

  it('tells an all-day event’s day and place on hover, as other events do', async () => {
    const server = withCalendar()
    server.occurrences.push(occurrence('Retreat', dayOf(0), dayOf(1), { location: 'Lake house' }))
    await start(server)
    go('c')
    await waitFor(() => expect(document.querySelector('.week-day.today .all-day-event')).toBeTruthy())
    expect(document.querySelector('.week-day.today .all-day-event')).toHaveAttribute('title', 'Retreat\nAll day\nLake house')
  })

  it('closes an open event on a click outside it, in the calendar or beside it', async () => {
    const server = withHome()
    server.occurrences.push(occurrence('Yoga', at(0, 7), at(0, 8), { calendar: 'c2' }))
    await start(server)
    await openAgenda()
    const event = () => screen.queryByRole('complementary', { name: 'Event' })
    pick('Yoga')
    await waitFor(() => expect(event()).toBeTruthy())
    fireEvent.mouseDown(document.querySelector('.agenda-day h3')!)
    await waitFor(() => expect(event()).toBeNull())
    pick('Yoga')
    await waitFor(() => expect(event()).toBeTruthy())
    fireEvent.mouseDown(screen.getByRole('navigation', { name: 'Calendar' }))
    await waitFor(() => expect(event()).toBeNull())
  })

  it('changes a repeating event from one occurrence on', async () => {
    const server = withHome()
    server.occurrences.push(occurrence('Yoga', at(0, 7), at(0, 8), { calendar: 'c2', repeats: true }))
    server.eventDetails['Yoga@' + at(0, 7)] = { repeat: 'FREQ=DAILY;COUNT=10' }
    await start(server)
    await openAgenda()
    pick('Yoga')
    await waitFor(() => expect(document.querySelector('.event-detail-tag')?.textContent).toContain('Every day, 10 times'))
    press('e')
    const editor = await screen.findByRole('dialog', { name: 'Edit event' })
    expect(within(editor).getByRole('spinbutton', { name: 'Times' })).toHaveValue(10)
    fireEvent.click(within(editor).getByRole('button', { name: 'Every day' }))
    pickRepeat('Every weekday')
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    const asked = await screen.findByRole('alertdialog', { name: 'Change how “Yoga” repeats?' })
    expect(within(asked).queryByRole('button', { name: /This event/ })).toBeNull()
    fireEvent.keyDown(asked, { key: 'f' })
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Yoga@' + at(0, 7), which: 'following', repeat: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=10' } }]))
    pick('Yoga')
    press('#')
    const deleting = await screen.findByRole('alertdialog', { name: 'Delete “Yoga”?' })
    expect(within(deleting).getByRole('button', { name: /This and following/ })).toBeTruthy()
    fireEvent.keyDown(deleting, { key: 'f' })
    await waitFor(() => expect(server.changed.at(-1)).toEqual({ deleted: 'Yoga@' + at(0, 7), which: 'following' }))
  })

  it('gives an event several reminders', async () => {
    const server = await start(withHome())
    await openAgenda()
    pick('Dentist')
    press('e')
    const editor = await screen.findByRole('dialog', { name: 'Edit event' })
    const reminders = () => within(editor).queryAllByRole('combobox', { name: /^Reminder/ }).map((s) => (s as HTMLSelectElement).selectedOptions[0].textContent)
    expect(reminders()).toEqual(['10 minutes before'])
    fireEvent.click(within(editor).getByRole('button', { name: 'Add another' }))
    fireEvent.change(within(editor).getByRole('combobox', { name: 'Reminder 2' }), { target: { value: '1440' } })
    expect(reminders()).toEqual(['10 minutes before', '1 day before'])
    fireEvent.click(within(editor).getByRole('button', { name: 'Remove reminder 1' }))
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(server.changed).toEqual([{ changed: { id: 'Dentist@' + at(0, 16), which: 'all', reminders: [1440] } }]))
  })

  it('reminds of an all-day event on the clock', async () => {
    const server = withHome()
    server.accounts[0].kind = 'google'
    for (const calendar of server.calendars) calendar.reminders = 5
    await start(server)
    press('b')
    const input = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.change(input, { target: { value: 'Offsite fri' } })
    fireEvent.keyDown(input, { key: 'Tab' })
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    const first = () => (within(editor).queryByRole('combobox', { name: 'Reminder 1' }) as HTMLSelectElement | null)?.selectedOptions[0].textContent
    expect(within(editor).getByText('No reminder')).toBeInTheDocument()
    fireEvent.click(within(editor).getByRole('switch', { name: 'All day' }))
    expect(first()).toBe('10 minutes before')
    fireEvent.click(within(editor).getByRole('switch', { name: 'All day' }))
    expect(first()).toBeUndefined()
    fireEvent.click(within(editor).getByRole('button', { name: 'Add a reminder' }))
    expect(first()).toBe('On the day at 9:00')
    expect(within(editor).getByText(/Google keeps only reminders before an event starts/)).toBeInTheDocument()
    fireEvent.change(within(editor).getByRole('combobox', { name: 'Reminder 1' }), { target: { value: '900' } })
    expect(within(editor).queryByText(/Google keeps only/)).toBeNull()
    fireEvent.keyDown(editor, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(server.changed).toEqual([{ made: expect.objectContaining({ summary: 'Offsite', allDay: true, reminders: [900] }) }]))
  })

  it('opens the editor and the calendar from dispatch: links', async () => {
    const server = await start(withHome())
    emit({ type: 'link', url: `dispatch://event?title=Offsite&start=${dayOf(3)}&end=${dayOf(4)}&location=Lisbon` })
    const editor = await screen.findByRole('dialog', { name: 'New event' })
    expect(within(editor).getByRole('textbox', { name: 'Title' })).toHaveValue('Offsite')
    expect(within(editor).getByRole('switch', { name: 'All day' })).toBeChecked()
    expect(within(editor).getByRole('button', { name: 'Start date' })).toHaveAttribute('data-value', dayOf(3))
    expect(within(editor).getByRole('button', { name: 'End date' })).toHaveAttribute('data-value', dayOf(4))
    fireEvent.click(within(editor).getByRole('button', { name: /Cancel/ }))
    expect(server.changed).toEqual([])
    emit({ type: 'link', url: `dispatch://calendar?date=${dayOf(1)}&view=day` })
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    await waitFor(() => expect(screen.getByRole('button', { name: /^Day/ })).toHaveAttribute('aria-pressed', 'true'))
    const title = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${dayOf(1)}T00:00:00`))
    await waitFor(() => expect(document.querySelector('.section-head-heading')!.textContent).toBe(title))
  })

  it('shows the event a reminder was clicked for', async () => {
    await start(withHome())
    emit({ type: 'event', id: 'Party@' + at(1, 20), start: at(1, 20) })
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect(within(detail).getByRole('heading', { name: 'Party' })).toBeTruthy())
  })
})
