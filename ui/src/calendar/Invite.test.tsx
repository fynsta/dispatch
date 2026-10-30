import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, mail } from '../../../test/fake-backend'
import type { Invite, Message, Person } from '../api'
import { InviteCard, MessageInvite, when } from './Invite'
import { clock } from '../times'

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
    screen.getByText(/· Room 4\.12$/)
    screen.getByText('Invitation')
    // The user is no guest of their own.
    screen.getByText('From Anna Schmidt')
    expect(pressed()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    await waitFor(() => expect(pressed()).toEqual(['Yes']))
    expect(server.requests('POST rsvp')[0].body).toEqual({ accountId: 'a1', folder: 'INBOX', uid: 7, messageId: '<invitation@example.com>', answer: 'accepted', tell: true })
    screen.getByText(/You said yes/)
  })

  it('answers without telling the organizer when ⌥ is held', async () => {
    const server = show()
    server.on('POST rsvp', () => ({ answer: 'declined' }))
    const no = screen.getByRole('button', { name: 'No' })
    expect(no.title).toBe('⌥-click to answer without telling Anna Schmidt')
    fireEvent.click(no, { altKey: true })
    await waitFor(() => expect(pressed()).toEqual(['No']))
    expect(server.requests('POST rsvp')[0].body).toMatchObject({ answer: 'declined', tell: false })
  })

  it('finds the meeting an Outlook mail says was called off once the calendar has it, removes it, and says so', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    let held: Invite | null = null
    server.on('GET meeting', () => ({ invite: held }))
    const onRemove = vi.fn()
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const message = { meeting: { subject: 'Abgesagt: Mentoring', topic: 'Mentoring', organizer: 'anna@example.com' } } as Message
    const shown = (version: number) => <MessageInvite message={message} summary={summary} isOwn={isOwn} onRemove={onRemove} version={version} />
    const { rerender } = render(shown(1))
    await waitFor(() => expect(server.requests('GET meeting')).toHaveLength(1))
    expect(Object.fromEntries(server.requests('GET meeting')[0].params)).toMatchObject({ account: 'a1', subject: 'Abgesagt: Mentoring', topic: 'Mentoring', organizer: 'anna@example.com' })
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

  it('shows a cancelling Exchange tells of though the meeting is not in the calendar, and one removed as removed', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    const called = invite({ method: 'CANCEL', uid: '', summary: 'Mentoring', cancelled: true, attendees: [] })
    let answer: { invite: Invite | null; calendars: boolean } = { invite: called, calendars: true }
    server.on('GET meeting', () => answer)
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const message = { meeting: { subject: 'Abgesagt: Mentoring', messageId: '<cancel@outlook.com>', organizer: 'anna@example.com' } } as Message
    const shown = (version: number) => <MessageInvite message={message} summary={summary} isOwn={isOwn} onRemove={vi.fn()} version={version} />
    const { rerender } = render(shown(1))
    await screen.findByText('Not in your calendar')
    screen.getByText('Cancelled')
    expect(Object.fromEntries(server.requests('GET meeting')[0].params)).toMatchObject({ messageId: '<cancel@outlook.com>' })

    // Then the calendar has it, and it is removed: Exchange still tells of the cancelling.
    answer = { invite: { ...called, event: 'cal-1 /mentoring' }, calendars: true }
    rerender(shown(2))
    await screen.findByRole('button', { name: 'Remove from calendar' })
    answer = { invite: called, calendars: true }
    rerender(shown(3))
    await screen.findByText('Removed from your calendar')
  })

  it('shows the meeting an Outlook mail invites to, which Exchange tells of, to answer, and tells of it once', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    const meeting = invite({ uid: 'board', summary: 'Team Weekly', event: 'cal-1 /board' })
    let found: Invite | null = meeting
    server.on('GET meeting', () => ({ invite: found, calendars: true }))
    server.on('POST rsvp', () => ({ answer: 'accepted', calendar: true }))
    const onFound = vi.fn()
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const message = { meeting: { subject: 'WG: Team Weekly', topic: 'Team Weekly', messageId: '<board@outlook.com>', organizer: 'jan@example.com' } } as Message
    const shown = (version: number) => <MessageInvite message={message} summary={summary} isOwn={isOwn} onFound={onFound} version={version} />
    const { rerender } = render(shown(1))
    await screen.findByText('Team Weekly')
    screen.getByText('Invitation')
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    await waitFor(() => expect(pressed()).toEqual(['Yes']))
    expect(server.requests('POST rsvp')[0].body).toMatchObject({ accountId: 'a1', folder: 'INBOX', uid: 7, answer: 'accepted' })
    // Asked again as the calendar changes, it is the same meeting.
    rerender(shown(2))
    await waitFor(() => expect(server.requests('GET meeting')).toHaveLength(2))
    expect(onFound).toHaveBeenCalledTimes(1)
    expect(onFound).toHaveBeenCalledWith(expect.objectContaining({ uid: 'board', start: meeting.start }))
    found = null
    rerender(shown(3))
    await waitFor(() => expect(screen.queryByText('Team Weekly')).toBeNull())
  })

  it('says nothing of the calendar for an account whose calendars are not shown', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    server.on('GET meeting', () => ({ invite: invite({ method: 'CANCEL', cancelled: true }), calendars: false }))
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    render(<MessageInvite message={{ meeting: { messageId: '<cancel@outlook.com>' } } as Message} summary={summary} isOwn={isOwn} />)
    await screen.findByText('Cancelled')
    expect(screen.queryByText('Not in your calendar')).toBeNull()
  })

  it('offers no removing for a called-off invitation whose event is not in the calendar', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    server.on('GET meeting', () => ({ invite: null }))
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const called = invite({ method: 'CANCEL', cancelled: true })
    render(<MessageInvite message={{ invite: called, meeting: { uid: called.uid, start: called.start } } as Message} summary={summary} isOwn={isOwn} onRemove={vi.fn()} />)
    await waitFor(() => expect(server.requests('GET meeting')).toHaveLength(1))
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
    screen.getByText('Declined')
    expect(document.querySelector('.note')).toHaveClass('danger')
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
  })

  it('counts the guests besides its organizer and the user', () => {
    show({ attendees: [...invite().attendees, { name: 'Jonas Weber', address: 'jonas@example.com', status: 'needs-action' }] })
    screen.getByText('From Anna Schmidt · 1 other guest')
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
