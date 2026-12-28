import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, mail } from '../../../test/fake-backend'
import { InviteCard, MessageInvite } from './Invite'
import { clock, dayText, dayWithin, describe as dayAndTime, spanText, spanWithinDay } from '../times'
import type { Invite } from '../../../server/api/calendar.ts'
import type { Message, Summary } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'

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
  repeat: null,
  lastEnds: '2026-10-22T09:00:00.000Z',
  cancelled: false,
  organizer: { name: 'Anna Schmidt', address: 'anna@example.com' },
  attendees: [
    { name: '', address: 'me@example.com', status: 'needs-action' },
    { name: 'Anna Schmidt', address: 'anna@example.com', status: 'accepted' },
  ],
  answer: null,
  files: [],
  ...fields,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T09:00:00.000Z') })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function show(fields: Partial<Invite> = {}, onShow?: (invite: Invite) => void) {
  const server = new FakeServer({ accounts: [me] }).install()
  const message = mail({ accountId: 'a1', folder: 'INBOX', uid: 7, messageId: '<invitation@example.com>' })
  render(<InviteCard invite={invite(fields)} summary={message} isOwn={isOwn} onShow={onShow} />)
  return server
}
const pressed = () => screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)
const answered = () => document.querySelector('.invite-answered')?.textContent
const told = () => document.querySelector('.told-by')?.textContent

describe('InviteCard', () => {
  it('shows what, when, where and who, and answers the organizer', async () => {
    const server = show()
    server.on('POST rsvp', () => ({ answer: 'accepted' }))
    screen.getByText('Q3 budget review')
    screen.getByText(/· Room 4\.12$/)
    screen.getByText('Invitation')
    screen.getByText('From Anna Schmidt')
    expect(pressed()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    await waitFor(() => expect(answered()).toBe('You said yes · Change'))
    expect(server.requests('POST rsvp')[0].body).toEqual({ accountId: 'a1', folder: 'INBOX', uid: 7, messageId: '<invitation@example.com>', answer: 'accepted', tell: true })
  })

  it('shows the answer at once rather than a spinner in its button', async () => {
    const server = show()
    let refuse: (e: Error) => void = () => {}
    server.on('POST rsvp', () => new Promise((_, reject) => (refuse = reject)))
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    expect(answered()).toBe('You said yes · Change')
    refuse(new Error('Not sent.'))
    await screen.findByText('Not sent.')
    expect(pressed()).toEqual([])
  })

  it('answers without telling the organizer when ⌥ is held', async () => {
    const server = show()
    server.on('POST rsvp', () => ({ answer: 'declined' }))
    const no = screen.getByRole('button', { name: 'No' })
    expect(no.title).toBe('⌥-click to answer without telling Anna Schmidt')
    fireEvent.click(no, { altKey: true })
    await waitFor(() => expect(answered()).toBe('You said no · Change'))
    expect(server.requests('POST rsvp')[0].body).toMatchObject({ answer: 'declined', tell: false })
  })

  it('adds a published event to the calendar until it is there', () => {
    new FakeServer({ accounts: [me] }).install()
    const onAdd = vi.fn()
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const published = (fields: Partial<Invite> = {}) => ({ invite: invite({ method: 'PUBLISH', summary: 'Concert', organizer: null, attendees: [], ...fields }) }) as Message
    const { rerender } = render(<MessageInvite message={published()} summary={summary} isOwn={isOwn} onAddEvents={onAdd} />)
    screen.getByText('Event')
    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }))
    expect(onAdd).toHaveBeenCalledWith([{ summary: 'Concert', location: 'Room 4.12', description: '', start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z', allDay: false, repeat: null }])

    rerender(<MessageInvite message={published({ event: 'cal-1 /concert' })} summary={summary} isOwn={isOwn} onAddEvents={onAdd} />)
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBeNull()
  })

  it('adds every event of a mail that brings several', () => {
    new FakeServer({ accounts: [me] }).install()
    const onImport = vi.fn()
    const message = { invite: invite({ method: 'PUBLISH', summary: 'Concert', organizer: null, attendees: [], event: 'cal-1 /concert', several: { events: 3, files: ['BEGIN:VCALENDAR'] } }) } as Message
    render(<MessageInvite message={message} summary={mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })} isOwn={isOwn} onAddEvents={vi.fn()} onImportEvents={onImport} />)
    screen.getByText('and 2 more events')
    fireEvent.click(screen.getByRole('button', { name: 'Add 3 events to calendar…' }))
    expect(onImport).toHaveBeenCalledWith(['BEGIN:VCALENDAR'])
  })

  it('finds the meeting an Outlook mail says was called off, and removes it', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    let held: Invite | null = null
    server.on('GET meeting', () => ({ invite: held, calendars: true }))
    const onRemove = vi.fn()
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const message = { meeting: { subject: 'Abgesagt: Mentoring', topic: 'Mentoring', organizer: 'anna@example.com' } } as Message
    const shown = (version: number) => <MessageInvite message={message} summary={summary} isOwn={isOwn} onRemove={onRemove} version={version} />
    const { rerender } = render(shown(1))
    await waitFor(() => expect(server.requests('GET meeting')).toHaveLength(1))
    expect(Object.fromEntries(server.requests('GET meeting')[0].params)).toMatchObject({ account: 'a1', subject: 'Abgesagt: Mentoring', topic: 'Mentoring', organizer: 'anna@example.com' })
    expect(screen.queryByText('Canceled')).toBeNull()

    held = invite({ method: 'CANCEL', summary: 'Mentoring', cancelled: true, event: 'cal-1 /mentoring' })
    rerender(shown(2))
    await screen.findByText('Canceled')
    screen.getByText('Mentoring')
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove from calendar' }))
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ event: 'cal-1 /mentoring' }))

    held = null
    rerender(shown(3))
    await screen.findByText('Removed from your calendar')
    expect(screen.queryByRole('button', { name: 'Remove from calendar' })).toBeNull()
  })

  it('shows a cancelling Exchange tells of though the meeting is not in the calendar', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    const called = invite({ method: 'CANCEL', uid: '', summary: 'Mentoring', cancelled: true, attendees: [] })
    let answer: { invite: Invite | null; calendars: boolean } = { invite: called, calendars: true }
    server.on('GET meeting', () => answer)
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const message = { meeting: { subject: 'Abgesagt: Mentoring', messageId: '<cancel@outlook.com>', organizer: 'anna@example.com' } } as Message
    const shown = (version: number) => <MessageInvite message={message} summary={summary} isOwn={isOwn} onRemove={vi.fn()} version={version} />
    const { rerender } = render(shown(1))
    await screen.findByText('Not in your calendar')
    screen.getByText('Canceled')
    expect(Object.fromEntries(server.requests('GET meeting')[0].params)).toMatchObject({ messageId: '<cancel@outlook.com>' })

    answer = { invite: { ...called, event: 'cal-1 /mentoring' }, calendars: true }
    rerender(shown(2))
    await screen.findByRole('button', { name: 'Remove from calendar' })
    answer = { invite: called, calendars: true }
    rerender(shown(3))
    await screen.findByText('Removed from your calendar')
  })

  it('shows the meeting an Outlook mail invites to, and tells of it once', async () => {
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
    await waitFor(() => expect(answered()).toBe('You said yes · Change'))
    expect(server.requests('POST rsvp')[0].body).toMatchObject({ accountId: 'a1', folder: 'INBOX', uid: 7, answer: 'accepted' })
    rerender(shown(2))
    await waitFor(() => expect(server.requests('GET meeting')).toHaveLength(2))
    expect(onFound).toHaveBeenCalledTimes(1)
    expect(onFound).toHaveBeenCalledWith(expect.objectContaining({ uid: 'board', start: meeting.start }))
    found = null
    rerender(shown(3))
    await waitFor(() => expect(screen.queryByText('Team Weekly')).toBeNull())
  })

  it('follows an answer given elsewhere', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    let found = invite({ uid: 'board', summary: 'Team Weekly', event: 'cal-1 /board' })
    server.on('GET meeting', () => ({ invite: found, calendars: true }))
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const message = { meeting: { subject: 'WG: Team Weekly', topic: 'Team Weekly', messageId: '<board@outlook.com>', organizer: 'jan@example.com' } } as Message
    const shown = (version: number) => <MessageInvite message={message} summary={summary} isOwn={isOwn} version={version} />
    const { rerender } = render(shown(1))
    await screen.findByText('Team Weekly')
    expect(pressed()).toEqual([])

    found = { ...found, answer: 'declined' }
    rerender(shown(2))
    await waitFor(() => expect(answered()).toBe('You said no · Change'))

    found = { ...found, answer: 'accepted' }
    rerender(shown(3))
    await waitFor(() => expect(answered()).toBe('You said yes · Change'))
  })

  it('says nothing of the calendar for an account whose calendars are not shown', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    server.on('GET meeting', () => ({ invite: invite({ method: 'CANCEL', cancelled: true }), calendars: false }))
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    render(<MessageInvite message={{ meeting: { messageId: '<cancel@outlook.com>' } } as Message} summary={summary} isOwn={isOwn} />)
    await screen.findByText('Canceled')
    expect(screen.queryByText('Not in your calendar')).toBeNull()
  })

  it('offers no removing for a called-off invitation whose event is not in the calendar', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    server.on('GET meeting', () => ({ invite: null, calendars: false }))
    const summary = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    const called = invite({ method: 'CANCEL', cancelled: true })
    render(<MessageInvite message={{ invite: called, meeting: { uid: called.uid, start: called.start } } as Message} summary={summary} isOwn={isOwn} onRemove={vi.fn()} />)
    await waitFor(() => expect(server.requests('GET meeting')).toHaveLength(1))
    screen.getByText('Canceled')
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

  it('shows the answer given before, and offers the answers again to change it', () => {
    show({ answer: 'tentative' })
    expect(answered()).toBe('You said maybe · Change')
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    expect(pressed()).toEqual(['Maybe'])
    screen.getByRole('button', { name: 'Propose a new time…' })
  })

  it('offers to join an online meeting once going, named by its service', () => {
    const meeting = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x'
    show({ answer: 'accepted', meeting, location: 'Microsoft Teams Meeting' })
    expect(screen.getByRole('link', { name: 'Join Teams' })).toHaveAttribute('href', meeting)
    expect(document.querySelector('.invite-when')?.textContent).toMatch(/ · Teams$/)
    cleanup()
    show({ answer: null, meeting })
    expect(screen.queryByRole('link', { name: 'Join Teams' })).toBeNull()
    cleanup()
    show({ answer: 'declined', meeting })
    expect(screen.queryByRole('link', { name: 'Join Teams' })).toBeNull()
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
    screen.getByText('Canceled')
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

  it('shows a guest’s answer among everyone’s, on the event’s day', () => {
    const ben = { name: 'Ben Okafor', address: 'ben@example.com', status: 'accepted' }
    show({
      method: 'REPLY',
      start: '2026-10-27T12:00:00.000Z',
      attendees: [ben],
      color: '#00aa55',
      guests: [ben, { name: 'Jonas Weber', address: 'jonas@example.com', status: 'declined' }, { name: 'Lea Roth', address: 'lea@example.com', status: 'needs-action' }],
    })
    expect(document.querySelector('.invite-day')).toHaveTextContent('27')
    expect(document.querySelector('.invite-day')).toHaveStyle({ '--calendar': '#00aa55' })
    screen.getByText('1 going · 1 not going · 1 not answered')
    expect(document.querySelector('.invite-face.answered')).toHaveAttribute('title', 'Ben Okafor: Accepted')
  })

  it('counts the guests besides its organizer and the user', () => {
    show({ attendees: [...invite().attendees, { name: 'Jonas Weber', address: 'jonas@example.com', status: 'needs-action' }] })
    screen.getByText('From Anna Schmidt · 1 other guest')
  })
})

describe('an invitation other mail moved', () => {
  const earlier = { messageId: '<invitation@example.com>', accountId: 'a1', subject: 'Invitation: Q3 budget review', from: 'Anna Schmidt', date: '2026-10-01T09:00:00.000Z' }
  const later = { ...earlier, messageId: '<updated@example.com>', subject: 'Updated invitation: Q3 budget review', date: '2026-10-02T09:00:00.000Z' }
  const nine = { start: '2026-10-22T09:00:00.000Z', end: '2026-10-22T10:00:00.000Z' }
  function shown(fields: Partial<Invite>, onOpenMail = vi.fn(), held: Summary[] = []) {
    new FakeServer({ accounts: [me], mail: held }).install()
    render(<InviteCard invite={invite(fields)} summary={mail({ uid: 7 })} isOwn={isOwn} onOpenMail={onOpenMail} />)
    return onOpenMail
  }
  const struck = () => [...document.querySelectorAll('.invite s')].map((s) => s.textContent)

  it('shows the time since struck through before the later one', () => {
    const open = shown({ change: { mail: later, ...nine, location: 'Room 4.12' } })
    expect(struck()).toEqual([spanWithinDay(invite())])
    expect(document.querySelector('.invite .booked-now')).toHaveTextContent(spanWithinDay(nine))
    expect(document.querySelector('.invite .note-line')).toHaveTextContent(dayText(dayWithin(nine)!))
    cleanup()
    shown({ change: { mail: later, start: '2026-10-23T09:00:00.000Z', end: '2026-10-23T10:00:00.000Z', location: 'Room 4.12' } })
    expect(struck()).toEqual([spanText(invite())])
  })

  it('opens the mail that moved it', () => {
    const open = shown({ change: { mail: later, ...nine, location: 'Room 4.12' } })
    fireEvent.click(screen.getByRole('button', { name: 'later mail ›' }))
    expect(open).toHaveBeenCalledWith('<updated@example.com>')
    expect(told()).toBe(`Was ${spanWithinDay(invite())} · later mail ›`)
    expect(screen.getByRole('button', { name: 'Yes' })).toBeInTheDocument()
  })

  it('shows the place it was before this mail moved it, and the mail that set it', () => {
    shown({ was: { mail: earlier, start: invite().start, end: invite().end, location: 'Room 2.01' } })
    expect(struck()).toEqual(['Room 2.01'])
    expect(document.querySelector('.invite .booked-now')).toHaveTextContent('Room 4.12')
    expect(told()).toBe('Was Room 2.01 · earlier mail ›')
  })

  it('shows how it repeated before this mail changed that', () => {
    shown({ repeat: 'FREQ=WEEKLY;COUNT=3', was: { mail: earlier, start: invite().start, end: invite().end, location: 'Room 4.12', repeat: 'FREQ=WEEKLY' } })
    expect(struck()).toEqual(['Every week on Thursday'])
    expect(document.querySelector('.invite .booked-now')).toHaveTextContent('Every week on Thursday, 3 times')
    expect(told()).toBe('Was Every week on Thursday · earlier mail ›')
  })

  it('asks nothing once a later mail ended the series', () => {
    shown({ repeat: 'FREQ=WEEKLY', lastEnds: null, change: { mail: later, start: invite().start, end: invite().end, location: 'Room 4.12', repeat: 'FREQ=WEEKLY;COUNT=1', lastEnds: '2026-09-30T09:00:00.000Z' } })
    screen.getByText('Series ended')
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
  })

  it('says which folder the mail it changed from is in now', async () => {
    shown({ was: { mail: earlier, start: invite().start, end: invite().end, location: 'Room 2.01' } }, vi.fn(), [mail({ messageId: earlier.messageId, folder: 'Trash' })])
    await waitFor(() => expect(told()).toBe('Was Room 2.01 · earlier mail, in Trash ›'))
  })

  it('offers no answers once a later mail called it off', () => {
    shown({ change: { mail: later, ...nine, location: '', cancelled: true } })
    expect(told()).toBe('Canceled since · later mail ›')
    expect(struck()).toEqual([])
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
  })
})

describe('a new time', () => {
  const proposal = (fields: Partial<Invite> = {}) =>
    invite({
      method: 'COUNTER',
      start: '2026-10-23T12:00:00.000Z',
      end: '2026-10-23T13:00:00.000Z',
      organizer: { name: 'Me', address: 'me@example.com' },
      attendees: [{ name: 'Anna Schmidt', address: 'anna@example.com', status: 'tentative' }],
      proposer: { name: 'Anna Schmidt', address: 'anna@example.com' },
      comment: 'Dentist on Thursday. Friday?',
      was: { start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z' },
      event: 'cal-1 /review',
      outcome: null,
      ...fields,
    })

  it('shows the proposed time and who proposed it; Move moves it there', async () => {
    const server = show(proposal())
    server.on('POST proposal', () => ({ outcome: 'moved' }))
    screen.getByText('New time proposed')
    expect(screen.getByText(spanText({ start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z' })).tagName).toBe('S')
    screen.getByText(spanText({ start: '2026-10-23T12:00:00.000Z', end: '2026-10-23T13:00:00.000Z' }))
    screen.getByText('Anna Schmidt: “Dentist on Thursday. Friday?”')
    const move = screen.getByRole('button', { name: /^Move to / })
    expect(move.textContent).toContain(clock(new Date('2026-10-23T12:00:00.000Z')))
    fireEvent.click(move)
    await screen.findByText('Moved')
    expect(server.requests('POST proposal')[0].body).toMatchObject({ accountId: 'a1', folder: 'INBOX', uid: 7, move: true })
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()
  })

  it('follows the outcome when the proposal is answered in the calendar', () => {
    const message = mail({ accountId: 'a1', folder: 'INBOX', uid: 7 })
    new FakeServer({ accounts: [me] }).install()
    const card = (fields: Partial<Invite>) => <InviteCard invite={proposal(fields)} summary={message} isOwn={isOwn} />
    const { rerender } = render(card({}))
    screen.getByText('New time proposed')
    rerender(card({ outcome: 'kept' }))
    screen.getByText('Kept')
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()
  })

  it('shows the answer at once and keeps the note', async () => {
    const server = show(proposal())
    let refuse: (e: Error) => void = () => {}
    server.on('POST proposal', () => new Promise((_, reject) => (refuse = reject)))
    fireEvent.click(screen.getByRole('button', { name: /^Move to / }))
    screen.getByText('Moved')
    screen.getByText('Anna Schmidt: “Dentist on Thursday. Friday?”')
    expect(screen.queryByRole('button', { name: /^Move to / })).toBeNull()
    refuse(new Error('The meeting could not be moved.'))
    await screen.findByText('The meeting could not be moved.')
    screen.getByText('New time proposed')
    screen.getByRole('button', { name: /^Move to / })
  })

  it('keeps the time, with no Move, for a meeting not in the calendar', async () => {
    const server = show(proposal({ event: undefined, was: undefined, comment: undefined }))
    server.on('POST proposal', () => ({ outcome: 'kept' }))
    screen.getByText('From Anna Schmidt')
    expect(screen.queryByRole('button', { name: /^Move to / })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    await screen.findByText('Kept')
    expect(server.requests('POST proposal')[0].body).toMatchObject({ move: false })
  })

  it('picks the day and times as the event editor does, and proposes them', async () => {
    const server = show()
    const friday = { start: '2026-10-23T12:00:00.000Z', end: '2026-10-23T13:00:00.000Z' }
    const monday = { start: '2026-10-26T08:00:00.000Z', end: '2026-10-26T09:00:00.000Z' }
    server.on('GET free-times', () => [friday, monday])
    server.on('POST rsvp/propose', () => ({ answer: 'tentative' }))
    fireEvent.click(screen.getByRole('button', { name: 'Propose a new time…' }))
    expect(Object.fromEntries(server.requests('GET free-times')[0].params)).toEqual({ start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z', uid: 'review@example.com' })
    const startTime = () => screen.getByRole('combobox', { name: 'Start time' }).getAttribute('data-value')
    const day = () => screen.getByRole('button', { name: 'Start date' }).getAttribute('data-value')
    const wall = (at: string) => [new Date(at).toLocaleDateString('sv'), new Date(at).toTimeString().slice(0, 5)]
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start date' }))
    await waitFor(() => expect([day(), startTime()]).toEqual(wall(friday.start)))
    fireEvent.click(screen.getByRole('button', { name: dayAndTime(new Date(monday.start)) }))
    expect([day(), startTime()]).toEqual(wall(monday.start))
    expect(screen.getByRole('combobox', { name: 'End time' }).getAttribute('data-value')).toBe(wall(monday.end)[1])
    const note = screen.getByRole('textbox', { name: 'Note' })
    fireEvent.change(note, { target: { value: 'Dentist first.' } })
    fireEvent.keyDown(note, { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST rsvp/propose')).toHaveLength(1))
    expect(server.requests('POST rsvp/propose')[0].body).toMatchObject({ accountId: 'a1', uid: 7, ...monday, comment: 'Dentist first.' })
    await screen.findByText((text) => text.includes(`You proposed ${spanText(monday, { inSentence: true })}`))
    expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull()
    expect(answered()).toBe('You said maybe · Change')
  })

  it('stays open when it couldn’t be proposed', async () => {
    const server = show()
    server.on('GET free-times', () => [])
    server.on('POST rsvp/propose', () => {
      throw new Error('Mailbox full')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Propose a new time…' }))
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note' }), { key: 'Enter' })
    await screen.findByText('Mailbox full')
    expect(screen.getByRole('button', { name: /^Propose ↵/ })).toBeEnabled()
  })

  it('moves the end with the start, as the editor does', async () => {
    const server = show()
    server.on('GET free-times', () => [])
    fireEvent.click(screen.getByRole('button', { name: 'Propose a new time…' }))
    const start = screen.getByRole('combobox', { name: 'Start time' })
    fireEvent.focus(start)
    fireEvent.change(start, { target: { value: '3pm' } })
    fireEvent.keyDown(start, { key: 'Enter' })
    expect(start.getAttribute('data-value')).toBe('15:00')
    expect(screen.getByRole('combobox', { name: 'End time' }).getAttribute('data-value')).toBe('16:00')
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }))
    expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Propose a new time…' }))
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note' }), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull()
    expect(server.requests('POST rsvp/propose')).toHaveLength(0)
  })

  it('ends a new time after midnight when its end is before its start', async () => {
    const local = (day: number, hour: number) => new Date(2026, 10, day, hour).toISOString()
    const server = show({ start: local(20, 22), end: local(21, 1) })
    server.on('GET free-times', () => [])
    server.on('POST rsvp/propose', () => ({ answer: 'tentative' }))
    fireEvent.click(screen.getByRole('button', { name: 'Propose a new time…' }))
    const pick = (name: string, typed: string) => {
      const field = screen.getByRole('combobox', { name })
      fireEvent.focus(field)
      fireEvent.change(field, { target: { value: typed } })
      fireEvent.keyDown(field, { key: 'Enter' })
    }
    expect(screen.getByRole('button', { name: 'End date' })).toHaveAttribute('data-value', '2026-11-21')
    pick('End time', '2am')
    expect(screen.getByRole('combobox', { name: 'End time' })).toHaveAttribute('data-value', '02:00')
    pick('Start time', '9am')
    pick('End time', '11am')
    expect(screen.getByRole('combobox', { name: 'End time' })).toHaveAttribute('data-value', '11:00')
    expect(screen.queryByRole('button', { name: 'End date' })).toBeNull()
    pick('End time', '8am')
    expect(screen.getByRole('button', { name: 'End date' })).toHaveAttribute('data-value', '2026-11-21')
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note' }), { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST rsvp/propose')).toHaveLength(1))
    expect(server.requests('POST rsvp/propose')[0].body).toMatchObject({ start: local(20, 9), end: local(21, 8) })
  })

  it('offers no new time for a repeating meeting', () => {
    show({ repeat: 'FREQ=WEEKLY' })
    expect(screen.queryByRole('button', { name: 'Propose a new time…' })).toBeNull()
  })

  it('asks nothing of a meeting that is over', () => {
    const server = show({ start: '2026-09-30T08:00:00.000Z', end: '2026-09-30T09:00:00.000Z', lastEnds: '2026-09-30T09:00:00.000Z' })
    screen.getByText('Invitation')
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
    expect(server.requests('GET clashes')).toEqual([])
  })

  it('asks nothing of a series that has ended', () => {
    show({ start: '2026-10-10T11:00:00.000Z', end: '2026-10-10T12:00:00.000Z', repeat: 'FREQ=WEEKLY;UNTIL=20261010T110000Z', lastEnds: new Date(Date.now() - 60_000).toISOString() })
    screen.getByText('Series ended')
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
  })

  it('says how often it repeats and until when', () => {
    show({ start: '2026-10-10T11:00:00.000Z', end: '2026-10-10T12:00:00.000Z', repeat: 'FREQ=WEEKLY;UNTIL=20261010T110000Z;INTERVAL=4;BYDAY=SA;WKST=MO' })
    screen.getByText('· Every 4 weeks on Saturday, until Sat, Oct 10')
  })

  it('says the organizer kept the time', () => {
    show({ method: 'DECLINECOUNTER' })
    screen.getByText('Time kept')
    expect(screen.queryByRole('button')).toBeNull()
  })
})
