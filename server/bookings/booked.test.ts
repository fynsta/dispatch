import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as accounts from '../accounts/accounts.ts'
import * as identities from '../mail/identities.ts'
import * as calendars from '../calendar/calendars.ts'
import * as links from '../calendar/links.ts'
import * as reading from '../calendar/reading.ts'
import * as cached from '../mail/cacheReading.ts'
import * as finding from '../mail/finding.ts'
import * as sources from '../mail/sources.ts'
import { bookingOf, linkBookedEvents, readBookings } from './booked.ts'
import * as flightChanges from './flightChanges.ts'
import * as folders from '../mail/folders.ts'

vi.mock('../accounts/accounts.ts', { spy: true })
vi.mock('../mail/identities.ts', { spy: true })
vi.mock('../calendar/calendars.ts', { spy: true })
vi.mock('../calendar/links.ts', { spy: true })
vi.mock('../calendar/reading.ts', { spy: true })
vi.mock('../mail/cacheReading.ts', { spy: true })
vi.mock('../mail/finding.ts', { spy: true })
vi.mock('../mail/sources.ts', { spy: true })
vi.mock('./flightChanges.ts', { spy: true })
vi.mock('../mail/folders.ts', { spy: true })

const flight = { id: 'qr124', calendar: 'mine', summary: 'Flight to Doha (QR 124)', start: '2026-12-09T13:45:00.000Z', allDay: false }
const message = (uid, subject) => ({ uid, folder: '[Gmail]/All Mail', messageId: `<${uid}@qatar>`, subject, from: { name: 'Qatar Airways', address: 'booking@qatarairways.com' }, date: '2026-10-02T08:00:00.000Z' })

// The event asked about, the accounts, what each search finds, what each message books and the copy of mail, as the tests set them.
let state
beforeEach(() => {
  state = { event: flight, accounts: [{ id: 'home', email: 'me@gmail.com' }, { id: 'work', email: 'me@work.com' }], found: {}, booked: {}, searched: [], read: [], unlinked: [], kept: {}, links: {}, histories: {} }
  standIn(reading, { event: () => state.event })
  standIn(calendars, { accountIdOf: (id) => (id === 'mine' ? 'work' : undefined) })
  standIn(accounts, { listAccounts: () => state.accounts, getAccount: (id) => state.accounts.find((a) => a.id === id) })
  standIn(identities, { addressesOf: (a) => [a.email] })
  // No inbox is whole in the copy here, so each search goes to the server.
  standIn(finding, { searchPage: async (account, path, query) => (state.searched.push([account.id, query]), { messages: state.found[account.id] ?? [], next: null, left: 0 }) })
  standIn(links, { linkOf: (uid) => state.links[uid] ?? null, unlinkedBookings: () => state.unlinked })
  standIn(cached, { withMessageId: (accountId, id) => state.kept[`${accountId} ${id}`] ?? null, folder: () => null })
  standIn(sources, { sourceOf: () => ({ message: async (folder, uid) => (state.read.push(uid), state.booked[uid] ?? {}) }) })
  standIn(flightChanges, { historyOf: (accountId, id) => state.histories[`${accountId} ${id}`] ?? null })
  standIn(folders, {
    roleOf: async (account, path) => {
      if (path === 'Unlisted') throw new Error('No folders listed')
      return ({ INBOX: 'inbox', Junk: 'spam', Bin: 'trash' })[path] ?? null
    },
  })
})

describe('the mail that booked an event', () => {
  it('is the message whose flight has the event, found by its number in the event’s account first', async () => {
    state.found.work = [message(1, 'Your trip to Doha, changed'), message(2, 'Your trip to Doha')]
    state.booked[1] = { flights: [{ airline: 'QR', number: '124', event: { id: 'other' } }] }
    state.booked[2] = { flights: [{ airline: 'QR', number: '124', event: { id: 'qr124' } }] }
    expect(await bookingOf('qr124')).toEqual({
      mail: { messageId: '<2@qatar>', accountId: 'work', subject: 'Your trip to Doha', from: 'Qatar Airways', address: 'booking@qatarairways.com', date: '2026-10-02T08:00:00.000Z' },
      kind: 'flights',
      booked: state.booked[2].flights[0],
    })
    expect(state.searched[0]).toEqual(['work', '"QR 124" OR QR124 OR QR0124 after:2025-11-03 before:2026-12-13'])
  })

  it('finds a stay by its hotel’s name', async () => {
    state.event = { id: 'inn', calendar: 'mine', summary: 'Stay at Pinecrest Inn', start: '2026-12-09', allDay: true }
    state.found.home = [message(3, 'Booking confirmed')]
    state.booked[3] = { hotels: [{ name: 'Pinecrest Inn', event: { id: 'inn' } }] }
    expect(await bookingOf('inn')).toMatchObject({ mail: { messageId: '<3@qatar>', accountId: 'home' }, kind: 'hotels', booked: { name: 'Pinecrest Inn' } })
  })

  it('is none for an event that is no flight or stay, or that no mail has', async () => {
    state.event = { ...flight, summary: 'Lunch with Anna' }
    expect(await bookingOf('qr124')).toBeNull()
    expect(state.searched).toEqual([])
    state.event = flight
    state.found.work = [message(4, 'QR124 news')]
    expect(await bookingOf('qr124')).toBeNull()
  })

  it('is the mail an event links to, as a copy of Gmail’s does, whatever it is called now', async () => {
    state.event = { ...flight, summary: 'Doha, window seat', mail: '<2@qatar>' }
    state.kept['home <2@qatar>'] = { ...message(2, 'Your trip to Doha'), accountId: 'home' }
    expect(await bookingOf('qr124')).toEqual({ mail: expect.objectContaining({ messageId: '<2@qatar>', accountId: 'home', subject: 'Your trip to Doha' }) })
    expect(state.searched).toEqual([])
  })

  it('finds a train by where it goes, and a ticket by its name only where Gmail made the event', async () => {
    state.event = { id: 'ice', calendar: 'mine', summary: 'Train to München Hbf', start: '2026-12-09T09:13:00.000Z', allDay: false }
    state.found.work = [message(5, 'Ihre Buchungsbestätigung')]
    state.booked[5] = { trains: [{ train: 'ICE 599', event: { id: 'ice' } }] }
    expect(await bookingOf('ice')).toMatchObject({ kind: 'trains', booked: { train: 'ICE 599' } })
    expect(state.searched.at(-1)[1]).toMatch(/^"München Hbf" after:/)
    state.event = { id: 'game', calendar: 'mine', summary: 'Seattle Hawks vs. Denver Peaks', start: '2026-12-09T21:00:00.000Z', allDay: false }
    state.searched = []
    expect(await bookingOf('game')).toBeNull()
    expect(state.searched).toEqual([])
    state.event = { ...state.event, fromGmail: true }
    state.found.work = [message(6, 'Your tickets')]
    state.booked[6] = { tickets: [{ name: 'Seattle Hawks vs. Denver Peaks', event: { id: 'game' } }] }
    expect(await bookingOf('game')).toMatchObject({ kind: 'tickets', mail: { messageId: '<6@qatar>' } })
  })

  it('is, for a flight, the mail that booked it first, with the last that changed it, whichever of them the event links to', async () => {
    state.event = { ...flight, mail: '<9@qatar>' }
    state.kept['home <9@qatar>'] = { ...message(9, 'Your flight has changed'), accountId: 'home' }
    state.booked[9] = { flights: [{ airline: 'QR', number: '124', event: { id: 'qr124' } }] }
    const first = { messageId: '<1@qatar>', accountId: 'home', subject: 'Your trip to Doha', from: 'Qatar Airways', date: '2026-10-01T08:00:00.000Z' }
    const latest = { messageId: '<9@qatar>', accountId: 'home', subject: 'Your flight has changed', from: 'Qatar Airways', date: '2026-10-02T08:00:00.000Z' }
    state.histories['home <9@qatar>'] = { booked: first, changed: latest }
    expect(await bookingOf('qr124')).toMatchObject({ mail: first, changed: latest, kind: 'flights', booked: { number: '124' } })
    // Where nothing changed it, the one mail.
    state.histories['home <9@qatar>'] = { booked: latest, changed: null }
    const unchanged = await bookingOf('qr124')
    expect(unchanged).toMatchObject({ mail: { messageId: '<9@qatar>', address: 'booking@qatarairways.com' } })
    expect(unchanged.changed).toBeUndefined()
  })

  it('is the message and booking found for the event before, without reading mail again, while that message is still here', async () => {
    state.event = { ...flight, uid: 'qr124@google.com', mail: '<2@qatar>' }
    state.links['qr124@google.com'] = { account: 'work', messageId: '<2@qatar>', kind: 'flights', booked: { airline: 'QR', number: '124', event: { id: 'qr124' } } }
    state.kept['work <2@qatar>'] = message(2, 'Your trip to Doha')
    expect(await bookingOf('qr124')).toMatchObject({ mail: { messageId: '<2@qatar>', accountId: 'work' }, kind: 'flights', booked: { number: '124' } })
    expect(state.read).toEqual([])
    expect(state.searched).toEqual([])
    state.event = { ...state.event, mail: undefined }
    // Gone since, it is looked for again.
    state.kept = {}
    await bookingOf('qr124')
    expect(state.searched.map(([account]) => account)).toEqual(['work', 'home'])
  })

  it('is the mail Gmail links the event to over another found for it before', async () => {
    state.event = { ...flight, uid: 'qr124@google.com', mail: '<2@qatar>' }
    state.links['qr124@google.com'] = { account: 'work', messageId: '<7@elsewhere>', kind: 'flights', booked: { airline: 'QR', number: '124', event: { id: 'qr124' } } }
    state.kept['work <7@elsewhere>'] = message(7, 'QR 124 deals')
    state.kept['home <2@qatar>'] = { ...message(2, 'Your trip to Doha'), accountId: 'home' }
    state.booked[2] = { flights: [{ airline: 'QR', number: '124', event: { id: 'qr124' } }] }
    expect(await bookingOf('qr124')).toMatchObject({ mail: { messageId: '<2@qatar>', accountId: 'home' } })
  })
})

describe('keeping bookings before an event is opened', () => {
  it('reads each message as the reader does, which keeps the events it books', async () => {
    await readBookings(state.accounts[0], 'INBOX', [4, 5])
    expect(state.read).toEqual([4, 5])
  })

  it('leaves spam and trash unread', async () => {
    await readBookings(state.accounts[0], 'Junk', [4])
    await readBookings(state.accounts[0], 'Bin', [5])
    // Nor where it can't be told whether a folder is either.
    await readBookings(state.accounts[0], 'Unlisted', [7])
    state.unlinked = ['qr5']
    state.found.work = [{ ...message(6, 'QR 124 for less'), folder: 'Junk' }]
    await linkBookedEvents()
    expect(state.searched).not.toEqual([])
    expect(state.read).toEqual([])
  })

  it('reads the mail each event still to come was made from, once, once the copy has it, without searching', async () => {
    state.unlinked = ['qr124', 'qr818']
    state.event = { ...flight, mail: '<2@qatar>' }
    await linkBookedEvents()
    expect(state.read).toEqual([])
    state.kept['home <2@qatar>'] = { ...message(2, 'Your trip to Doha'), accountId: 'home' }
    await linkBookedEvents()
    await linkBookedEvents()
    expect(state.read).toEqual([2, 2])
    expect(state.searched).toEqual([])
  })

  it('looks once through mail for each event still to come named as a booking is, without a mail it was made from', async () => {
    state.unlinked = ['qr7']
    await linkBookedEvents()
    await linkBookedEvents()
    expect(state.searched.map(([account]) => account)).toEqual(['work', 'home'])
  })
})
