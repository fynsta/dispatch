import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { account, FakeServer, Refusal } from '../../../test/fake-backend'
import { describe as dayAndTime } from '../times'
import { GuestTimes } from './GuestTimes'
import type { FreeBusy } from '../../../server/api/calendar.js'

const me = { ...account('g1', 'me@gmail.com', 'Me'), kind: 'google' as const }
const anna = { name: 'Anna', address: 'anna@example.com' }
const ben = { name: '', address: 'ben@elsewhere.org' }
// A time tomorrow, here.
const at = (hour: number, minutes = 0) => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(hour, minutes, 0, 0)
  return d
}
const span = (from: Date, to: Date) => ({ start: from.toISOString(), end: to.toISOString() })

function show(answer: FreeBusy | (() => never), onMove = vi.fn()) {
  const server = new FakeServer({ accounts: [me] }).install()
  server.on('POST free-busy', typeof answer === 'function' ? answer : () => answer)
  render(<GuestTimes calendar="g1:mine" account={me} guests={[anna, ben]} start={at(10)} end={at(11)} uid="review" onMove={onMove} />)
  return { server, onMove }
}

const week = { from: at(0).toISOString(), to: new Date(at(0).getTime() + 7 * 86_400_000).toISOString() }

describe('GuestTimes', () => {
  it('asks for the event’s guests, and says who is busy then and whose calendar can’t be seen', async () => {
    const { server } = show({ ...week, you: [], guests: { [anna.address]: [span(at(10, 30), at(12))], [ben.address]: null }, free: [span(at(14), at(15))] })
    expect(await screen.findByRole('status')).toHaveTextContent('Busy then: Anna')
    expect(screen.getByText('Calendar not shared')).toBeInTheDocument()
    expect(server.requests('POST free-busy')[0].body).toEqual({ calendar: 'g1:mine', guests: [anna.address, ben.address], start: at(10).toISOString(), end: at(11).toISOString(), uid: 'review' })
  })

  it('moves the event to the next time everyone is free', async () => {
    const { onMove } = show({ ...week, you: [], guests: { [anna.address]: [], [ben.address]: [] }, free: [span(at(9), at(10)), span(at(14), at(15))] })
    expect(await screen.findByRole('status')).toHaveTextContent('Everyone is free then.')
    fireEvent.click(screen.getByRole('button', { name: `Next free: ${dayAndTime(at(14))}` }))
    expect(onMove).toHaveBeenCalledWith(at(14))
  })

  it('shows a guest just added as loading, not unshared, while it asks for their calendar', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    server.on('POST free-busy', ({ body }) => ({ ...week, you: [], guests: Object.fromEntries(body.guests.map((g: string) => [g, []])), free: [] }))
    const props = { calendar: 'g1:mine', account: me, start: at(10), end: at(11), onMove: vi.fn() }
    const { rerender } = render(<GuestTimes {...props} guests={[anna]} />)
    expect(await screen.findByRole('status')).toHaveTextContent('Everyone is free then.')
    rerender(<GuestTimes {...props} guests={[anna, ben]} />)
    expect(screen.queryByText('Calendar not shared')).toBeNull()
    expect(document.querySelectorAll('.guest-times-track[aria-busy="true"]')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('Everyone is free then.')
    await waitFor(() => expect(document.querySelectorAll('.guest-times-track[aria-busy]')).toHaveLength(0))
    expect(server.requests('POST free-busy')).toHaveLength(2)
    expect(screen.queryByText('Calendar not shared')).toBeNull()
  })

  it('shows nothing when no guest’s calendar can be seen', async () => {
    const { server } = show({ ...week, you: [{ ...span(at(9), at(10)), allDay: false }], guests: { [anna.address]: null, [ben.address]: null }, free: [span(at(14), at(15))] })
    await waitFor(() => expect(server.requests('POST free-busy')).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByText('Calendar not shared')).toBeNull()
  })

  it('offers to sign in again where Google hasn’t allowed it', async () => {
    show(() => {
      throw Object.assign(new Refusal('Dispatch may not see when guests are free yet. Sign in again to allow it.', 403), { access: 'google', permission: 'free-busy' })
    })
    expect(await screen.findByRole('button', { name: 'Sign in to Google again' })).toBeInTheDocument()
  })
})
