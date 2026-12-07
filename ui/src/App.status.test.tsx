import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FakeServer, mail, occurrence } from '../../test/fake-backend'
import { me, start } from '../../test/app'

const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString()
const bar = () => within(document.querySelector('.window-bar') as HTMLElement)

function withEvent() {
  const server = new FakeServer({ accounts: [me], mail: [mail({ subject: 'Lunch on Friday?' })] })
  server.calendars = [{ id: 'c1', source: 'caldav', name: 'Work', color: '#1badf8', writable: true, hidden: false, error: null, checked: null }]
  const review = occurrence('Design review', inMinutes(12), inMinutes(72))
  server.occurrences = [review]
  server.meetings = { [review.id]: 'https://meet.example/abc' }
  return server
}

describe('the window bar’s status', () => {
  it('shows the event about to start, opens it, and joins its meeting', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    await start(withEvent())
    const event = await bar().findByRole('button', { name: /Design review/ })
    expect(event).toHaveTextContent(/in 1[12] min/)
    fireEvent.click(await bar().findByRole('button', { name: 'Join' }))
    expect(opened).toHaveBeenCalledWith('https://meet.example/abc', '_blank', 'noopener,noreferrer')
    fireEvent.click(event)
    await waitFor(() => expect(document.querySelector('.calendar')).not.toBeNull())
  })

  it('says an account is offline before anything else', async () => {
    const server = withEvent()
    server.outbox = { offline: [me.id], cutOff: false, waiting: [] }
    await start(server)
    expect(await bar().findByRole('button', { name: 'Offline' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Design review/ })).toBeNull()
  })

  it('says what to do when the network lets no mail through', async () => {
    const server = withEvent()
    server.outbox = { offline: [me.id], cutOff: true, waiting: [] }
    await start(server)
    expect(await bar().findByRole('button', { name: 'Mail can’t get through' })).toHaveAccessibleDescription('Mail can’t get through on this network. Turn on a VPN or use another network.')
  })
})
