import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, mail } from '../../test/fake-backend'
import type { Invite, Message, Person } from './api'
import { InviteCard, MessageInvite, when } from './Invite'
import { clock } from './times'

const me = account('a1', 'me@example.com', 'Me')
const isOwn = (p: Person) => p.address === me.email
const invite = (fields: Partial<Invite> = {}): Invite => ({
  method: 'REQUEST',
  uid: 'review@example.com',
  summary: 'Q3 budget review',
  location: 'Room 4.12',
  description: '',
  start: '2026-10-22T08:00:00.000Z',
  end: '2026-10-22T09:00:00.000Z',
  allDay: false,
  repeats: false,
  cancelled: false,
  organizer: { name: 'Anna Schmidt', address: 'anna@example.com' },
  attendees: [
    { name: '', address: 'me@example.com', status: 'needs-action' },
    { name: 'Anna Schmidt', address: 'anna@example.com', status: 'accepted' },
  ],
  answer: null,
  ...fields,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function show(fields: Partial<Invite> = {}, onShow?: (invite: Invite) => void) {
  const server = new FakeServer({ accounts: [me] }).install()
  const message = mail({ accountId: 'a1', folder: 'INBOX', uid: 7, messageId: '<invitation@example.com>' })
  render(<InviteCard invite={invite(fields)} summary={message} isOwn={isOwn} onShow={onShow} />)
  return server
}
const pressed = () => screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)

describe('InviteCard', () => {
  it('shows what, when, where and who, and answers the organizer', async () => {
    const server = show()
    server.on('POST rsvp', () => ({ answer: 'accepted' }))
    screen.getByText('Q3 budget review')
    screen.getByText('Room 4.12')
    screen.getByText(/From Anna Schmidt · 1 guest/)
    expect(pressed()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    await waitFor(() => expect(pressed()).toEqual(['Yes']))
    expect(server.requests('POST rsvp')[0].body).toEqual({ accountId: 'a1', folder: 'INBOX', uid: 7, messageId: '<invitation@example.com>', answer: 'accepted' })
    screen.getByText(/You said yes/)
  })

  it('finds the meeting an Outlook mail says was called off once the calendar has it, removes it, and says so', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    let held: Invite | null = null
    server.on('GET called-off', () => ({ invite: held }))
    const onRemove = vi.fn()
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const message = { calledOff: { subject: 'Abgesagt: Mentoring', topic: 'Mentoring', organizer: 'anna@example.com' } } as Message
    const shown = (version: number) => <MessageInvite message={message} summary={summary} isOwn={isOwn} onRemove={onRemove} version={version} />
    const { rerender } = render(shown(1))
    await waitFor(() => expect(server.requests('GET called-off')).toHaveLength(1))
    expect(Object.fromEntries(server.requests('GET called-off')[0].params)).toMatchObject({ account: 'a1', subject: 'Abgesagt: Mentoring', topic: 'Mentoring', organizer: 'anna@example.com' })
    expect(screen.queryByText('Cancelled')).toBeNull()

    // The calendar learns of it after the mail came.
    held = invite({ method: 'CANCEL', summary: 'Mentoring', cancelled: true, event: 'cal-1 /mentoring' })
    rerender(shown(2))
    await screen.findByText('Cancelled')
    screen.getByText('Mentoring')
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove from calendar' }))
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ event: 'cal-1 /mentoring' }))

    held = null
    rerender(shown(3))
    await screen.findByText('Removed from your calendar')
    expect(screen.queryByRole('button', { name: 'Remove from calendar' })).toBeNull()
  })

  it('offers no removing for a called-off invitation whose event is not in the calendar', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    server.on('GET called-off', () => ({ invite: null }))
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const called = invite({ method: 'CANCEL', cancelled: true })
    render(<MessageInvite message={{ invite: called, calledOff: { uid: called.uid, start: called.start } } as Message} summary={summary} isOwn={isOwn} onRemove={vi.fn()} />)
    await waitFor(() => expect(server.requests('GET called-off')).toHaveLength(1))
    screen.getByText('Cancelled')
    expect(screen.queryByRole('button', { name: 'Remove from calendar' })).toBeNull()
  })

  it('shows the event in the calendar from its title, where there is one', () => {
    const onShow = vi.fn()
    show({}, onShow)
    fireEvent.click(screen.getByRole('button', { name: 'Q3 budget review' }))
    expect(onShow).toHaveBeenCalledWith(expect.objectContaining({ uid: 'review@example.com', start: '2026-10-22T08:00:00.000Z' }))
  })

  it('leaves the title as text without a calendar', () => {
    show()
    expect(screen.queryByRole('button', { name: 'Q3 budget review' })).toBeNull()
  })

  it('shows the answer given before', () => {
    show({ answer: 'tentative' })
    expect(pressed()).toEqual(['Maybe'])
  })

  it('says why an answer did not go', async () => {
    const server = show()
    server.on('POST rsvp', () => {
      throw new Error('Mailbox full')
    })
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    await screen.findByText('Mailbox full')
    expect(pressed()).toEqual([])
  })

  it('offers no answers to a cancellation', () => {
    show({ method: 'CANCEL', cancelled: true })
    screen.getByText('Cancelled')
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
  })

  it('offers no answers to your own invitation', () => {
    show({ organizer: { name: 'Me', address: 'me@example.com' } })
    screen.getByText(/From you/)
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
  })

  it('shows a guest’s answer', () => {
    show({ method: 'REPLY', attendees: [{ name: 'Ben Okafor', address: 'ben@example.com', status: 'declined' }] })
    screen.getByText('Ben Okafor said no')
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
  })
})

describe('when', () => {
  it('puts the times of one day after the day', () => {
    const text = when({ start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z', allDay: false })
    expect(text.split(' · ')).toHaveLength(2)
    expect(text).toContain(clock(new Date('2026-10-22T08:00:00.000Z')))
  })

  it('counts an all-day event to the day before its end', () => {
    const one = when({ start: '2026-10-22', end: '2026-10-23', allDay: true })
    expect(one).toMatch(/, all day$/)
    expect(one).not.toContain('–')
    const three = when({ start: '2026-10-22', end: '2026-10-25', allDay: true })
    expect(three).toContain(new Date(2026, 9, 24).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))
  })
})
