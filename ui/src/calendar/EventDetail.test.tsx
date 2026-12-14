import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FakeServer } from '../../../test/fake-backend'
import { Occurrence, type CalendarEventFields } from '../../../server/api/calendar.ts'
import { EventDetail } from './EventDetail'
import { eventStyle } from './calendar'
import type { EventActions } from './Events'

afterEach(() => vi.unstubAllGlobals())

const style = eventStyle('#123456')

const eventData = (more: Partial<CalendarEventFields>): CalendarEventFields => ({
  id: 'event', uid: 'event', summary: 'Event', location: '', description: '', meeting: null, url: null, start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', allDay: false,
  repeat: null, repeats: false, cancelled: false, organizer: null, attendees: [], files: [], calendar: 'work', calendarName: 'Work', sequence: 0, writable: false, kind: null,
  answer: null, mine: false, fromGmail: false, guestsCanModify: false, birthday: null, mail: null, reminders: null, timeZone: null, endTimeZone: null, color: null, ...more,
})

it('names the meeting service in place of a location that only says it, and opens the meeting from it', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  const meeting = 'https://teams.microsoft.com/l/meetup-join/example'
  server.on('GET event', () => eventData({
    id: 'townhall', summary: 'Townhall Meeting', location: 'Microsoft Teams-Besprechung', meeting,
    start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], calendarName: 'Work',
  }))
  render(<EventDetail id="townhall" style={style} onClose={() => {}} />)
  await screen.findByText('Townhall Meeting')
  expect(screen.getByRole('link', { name: 'Teams' })).toHaveAttribute('href', meeting)
  expect(screen.queryByText('Microsoft Teams-Besprechung')).toBeNull()
})

it('lists no guests when the only one is me', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  const me = { address: 'me@example.com', name: 'Me', status: 'accepted', me: true }
  server.on('GET event', () => eventData({
    id: 'flight', summary: 'Flight', location: '', meeting: null, start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z',
    organizer: { address: me.address, name: me.name }, attendees: [me], files: [], calendarName: 'Main',
  }))
  render(<EventDetail id="flight" style={style} onClose={() => {}} />)
  await screen.findByText('Flight')
  expect(screen.queryByText('1 guest')).toBeNull()
  expect(screen.queryByText(/Organizer/)).toBeNull()
})

it('shows what the calendar shows of the event while the rest of it loads', () => {
  const server = new FakeServer({ accounts: [] }).install()
  server.on('GET event', () => new Promise(() => {}))
  const occurrence = new Occurrence({
    id: 'standup', calendar: 'work', uid: 'standup', start: '2026-09-12T09:00:00Z', end: '2026-09-12T09:15:00Z', allDay: false,
    summary: 'Standup', location: '', status: 'confirmed', busy: true, answer: null, repeats: false, mine: true, reschedulable: true, color: null,
  })
  render(<EventDetail id="standup" occurrence={occurrence} style={style} onClose={() => {}} />)
  expect(screen.getByRole('heading', { name: 'Standup' })).toBeInTheDocument()
})

it('shows a birthday by who it is and how old they turn', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  server.on('GET event', () => eventData({
    id: 'anna', summary: 'Anna Weber', location: '', start: '2026-11-28', end: '2026-11-29', allDay: true, repeats: true, repeat: 'FREQ=YEARLY',
    attendees: [], files: [], calendarName: 'Birthdays', birthday: { born: '2001-11-28', of: 'anna@example.com' },
  }))
  const onPerson = vi.fn()
  render(<EventDetail id="anna" style={style} onClose={() => {}} onPerson={onPerson} />)
  expect(await screen.findByText('Birthday · turns 25')).toBeInTheDocument()
  expect(screen.queryByText('All day')).toBeNull()
  expect(screen.queryByText(/Every year/)).toBeNull()
  expect(screen.getAllByText('Anna Weber')).toHaveLength(1)
  fireEvent.click(screen.getByTitle('Show in People'))
  expect(onPerson).toHaveBeenCalledWith('anna@example.com')
})

it('still offers Maps for a physical location alongside a Teams meeting', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  server.on('GET event', () => eventData({
    id: 'hybrid', summary: 'Hybrid meeting', location: 'Room 4', meeting: 'https://teams.microsoft.com/l/meetup-join/example',
    start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], calendarName: 'Work',
  }))
  render(<EventDetail id="hybrid" style={style} onClose={() => {}} />)
  await screen.findByText('Hybrid meeting')
  expect(screen.getByRole('button', { name: 'Room 4' })).toHaveAttribute('title', 'Show in Maps')
})

it('links other meeting labels and web addresses in locations', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  const event = eventData({ id: 'call', summary: 'Call', location: 'Zoom Meeting', meeting: 'https://zoom.us/j/123', start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], calendarName: 'Work' })
  server.on('GET event', () => event)
  const view = render(<EventDetail id="call" style={style} onClose={() => {}} />)
  await screen.findByText('Call')
  expect(screen.getByRole('link', { name: 'Zoom' })).toHaveAttribute('href', event.meeting)
  event.location = 'https://video.example.org/room'
  view.rerender(<EventDetail id="call" style={style} version={1} onClose={() => {}} />)
  expect(await screen.findByRole('link', { name: event.location })).toHaveAttribute('href', event.location)
})

it('links to the files an event links to', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  const url = 'https://docs.google.com/spreadsheets/d/q3numbers/edit'
  server.on('GET event', () => eventData({
    id: 'review', summary: 'Q3 review', location: '', meeting: null, start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], calendarName: 'Work',
    files: [{ name: 'Q3 numbers', url, type: 'application/vnd.google-apps.spreadsheet' }],
  }))
  render(<EventDetail id="review" style={style} onClose={() => {}} />)
  const link = await screen.findByRole('link', { name: /^Q3 numbers/ })
  expect(link).toHaveAttribute('href', url)
  expect(link).toHaveAttribute('target', '_blank')
})

it('shows a meeting’s notes formatted, with how to dial in apart', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  const meet = '-::~:~::~:~::-\nJoin with Google Meet: https://meet.google.com/abc-defg-hij\nOr dial: (US) +1 224-555-0137 PIN: 123456789#\nMore phone numbers: https://tel.meet/abc-defg-hij\n-::~:~::~:~::-'
  server.on('GET event', () => eventData({
    id: 'sync', summary: 'Weekly sync', location: '', meeting: 'https://meet.google.com/abc-defg-hij', description: `**Agenda**\n- Budget\n![](https://track.example/p.gif)\n\n${meet}`,
    start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], calendarName: 'Work',
  }))
  render(<EventDetail id="sync" style={style} onClose={() => {}} />)
  const notes = await screen.findByRole('textbox', { name: 'Notes' })
  expect(notes.querySelector('strong')).toHaveTextContent('Agenda')
  expect(notes.querySelector('img:not(.ProseMirror-separator)')).toHaveAttribute('src', '')
  expect(notes).not.toHaveTextContent('Please do not edit')
  expect(notes).not.toHaveTextContent('meet.google.com')
  expect(screen.getByRole('link', { name: 'More numbers' })).toHaveAttribute('href', 'https://tel.meet/abc-defg-hij')
  fireEvent.click(screen.getByRole('button', { name: '+1 224-555-0137' }))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('+12245550137,,123456789#'))
  fireEvent.click(screen.getByRole('button', { name: /PIN/ }))
  await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('123456789#'))
})

it('answers an invitation in a calendar Dispatch can’t change, as its mail does', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  server.on('GET event', () => eventData({
    id: 'offsite', summary: 'Offsite', location: '', start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], calendarName: 'Team',
    mine: false, answer: 'needs-action', writable: false, cancelled: false,
  }))
  const answer = vi.fn()
  render(<EventDetail id="offsite" style={style} actions={{ answer } as unknown as EventActions} onClose={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Yes' }))
  expect(answer).toHaveBeenCalledWith(expect.objectContaining({ id: 'offsite' }), 'accepted', true)
})
