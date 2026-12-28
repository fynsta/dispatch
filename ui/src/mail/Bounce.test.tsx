import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer } from '../../../test/fake-backend'
import { BounceCard } from './Bounce'
import { setLanguage } from '../i18n'
import type { Bounce } from '../../../server/api/mail.ts'

const bounce = (fields: Partial<Bounce> = {}): Bounce => ({
  delayed: false,
  recipients: [{ address: 'test@test.com', action: 'failed', status: '5.4.3', reason: 'domain', said: "DNS type 'mx' lookup of test.com had no relevant answers." }],
  original: { subject: 'Invitation: Anna and Fynn', date: '2026-10-22T20:22:20.000Z', messageId: '<calendar-74cbde19@google.com>', to: [], uid: null },
  invitation: null,
  ...fields,
})

afterEach(() => (setLanguage('en'), vi.unstubAllGlobals()))

const EVENT = { id: 'cal1 lunch', calendar: 'cal1', uid: 'lunch', summary: 'Test and Fynn', start: '2026-10-23T08:00:00.000Z', end: '2026-10-23T09:00:00.000Z', allDay: false }

describe('mail that came back', () => {
  it('says to whom it couldn’t go and why', () => {
    render(<BounceCard bounce={bounce()} />)
    const card = screen.getByRole('note', { name: 'Not delivered to test@test.com' })
    expect(card).toHaveTextContent('test.com doesn’t accept mail, or doesn’t exist. Check the address for typos.')
    expect(card).toHaveTextContent(/Your message “Invitation: Anna and Fynn”, Thu, /)
    expect(screen.getByText('What their server said').closest('details')).not.toHaveAttribute('open')
    expect(card).toHaveTextContent("DNS type 'mx' lookup of test.com had no relevant answers. (5.4.3)")
    expect(screen.queryByRole('button', { name: 'Find message' })).toBeNull()
  })

  it('finds the message it was by its Message-ID', () => {
    const onFind = vi.fn()
    render(<BounceCard bounce={bounce()} onFind={onFind} />)
    fireEvent.click(screen.getByRole('button', { name: 'Find message' }))
    expect(onFind).toHaveBeenCalledWith('<calendar-74cbde19@google.com>')
  })

  it('names each address when there are several', () => {
    render(
      <BounceCard
        bounce={bounce({
          delayed: true,
          recipients: [
            { address: 'anne@example.com', action: 'delayed', status: '4.2.2', reason: 'full', said: '' },
            { address: 'bo@example.com', action: 'delayed', status: '4.0.0', reason: null, said: '' },
          ],
          original: null,
        })}
      />,
    )
    const card = screen.getByRole('note', { name: 'Not delivered yet to 2 addresses' })
    expect(card).toHaveTextContent('anne@example.com: The mailbox is full. It is still being tried.')
    expect(card).toHaveTextContent('bo@example.com: It is still being tried.')
    expect(screen.queryByText('What their server said')).toBeNull()
  })

  it('says a booking through the link sent it, not the user', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('POST booking/cancel', () => ({ gone: true }))
    server.on('POST bounce/invitation', () => ({ ...EVENT, booking: 'abcdefghjk' }))
    const onShowEvent = vi.fn()
    render(<BounceCard bounce={bounce({ invitation: { ...EVENT, booking: 'abcdefghjk' } })} onFind={() => {}} onShowEvent={onShowEvent} />)
    const card = screen.getByRole('note')
    expect(card).toHaveTextContent('test.com doesn’t accept mail, or doesn’t exist.')
    expect(card).not.toHaveTextContent('typos')
    expect(card).toHaveTextContent(/Someone booked “Test and Fynn”, Fri, .*, with this address\. Your calendar sent the invitation, not you\./)
    expect(card).not.toHaveTextContent('Your message')
    expect(screen.queryByRole('button', { name: 'Find message' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show in calendar' }))
    expect(onShowEvent).toHaveBeenCalledWith(expect.objectContaining({ start: EVENT.start, id: EVENT.id }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }))
    await waitFor(() => expect(card).toHaveTextContent('The booking is canceled, and the meeting gone from your calendar.'))
    expect(server.requests('POST booking/cancel')[0].body).toEqual({ token: 'abcdefghjk', untold: ['test@test.com'] })
    expect(screen.queryByRole('button', { name: 'Show in calendar' })).toBeNull()
  })

  it('says why a booking couldn’t be canceled', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('POST booking/cancel', () => {
      throw new Error('The calendar can’t be reached.')
    })
    server.on('POST bounce/invitation', () => ({ ...EVENT, booking: 'abcdefghjk' }))
    render(<BounceCard bounce={bounce({ invitation: { ...EVENT, booking: 'abcdefghjk' } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }))
    expect(await screen.findByText('The calendar can’t be reached.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel booking' })).toBeEnabled()
  })

  it('asks again for the event', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('POST bounce/invitation', () => ({ ...EVENT, booking: 'abcdefghjk' }))
    render(<BounceCard bounce={bounce()} at="2026-10-22T20:22:31.000Z" />)
    await waitFor(() => expect(screen.getByRole('note')).toHaveTextContent('Someone booked “Test and Fynn”'))
    expect(server.requests('POST bounce/invitation')[0].body).toEqual({ recipients: [{ address: 'test@test.com' }], original: { uid: null }, at: '2026-10-22T20:22:31.000Z' })
  })

  it('names the event of another invitation', () => {
    render(<BounceCard bounce={bounce({ invitation: { ...EVENT, booking: null } })} onShowEvent={() => {}} />)
    expect(screen.getByRole('note')).toHaveTextContent(/The invitation to “Test and Fynn”, Fri, /)
    expect(screen.getByRole('note')).toHaveTextContent('Check the address for typos.')
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).toBeNull()
    screen.getByRole('button', { name: 'Show in calendar' })
  })

  it('in German', () => {
    setLanguage('de')
    render(<BounceCard bounce={bounce()} onFind={() => {}} />)
    expect(screen.getByRole('note', { name: 'Nicht an test@test.com zugestellt' })).toHaveTextContent('test.com nimmt keine Nachrichten an oder existiert nicht. Prüfe die Adresse auf Tippfehler.')
    expect(screen.getByRole('button', { name: 'Nachricht finden' })).toBeInTheDocument()
  })
})
