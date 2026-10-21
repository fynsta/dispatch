import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, FakeServer, mail } from '../../test/fake-backend'
import type { Correspondent, PersonInfo } from './api'
import { App } from './App'
import { filterContacts } from './Contacts'

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@acme.example' }
const self = { name: 'Me', address: 'me@example.com' }

const contact = (c: Partial<Correspondent> & { address: string }): Correspondent => ({
  name: '',
  organization: null,
  title: null,
  domain: null,
  saved: false,
  count: 0,
  fromYou: 0,
  fromThem: 0,
  last: null,
  ...c,
})
const people = [
  contact({ address: 'anna@acme.example', name: 'Anna Schmidt', organization: 'Acme GmbH', title: 'Product Lead', domain: 'acme.example', count: 42, fromYou: 12, fromThem: 30, last: day(10) }),
  contact({ address: 'ben@gmail.com', name: 'Ben Okafor', count: 3, fromYou: 2, fromThem: 1, last: day(5) }),
  contact({ address: 'zoe@quiet.example', name: 'Zoë Quiet', domain: 'quiet.example', saved: true }),
]
const info = (c: Correspondent): PersonInfo => ({
  address: c.address,
  name: c.name,
  addresses: [],
  organization: c.organization,
  title: c.title,
  department: null,
  domain: c.domain,
  bulk: false,
  count: c.count,
  since: c.last,
  fromThem: { count: c.fromThem, last: c.last },
  fromYou: { count: c.fromYou, last: c.last },
  conversations: [],
  files: [],
  syncing: false,
})

async function start() {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200)
  const server = new FakeServer({ accounts: [me], mail: [mail({ subject: 'Hello', from: anna, to: [self], date: day(10) })] })
  server.on('GET people', () => people)
  server.on('GET person', ({ params }) => info(people.find((c) => c.address === params.get('address'))!))
  server.install()
  render(<App />)
  await waitFor(() => expect(document.querySelector('.row')).toBeTruthy())
  return server
}

const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const panel = () => document.querySelector<HTMLElement>('aside.person')
const shown = () => panel()?.querySelector('h2')?.textContent
const rows = () => [...document.querySelectorAll('.row.contact strong')].map((s) => s.textContent)
const menu = () => [...document.querySelectorAll('.context-menu button')].map((b) => b.textContent)
async function openContacts() {
  fireEvent.click(screen.getByRole('button', { name: /^People/ }))
  await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Ben Okafor', 'Zoë Quiet']))
}

afterEach(() => vi.restoreAllMocks())

describe('contacts', () => {
  it('lists everyone you have mail with from the sidebar, the one picked in the panel beside', async () => {
    const server = await start()
    await openContacts()
    expect(document.querySelector('.sidebar [aria-current]')?.textContent).toBe('People')
    expect(document.querySelector('.row.contact .place')?.textContent).toBe('Product Lead · Acme GmbH')
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    expect(panel()).toHaveClass('always')
    press('j')
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    expect(server.requests('GET person').at(-1)!.params.get('address')).toBe('ben@gmail.com')
    // Contacts are no mail to load.
    expect(server.requests('GET messages').every((r) => r.params.get('account') !== 'contacts')).toBe(true)
  })

  it('finds someone by name, address or organisation, and ↵ shows all mail with them', async () => {
    const server = await start()
    await openContacts()
    press('/')
    const field = screen.getByRole('textbox', { name: 'Find someone' })
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: 'acme' } })
    expect(rows()).toEqual(['Anna Schmidt'])
    fireEvent.change(field, { target: { value: 'nobody' } })
    expect(screen.getByText('Nobody matches.')).toBeTruthy()
    fireEvent.change(field, { target: { value: 'gmail' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('with:ben@gmail.com'))
    expect(document.querySelector('.contacts')).toBeNull()
  })

  it('writes to the one picked with C, and G P comes back', async () => {
    await start()
    press('g')
    press('p')
    await waitFor(() => expect(rows()).toHaveLength(3))
    press('j')
    press('c')
    await waitFor(() => expect((document.querySelector('.composer input') as HTMLInputElement)?.value).toBe('Ben Okafor <ben@gmail.com>'))
  })
})

describe('what can be done with someone', () => {
  it('opens from their profile in the panel, and does what is picked', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const server = await start()
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    fireEvent.click(panel()!.querySelector('.profile')!)
    expect(menu()).toEqual([
      'Write to Anna Schmidt',
      'All mail with Anna Schmidt',
      'Files with Anna Schmidt',
      'Copy anna@acme.example',
      'Always show images from Anna',
    ])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy anna@acme.example' }))
    expect(writeText).toHaveBeenCalledWith('anna@acme.example')
    expect(document.querySelector('.context-menu')).toBeNull()

    // . opens it for the one picked too.
    press('.')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Always show images from Anna' }))
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toEqual({ imagesFrom: ['anna@acme.example'] }))
    press('.')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Files with Anna Schmidt' }))
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('with:anna@acme.example has:attachment'))
  })

  it('opens on a right-click on a contact, and on someone’s name in a conversation', async () => {
    await start()
    await openContacts()
    fireEvent.contextMenu(document.querySelectorAll('.row.contact')[2], { clientX: 300, clientY: 200 })
    expect(menu()[0]).toBe('Write to Zoë Quiet')
    expect(shown()).toBe('Zoë Quiet')
    fireEvent.keyDown(document.querySelector('.context-menu')!, { key: 'Escape' })
    expect(document.querySelector('.context-menu')).toBeNull()

    press('g')
    press('i')
    await waitFor(() => expect(document.querySelector('.row:not(.contact)')).toBeTruthy())
    press('Enter')
    await waitFor(() => expect(document.querySelector('.reader .meta strong')).toBeTruthy())
    fireEvent.contextMenu(document.querySelector('.reader .meta strong')!)
    expect(menu()[0]).toBe('Write to Anna Schmidt')
  })
})

describe('finding a contact', () => {
  it('takes every word, in any of the name, address and organisation', () => {
    expect(filterContacts(people, 'anna acme').map((c) => c.address)).toEqual(['anna@acme.example'])
    expect(filterContacts(people, ' ').length).toBe(3)
    expect(filterContacts(people, 'quiet zoë').map((c) => c.name)).toEqual(['Zoë Quiet'])
    expect(filterContacts(people, 'anna gmail')).toEqual([])
  })
})
