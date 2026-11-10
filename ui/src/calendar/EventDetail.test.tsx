import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FakeServer } from '../../../test/fake-backend'
import { EventDetail } from './EventDetail'

afterEach(() => vi.unstubAllGlobals())

it('opens a Teams meeting from its location instead of looking it up in Maps', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  const meeting = 'https://teams.microsoft.com/l/meetup-join/example'
  server.on('GET event', () => ({
    id: 'townhall', summary: 'Townhall Meeting', location: 'Microsoft Teams-Besprechung', meeting,
    start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], calendarName: 'Work',
  }))
  render(<EventDetail id="townhall" color="#123456" onClose={() => {}} />)
  await screen.findByText('Townhall Meeting')
  expect(screen.getByRole('link', { name: 'Microsoft Teams-Besprechung' })).toHaveAttribute('href', meeting)
})

it('shows what the calendar shows of the event while the rest of it loads', () => {
  const server = new FakeServer({ accounts: [] }).install()
  server.on('GET event', () => new Promise(() => {}))
  const occurrence = {
    id: 'standup', calendar: 'work', uid: 'standup', start: '2026-09-12T09:00:00Z', end: '2026-09-12T09:15:00Z', allDay: false,
    summary: 'Standup', location: '', status: 'confirmed', busy: true, answer: null, repeats: false, mine: true,
  }
  render(<EventDetail id="standup" occurrence={occurrence} color="#123456" onClose={() => {}} />)
  expect(screen.getByRole('heading', { name: 'Standup' })).toBeInTheDocument()
})

it('still offers Maps for a physical location alongside a Teams meeting', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  server.on('GET event', () => ({
    id: 'hybrid', summary: 'Hybrid meeting', location: 'Room 4', meeting: 'https://teams.microsoft.com/l/meetup-join/example',
    start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], calendarName: 'Work',
  }))
  render(<EventDetail id="hybrid" color="#123456" onClose={() => {}} />)
  await screen.findByText('Hybrid meeting')
  expect(screen.getByRole('button', { name: 'Room 4' })).toHaveAttribute('title', 'Show in Maps')
})

it('links other meeting labels and web addresses in locations', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  const event = { id: 'call', summary: 'Call', location: 'Zoom Meeting', meeting: 'https://zoom.us/j/123', start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], calendarName: 'Work' }
  server.on('GET event', () => event)
  const view = render(<EventDetail id="call" color="#123456" onClose={() => {}} />)
  await screen.findByText('Call')
  expect(screen.getByRole('link', { name: 'Zoom Meeting' })).toHaveAttribute('href', event.meeting)
  event.location = 'https://video.example.org/room'
  view.rerender(<EventDetail id="call" color="#123456" version={1} onClose={() => {}} />)
  expect(await screen.findByRole('link', { name: event.location })).toHaveAttribute('href', event.location)
})

it('links to the files an event links to, each opening where it is kept', async () => {
  const server = new FakeServer({ accounts: [] }).install()
  const url = 'https://docs.google.com/spreadsheets/d/q3numbers/edit'
  server.on('GET event', () => ({
    id: 'review', summary: 'Q3 review', location: '', meeting: null, start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], calendarName: 'Work',
    files: [{ name: 'Q3 numbers', url, type: 'application/vnd.google-apps.spreadsheet' }],
  }))
  render(<EventDetail id="review" color="#123456" onClose={() => {}} />)
  const link = await screen.findByRole('link', { name: /^Q3 numbers/ })
  expect(link).toHaveAttribute('href', url)
  expect(link).toHaveAttribute('target', '_blank')
})
