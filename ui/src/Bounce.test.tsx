import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bounce } from './api'
import { BounceCard } from './Bounce'
import { setLanguage } from './i18n'

const bounce = (fields: Partial<Bounce> = {}): Bounce => ({
  delayed: false,
  recipients: [{ address: 'test@test.com', action: 'failed', status: '5.4.3', reason: 'domain', said: "DNS type 'mx' lookup of test.com had no relevant answers." }],
  original: { subject: 'Invitation: Anna and Fynn', date: '2026-10-22T20:22:20.000Z', messageId: '<calendar-74cbde19@google.com>', to: [] },
  ...fields,
})

afterEach(() => setLanguage('en'))

describe('mail that came back', () => {
  it('says to whom it couldn’t go and why, the message it was, and what their server said behind a click', () => {
    render(<BounceCard bounce={bounce()} />)
    const card = screen.getByRole('note', { name: 'Not delivered to test@test.com' })
    expect(card).toHaveTextContent('test.com takes no mail, or doesn’t exist. Check the address for typos.')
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

  it('names each address when there are several, and says when it is still being tried', () => {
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

  it('in German', () => {
    setLanguage('de')
    render(<BounceCard bounce={bounce()} onFind={() => {}} />)
    expect(screen.getByRole('note', { name: 'Nicht an test@test.com zugestellt' })).toHaveTextContent('test.com nimmt keine E-Mails an oder existiert nicht.')
    expect(screen.getByRole('button', { name: 'Nachricht finden' })).toBeInTheDocument()
  })
})
