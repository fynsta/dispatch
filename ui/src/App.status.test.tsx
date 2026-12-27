import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { emit, FakeServer, mail, occurrence } from '../../test/fake-backend'
import { body, field, inbox, me, paletteItems, paletteLabel, press, railItem, runCommand, sidebar, start, toasted } from '../../test/app'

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

describe('an account’s first download', () => {
  it('shows by the account until it is done', async () => {
    const server = inbox()
    server.downloading = ['a1']
    await start(server)
    const sign = () => within(sidebar()!).queryByRole('img', { name: 'Downloading mail. Search may miss some until it’s done.' })
    await waitFor(() => expect(sign()).toBeInTheDocument())
    server.downloading = []
    emit({ type: 'downloading' })
    await waitFor(() => expect(sign()).toBeNull())
  })
})

describe('offline', () => {
  function offline() {
    const server = inbox()
    server.outbox = { offline: ['a1'], cutOff: false, waiting: [{ id: 'w1', accountId: 'a1', place: 'me@example.com', what: 'Archive “Autumn sale”' }] }
    return server
  }
  const sign = () => within(sidebar()!).getByRole('button', { name: /^Offline/ })

  it('shows by the account that it can’t be reached', async () => {
    await start(offline())
    await waitFor(() => expect(sign()).toHaveAccessibleName('Offline. Your changes wait until it’s back.'))
  })

  it('shows by the account that it is catching up', async () => {
    const server = offline()
    server.outbox.offline = []
    await start(server)
    await waitFor(() => expect(within(sidebar()!).getByRole('button', { name: 'Catching up on what you did offline.' })).toBeInTheDocument())
  })

  it('lists what waits from the sign, to call it off, or to try again', async () => {
    const server = await start(offline())
    fireEvent.click(await waitFor(sign))
    expect(paletteItems()).toEqual(['Call off: Archive “Autumn sale”', 'Try again now'])
    fireEvent.click(screen.getByText('Call off: Archive “Autumn sale”'))
    await toasted('Called off')
    expect(server.requests('POST outbox/cancel')[0].body).toEqual({ id: 'w1' })
    await waitFor(() => expect(server.requests('GET outbox')).toHaveLength(2))
  })

  it('offers no calling off a snoozed conversation waking', async () => {
    const server = offline()
    server.outbox.waiting.push({ id: 'w2', accountId: 'a1', place: 'me@example.com', what: 'Move “Later” back', wakes: true })
    await start(server)
    fireEvent.click(await waitFor(sign))
    expect(paletteItems()).toEqual(['Call off: Archive “Autumn sale”', 'Try again now'])
  })

  it('tries again, and says which accounts still can’t be reached', async () => {
    const server = await start(offline())
    await waitFor(sign)
    runCommand('Try again now')
    await toasted('me@example.com still can’t be reached.')
    expect(server.requests('POST outbox/retry')).toHaveLength(1)
  })

  it('tries again from the Mail section’s menu', async () => {
    const server = await start(offline())
    await waitFor(sign)
    fireEvent.contextMenu(railItem(/^Mail/), { clientX: 10, clientY: 40 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Try again now' }))
    await toasted('me@example.com still can’t be reached.')
  })

  it('looks again at what waits when it changes', async () => {
    const server = await start()
    await waitFor(() => expect(server.requests('GET outbox')).toHaveLength(1))
    expect(within(sidebar()!).queryByRole('button', { name: /^Offline/ })).toBeNull()
    server.outbox = { offline: ['a1'], cutOff: false, waiting: [] }
    emit({ type: 'outbox' })
    await waitFor(() => expect(sign()).toHaveAccessibleName('Offline. Your changes wait until it’s back.'))
  })

  it('keeps a message sent offline to send once the server answers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start(offline())
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Not sent yet: me@example.com can’t be reached. It goes once it can.')
    await waitFor(() => expect(server.requests('GET scheduled')).toHaveLength(2))
    press('k', { metaKey: true })
    expect(screen.getByText(paletteLabel('Edit Re: Quarterly numbers to Ben Okafor <ben@example.com>')).closest('.palette-item')).toHaveTextContent('Waiting for me@example.com to send')
  })
})
