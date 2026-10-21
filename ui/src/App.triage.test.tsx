// Important and Other, mute, "get me to zero", reading keys and reminders, against the fake server.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, FakeServer, mail } from '../../test/fake-backend'
import { App } from './App'

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
const news = { name: 'Weekly', address: 'news@weekly.example' }

/** An inbox with mail from people, a newsletter and a conversation of three that has been read. */
function inbox() {
  return new FakeServer({
    accounts: [me],
    mail: [
      mail({ subject: 'Offsite', messageId: '<off-1@test>', from: anna, seen: true, date: day(5) }),
      mail({ subject: 'Re: Offsite', messageId: '<off-2@test>', parents: ['<off-1@test>'], from: ben, seen: true, date: day(6) }),
      mail({ subject: 'Re: Offsite', messageId: '<off-3@test>', parents: ['<off-1@test>', '<off-2@test>'], from: anna, seen: true, date: day(7) }),
      mail({ subject: 'This week', messageId: '<week@test>', from: news, bulk: true, date: day(8) }),
      mail({ subject: 'Lunch?', messageId: '<lunch@test>', from: ben, date: day(9) }),
    ],
  })
}

async function start(server = inbox()) {
  server.install()
  render(<App />)
  await waitFor(() => {
    expect(server.requests('GET messages')[0]?.result).toBeDefined()
    expect(document.querySelector('.row, .empty')).toBeTruthy()
  })
  return server
}

const subjects = () => [...document.querySelectorAll('.row .subject')].map((s) => s.textContent)
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const toast = () => screen.getByRole('status')
/** Searches for `text` as typed in the search field. */
function search(text: string) {
  press('/')
  const field = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(field, { target: { value: text } })
  fireEvent.submit(field)
}
async function command(text: string) {
  press('k', { metaKey: true })
  await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), text)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Important and Other', () => {
  it('shows the whole inbox, and with is:other or is:important only the one side', async () => {
    const server = await start()
    expect(subjects()).toEqual(['Lunch?', 'This week', 'Offsite'])
    search('is:other')
    await waitFor(() => expect(subjects()).toEqual(['This week']))
    // The term is Dispatch's own: the server lists the inbox as it would without it.
    expect(server.requests('GET messages').at(-1)!.params.get('q')).toBeNull()
    search('is:important')
    await waitFor(() => expect(subjects()).toEqual(['Lunch?', 'Offsite']))
    search('-is:important')
    await waitFor(() => expect(subjects()).toEqual(['This week']))
  })

  it('looks among what the rest of the search finds', async () => {
    const server = await start()
    search('week is:important')
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('week'))
    expect(await screen.findByText('Nothing matches.')).toBeInTheDocument()
    search('week is:other')
    await waitFor(() => expect(subjects()).toEqual(['This week']))
  })

  it('searches for either from the palette', async () => {
    await start()
    await command('other mail{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['This week']))
    expect(screen.getByRole('textbox', { name: 'Search' })).toHaveValue('is:other')
  })

  it('counts a sender as the other side for good, and Z takes it back', async () => {
    const server = await start()
    search('is:important')
    await waitFor(() => expect(subjects()).toEqual(['Lunch?', 'Offsite']))
    await command('count mail from{Enter}')
    expect(server.requests('POST settings')[0].body).toEqual({ senders: { 'ben@example.com': 'other' } })
    expect(subjects()).toEqual(['Offsite'])
    expect(toast()).toHaveTextContent('Mail from ben@example.com counts as Other')
    press('z')
    expect(server.requests('POST settings')[1].body).toEqual({ senders: {} })
    expect(subjects()).toEqual(['Lunch?', 'Offsite'])
  })
})

describe('mute', () => {
  it('mutes with ⇧M, which marks done, and Z unmutes and moves back', async () => {
    const server = await start()
    press('j')
    press('j')
    press('M', { shiftKey: true })
    await waitFor(() => expect(toast()).toHaveTextContent('Muted and marked done'))
    expect(subjects()).toEqual(['Lunch?', 'This week'])
    const [{ body }] = server.requests('POST mute')
    expect(body.threads).toEqual([
      expect.objectContaining({ subject: 'Offsite', threadId: null, ids: ['<off-1@test>', '<off-2@test>', '<off-3@test>'] }),
    ])
    expect(body.threads[0].items).toHaveLength(3)
    press('z')
    await waitFor(() => expect(server.requests('POST unmute')).toHaveLength(1))
    await waitFor(() => expect(subjects()).toEqual(['Lunch?', 'This week', 'Offsite']))
    expect(server.muted).toEqual([])
  })

  it('shows a muted conversation as muted, and ⇧M unmutes it', async () => {
    const server = inbox()
    server.muted = [{ accountId: 'a1', threadId: null, ids: ['<off-1@test>'] }]
    await start(server)
    press('j')
    press('j')
    press('Enter')
    await waitFor(() => screen.getByText('Muted'))
    screen.getByRole('button', { name: 'Unmute' })
    press('M', { shiftKey: true })
    await waitFor(() => expect(toast()).toHaveTextContent('Unmuted'))
    expect(server.requests('POST mute')).toHaveLength(0)
    await waitFor(() => expect(screen.queryByText('Muted')).toBeNull())
  })
})

describe('get me to zero', () => {
  it('says how much each cutoff takes, marks done the one picked, and Z brings it all back', async () => {
    const server = inbox()
    server.zeroCounts = [2, 2, 0, 3]
    await start(server)
    await command('zero{Enter}')
    expect(screen.getByPlaceholderText('Mark done in the inbox…')).toBeInTheDocument()
    await waitFor(() => screen.getByText('2 messages', { selector: '.palette-item:first-child *' }))
    const [ask] = server.requests('POST zero')
    expect(ask.body).toEqual({ cutoffs: [expect.any(String), expect.any(String), expect.any(String), null] })
    await userEvent.type(screen.getByPlaceholderText('Mark done in the inbox…'), 'week{Enter}')
    await waitFor(() => expect(toast()).toHaveTextContent('marked done. Zero!'))
    expect(server.requests('POST zero')[1].body).toEqual({ before: ask.body.cutoffs[1] })
    press('z')
    await waitFor(() => expect(server.requests('POST restore')).toHaveLength(1))
  })

  it('does nothing for a cutoff that takes nothing', async () => {
    const server = await start()
    await command('zero{Enter}')
    await waitFor(() => screen.getAllByText('0 messages'))
    await userEvent.type(screen.getByPlaceholderText('Mark done in the inbox…'), 'month{Enter}')
    expect(toast()).toHaveTextContent('Nothing to mark done')
    expect(server.requests('POST zero')).toHaveLength(1)
  })
})

describe('reading', () => {
  const focused = () => document.querySelector('[data-focused] strong')?.textContent
  const open = () => document.querySelectorAll('section.message').length

  it('goes between messages with N and P, and opens or folds them all with O', async () => {
    await start()
    press('j')
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.message')).toHaveLength(3))
    // Read, the newest one is open and the others fold.
    expect([focused(), open()]).toEqual(['Anna Schmidt', 1])
    press('p')
    expect([focused(), open()]).toEqual(['Ben Okafor', 2])
    press('n')
    expect(focused()).toBe('Anna Schmidt')
    press('o')
    expect(open()).toBe(3)
    press('o')
    expect(open()).toBe(1)
  })

  it('shows a message as it came', async () => {
    const server = await start()
    await command('original{Enter}')
    await waitFor(() => expect(document.querySelector('.source pre')).toHaveTextContent('Subject: Lunch?'))
    expect(server.requests('GET source')[0].params.get('uid')).toBe(String(server.mail.find((m) => m.subject === 'Lunch?')!.uid))
    press('Escape')
    expect(document.querySelector('.source')).toBeNull()
  })
})

describe('reminders', () => {
  it('lists what waits for a reply, to stop waiting', async () => {
    const server = inbox()
    server.reminders = [{ id: 'r1', at: day(30), accountId: 'a1', to: 'anna@example.com', subject: 'Contract' }]
    await start(server)
    await waitFor(() => expect(server.requests('GET reminders')).toHaveLength(1))
    await command('stop waiting{Enter}')
    await waitFor(() => expect(toast()).toHaveTextContent('No longer waiting for a reply'))
    expect(server.requests('POST unremind')[0].body).toEqual({ id: 'r1' })
    expect(server.reminders).toEqual([])
  })
})
