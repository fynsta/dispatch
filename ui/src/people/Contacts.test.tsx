import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { recipientsIn } from '../../../test/recipients'
import { account, day, emit, FakeServer, mail } from '../../../test/fake-backend'
import { dragTo, firstShown, onScreen, opensAboveItsRow } from '../../../test/app'
import { App } from '../App'
import { byNextBirthday, filterContacts, memberRows } from './contactList'
import { AI_OFF } from '../../../server/api/ai.ts'
import type { ContactGroup, Correspondent, PersonInfo } from '../../../server/api/people.ts'

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@acme.example' }
const self = { name: 'Me', address: 'me@example.com' }
function search(text: string) {
  fireEvent.keyDown(window, { key: '/' })
  const field = screen.getByRole('combobox', { name: 'Search' })
  fireEvent.change(field, { target: { value: text } })
  fireEvent.submit(field.closest('form')!)
}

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
  labels: {},
  used: [{ address: c.address, last: c.last }],
  unanswered: null,
  meetings: { coming: [], past: [] },
  organization: c.organization,
  title: c.title,
  department: null,
  saved: c.saved,
  savedIn: null,
  syncedWith: [],
  mailIn: [],
  copyTo: [],
  details: null,
  domain: c.domain,
  bulk: false,
  count: c.count,
  since: c.last,
  fromThem: { count: c.fromThem, last: c.last },
  fromYou: { count: c.fromYou, last: c.last },
  conversations: [],
  files: [],
  whereabouts: null,
  syncing: false,
})

async function start(settings = {}, accounts = [me], routes: (server: FakeServer) => void = () => {}, list = people) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200)
  const server = new FakeServer({ accounts, mail: [mail({ subject: 'Hello', from: anna, to: [self], date: day(10) })] })
  server.settings = settings
  server.on('GET people', () => list)
  server.on('GET person', ({ params }) => info(list.find((c) => c.address === params.get('address'))!))
  routes(server)
  server.install()
  render(<App />)
  await waitFor(() => expect(firstShown('.list-row')).toBeTruthy())
  return server
}

const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const panel = () => document.querySelector<HTMLElement>('aside.person')
const shown = () => panel()?.querySelector('h2')?.textContent
const rows = () => onScreen('.list-row.contact strong').map((s) => s.textContent)
const menu = () => [...document.querySelectorAll('.context-menu button')].map((b) => b.textContent)
async function openContacts() {
  fireEvent.click(screen.getByRole('button', { name: /^People/ }))
  await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Ben Okafor', 'Zoë Quiet']))
}

afterEach(() => vi.restoreAllMocks())

describe('contacts', () => {
  it('lists everyone you have mail with', async () => {
    const server = await start()
    await openContacts()
    expect(document.querySelector('.section-rail [aria-current]')?.textContent).toBe('People')
    expect(document.querySelector('.list-row.contact .place')?.textContent).toBe('Product Lead · Acme GmbH')
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    expect(panel()).toHaveClass('always')
    press('j')
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    expect(server.requests('GET person').at(-1)!.params.get('address')).toBe('ben@gmail.com')
    expect(server.requests('GET messages').every((r) => r.params.get('account') !== 'contacts')).toBe(true)
  })

  it('comes back to what it listed and who was picked', async () => {
    const server = await start({}, [me], (server) => (server.on('GET address-books', () => []), server.on('GET account-contacts', () => [])))
    await openContacts()
    const sidebar = () => screen.getByRole('navigation', { name: 'People' })
    fireEvent.click(within(sidebar()).getByRole('button', { name: /^Everyone/ }))
    press('j')
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    press('g')
    press('m')
    await waitFor(() => expect(rows()).toEqual([]))
    press('g')
    press('p')
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    fireEvent.click(within(sidebar()).getByRole('button', { name: /^Saved/ }))
    await waitFor(() => expect(shown()).toBe('Zoë Quiet'))
    cleanup()
    server.install()
    render(<App />)
    await waitFor(() => expect(firstShown('.list-row')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /^People/ }))
    await waitFor(() => expect(rows()).toEqual(['Zoë Quiet']))
    await waitFor(() => expect(shown()).toBe('Zoë Quiet'))
  })

  it('keeps the one picked when the list changes order', async () => {
    let list = people
    await start({}, [me], (server) => server.on('GET people', () => list))
    await openContacts()
    press('j')
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    list = [people[2], people[0], people[1]]
    act(() => emit({ type: 'people' }))
    await waitFor(() => expect(rows()).toEqual(['Zoë Quiet', 'Anna Schmidt', 'Ben Okafor']))
    expect(document.querySelector('.list-row.contact[data-selected] strong')?.textContent).toBe('Ben Okafor')
    expect(shown()).toBe('Ben Okafor')
  })

  it('opens the window’s search with /, which finds people by name, address or organization', async () => {
    await start()
    await openContacts()
    press('/')
    const field = screen.getByRole('combobox', { name: 'Search' })
    expect(field.closest('.window-bar')).toBeTruthy()
    fireEvent.change(field, { target: { value: 'acme' } })
    fireEvent.submit(field.closest('form')!)
    await waitFor(() => expect(screen.getByRole('option', { name: /^Anna Schmidt/ })).toBeInTheDocument())
  })

  it('heads the list as Tasks and Calendar do', async () => {
    await start({}, [me], (server) => (server.on('GET address-books', () => []), server.on('GET account-contacts', () => [])))
    await openContacts()
    expect(document.querySelector('.section-head-heading')?.textContent).toBe('People 3 people')
    expect(screen.queryByRole('button', { name: /^Copy address/ })).toBeNull()
    const sidebar = screen.getByRole('navigation', { name: 'People' })
    expect([...sidebar.querySelectorAll('.item')].slice(0, 3).map((b) => b.textContent)).toEqual(['Everyone3', 'Unanswered', 'Saved1'])
    fireEvent.click(within(sidebar).getByRole('button', { name: /^Saved/ }))
    expect(rows()).toEqual(['Zoë Quiet'])
    await waitFor(() => expect(shown()).toBe('Zoë Quiet'))
    fireEvent.click(within(sidebar).getByRole('button', { name: /^Everyone/ }))
    expect(rows()).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Manage address books' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Other address books' })).toBeTruthy())
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('People')
  })

  it('makes a new contact with C, leaving the one picked as it was', async () => {
    await start()
    press('g')
    press('p')
    await waitFor(() => expect(rows()).toHaveLength(3))
    press('j')
    press('c')
    expect(screen.getByRole('dialog', { name: 'New contact' })).toBeInTheDocument()
    expect(document.querySelector('.composer')).toBeNull()
    press('Escape')
    expect(screen.queryByRole('dialog', { name: 'New contact' })).toBeNull()
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    const tools = screen.getByRole('toolbar', { name: 'Ben Okafor' })
    expect(tools.closest('header.top')).toBeTruthy()
    fireEvent.click(within(tools).getByRole('button', { name: /^Write/ }))
    await waitFor(() => expect(recipientsIn('To')).toBe('Ben Okafor <ben@gmail.com>'))
  })

  it('makes a new contact with the header button too', async () => {
    await start()
    await openContacts()
    const button = document.querySelector('header button.compose') as HTMLElement
    expect(button).toHaveAccessibleName('New contact…')
    fireEvent.click(button)
    expect(screen.getByRole('dialog', { name: 'New contact' })).toBeInTheDocument()
  })

  it('writes to the people checked with the header button, as C does', async () => {
    await start()
    await openContacts()
    press('x')
    const button = document.querySelector('header button.compose') as HTMLElement
    expect(button).toHaveAccessibleName('Write to Anna Schmidt')
    fireEvent.click(button)
    await waitFor(() => expect(recipientsIn('To')).toBe('Anna Schmidt <anna@acme.example>'))
  })

  it('offers to review people saved more than once', async () => {
    const twice = { id: 'zoe', records: [] }
    let groups = [twice]
    await start({}, [me], (server) => server.on('GET contacts/duplicates', () => groups))
    await openContacts()
    expect(await screen.findByText('1 person is saved more than once')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(screen.getByRole('dialog', { name: 'Duplicate contacts' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    groups = []
    act(() => emit({ type: 'people' }))
    await waitFor(() => expect(screen.queryByText('1 person is saved more than once')).toBeNull())
  })
})

describe('groups', () => {
  const board: ContactGroup = {
    id: 'contactGroups/board',
    place: { account: 'a1' },
    name: 'Board',
    where: 'me@example.com',
    members: [
      { name: 'Anna Schmidt', address: 'anna@acme.example' },
      { name: 'Treasurer', address: 'treasurer@club.example' },
    ],
  }
  const family: ContactGroup = { id: 'book-1 fam', place: { book: 'book-1' }, name: 'Family', where: 'iCloud', members: [{ name: 'Ben', address: 'ben@gmail.com' }] }

  it('lists a group’s members A to Z', () => {
    const listed = memberRows(board, people)
    expect(listed.map((r) => r.name)).toEqual(['Anna Schmidt', 'Treasurer'])
    expect(listed[0]).toMatchObject({ organization: 'Acme GmbH', count: 42, inGroup: 'contactGroups/board' })
    expect(listed[1]).toMatchObject({ address: 'treasurer@club.example', saved: true, count: 0 })
  })

  it('shows a group from the sidebar', async () => {
    await start({}, [me], (server) => server.on('GET groups', () => [board, family]))
    await openContacts()
    const sidebar = screen.getByRole('navigation', { name: 'People' })
    await waitFor(() => expect(within(sidebar).getByRole('button', { name: /^Board/ })).toBeInTheDocument())
    fireEvent.click(within(sidebar).getByRole('button', { name: /^Board/ }))
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Treasurer']))
    expect(document.querySelector('.section-head-heading')?.textContent).toBe('Board 2 people')
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    fireEvent.click(screen.getByRole('button', { name: 'Write to all' }))
    await waitFor(() =>
      expect([...document.querySelectorAll('.composer .recipient')].map((c) => c.getAttribute('title'))).toEqual(['anna@acme.example', 'treasurer@club.example']),
    )
  })

  it('folds the groups away under their heading', async () => {
    await start({}, [me], (server) => server.on('GET groups', () => [board, family]))
    await openContacts()
    const sidebar = screen.getByRole('navigation', { name: 'People' })
    const heading = await within(sidebar).findByRole('button', { name: 'Groups' })
    fireEvent.click(heading)
    expect(within(sidebar).queryByRole('button', { name: /^Board/ })).toBeNull()
    expect(heading).toHaveAccessibleDescription('2')
  })

  it('⇧⌘1 to ⇧⌘6 switch the list', async () => {
    await start({}, [me], (server) => server.on('GET groups', () => [board, family]))
    await openContacts()
    await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'People' })).getByRole('button', { name: /^Family/ })).toBeInTheDocument())
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Treasurer']))
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(rows()).toEqual(['Ben Okafor']))
    expect(document.querySelector('.section-head-heading')?.textContent).toBe('Family 1 person')
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Treasurer']))
    press('5', { metaKey: true, shiftKey: true, code: 'Digit5' })
    await waitFor(() => expect(screen.getByText('No saved contact has a birthday yet. Add one with Edit contact.')).toBeTruthy())
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(screen.getByText('No VIPs yet.')).toBeTruthy())
    press('3', { metaKey: true, shiftKey: true, code: 'Digit3' })
    await waitFor(() => expect(rows()).toEqual(['Zoë Quiet']))
    expect(document.querySelector('.section-head-heading')?.textContent).toBe('Saved 1 person')
    press('2', { metaKey: true, shiftKey: true, code: 'Digit2' })
    await waitFor(() => expect(screen.getByText('Nobody waits for your answer.')).toBeTruthy())
  })

  it('orders the groups by dragging them', async () => {
    let server!: FakeServer
    await start({}, [me], (s) => ((server = s), s.on('GET groups', () => [board, family])))
    await openContacts()
    const sidebar = screen.getByRole('navigation', { name: 'People' })
    const group = (name: RegExp) => within(sidebar).getByRole('button', { name })
    await waitFor(() => expect(group(/^Family/)).toBeInTheDocument())
    fireEvent.dragStart(group(/^Family/))
    dragTo('dragover', group(/^Board/), 0)
    expect(group(/^Board/)).toHaveClass('drop-before')
    dragTo('drop', group(/^Board/), 0)
    expect([...sidebar.querySelectorAll('.nav-group .item .name')].map((n) => n.textContent)).toEqual(['Family', 'Board'])
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { order: { peopleGroups: ['book-1 fam', 'contactGroups/board'] } } })
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(rows()).toEqual(['Ben Okafor']))
  })

  it('goes back to the inbox with G I', async () => {
    await start()
    await openContacts()
    press('g')
    press('i')
    await waitFor(() => expect(firstShown('.contacts')).toBeNull())
  })

  it('makes a new contact from anywhere with ⇧P', async () => {
    await start()
    press('P', { shiftKey: true })
    expect(screen.getByRole('dialog', { name: 'New contact' })).toBeInTheDocument()
  })

  it('puts someone taken out of a group back with Z', async () => {
    const work = { ...account('a1', 'me@work.example'), kind: 'google' as const }
    const server = await start({}, [work], (server) => {
      server.on('GET groups', () => [board, family])
      server.on('POST groups/members', () => ({ changed: true }))
    })
    await openContacts()
    fireEvent.click(await within(screen.getByRole('navigation', { name: 'People' })).findByRole('button', { name: /^Board/ }))
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Treasurer']))
    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[0], { clientX: 300, clientY: 200 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from Board' }))
    expect(await screen.findByText('Removed Anna Schmidt from Board')).toBeInTheDocument()
    press('z')
    await waitFor(() => expect(server.requests('POST groups/members')[1]?.body).toEqual({ place: { account: 'a1' }, id: 'contactGroups/board', add: { address: 'anna@acme.example', name: 'Anna Schmidt' } }))
  })

  it('edits a group’s members where Google keeps them', async () => {
    const work = { ...account('a1', 'me@work.example'), kind: 'google' as const }
    const server = await start({}, [work], (server) => {
      server.on('GET groups', () => [board, family])
      server.on('POST groups', () => ({ id: 'contactGroups/new' }))
      server.on('POST groups/members', () => ({ changed: true }))
    })
    await openContacts()
    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[1], { clientX: 300, clientY: 200 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to group…' }))
    const field = await screen.findByPlaceholderText('Add to group…')
    expect([...document.querySelectorAll('.palette-item')].map((o) => o.textContent)).toEqual([expect.stringMatching(/^Board/)])
    await userEvent.type(field, 'board{Enter}')
    await waitFor(() => expect(server.requests('POST groups/members')[0]?.body).toEqual({ place: { account: 'a1' }, id: 'contactGroups/board', add: { address: 'ben@gmail.com', name: 'Ben Okafor' } }))

    fireEvent.click(within(screen.getByRole('navigation', { name: 'People' })).getByRole('button', { name: /^Board/ }))
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Treasurer']))
    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[0], { clientX: 300, clientY: 200 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from Board' }))
    await waitFor(() => expect(server.requests('POST groups/members')[1]?.body).toEqual({ place: { account: 'a1' }, id: 'contactGroups/board', remove: 'anna@acme.example' }))

    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'new group{Enter}')
    await userEvent.type(await screen.findByPlaceholderText('Name of the new group…'), 'Book club{Enter}')
    await waitFor(() => expect(server.requests('POST groups')[0]?.body).toEqual({ place: { account: 'a1' }, name: 'Book club' }))
    expect(server.requests('GET groups').length).toBeGreaterThan(2)
  })

  it('has no Groups heading without groups', async () => {
    const server = await start({}, [me], (server) => server.on('GET groups', () => []))
    await openContacts()
    await waitFor(() => expect(server.requests('GET groups').length).toBeGreaterThan(0))
    expect(screen.queryByRole('button', { name: 'Groups' })).toBeNull()
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    expect(rows()).toHaveLength(3)
  })
})

describe('what can be done with someone', () => {
  it('opens from their profile in the panel', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const server = await start()
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    fireEvent.click(panel()!.querySelector('.profile')!)
    expect(menu()).toEqual(['Write a message', 'All mail', 'Files', 'Copy address', 'Always show images', 'Make a VIP', 'Add to contact…', 'Block'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy address' }))
    expect(writeText).toHaveBeenCalledWith('anna@acme.example')
    expect(document.querySelector('.context-menu')).toBeNull()

    await opensAboveItsRow(() => press('.'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Always show images' }))
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toEqual({ imagesFrom: ['anna@acme.example'] }))
    press('.')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Files' }))
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('with:anna@acme.example has:attachment'))
  })

  it('makes them a VIP', async () => {
    const server = await start()
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    press('.')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Make a VIP' }))
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ notifications: { vips: ['anna@acme.example'] } }))
    expect(await screen.findByText('Anna Schmidt is a VIP: their mail always notifies')).toBeInTheDocument()
    press('.')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from VIPs' }))
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ notifications: { vips: [] } }))
  })

  it('takes a VIP back with Z, leaving the others', async () => {
    const server = await start({ notifications: { vips: ['nora@far.example'] } })
    const vips = () => server.requests('POST settings').at(-1)?.body.notifications.vips
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    press('s')
    await waitFor(() => expect(vips()).toEqual(['nora@far.example', 'anna@acme.example']))
    press('z')
    await waitFor(() => expect(vips()).toEqual(['nora@far.example']))
    expect(await screen.findByText('Undone')).toBeInTheDocument()
  })

  it('makes VIPs with S, and lists them under VIPs', async () => {
    const server = await start({ notifications: { vips: ['nora@far.example'] } })
    const vips = () => server.requests('POST settings').at(-1)?.body.notifications.vips
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    press('s')
    await waitFor(() => expect(vips()).toEqual(['nora@far.example', 'anna@acme.example']))
    expect(document.querySelector('.list-row.contact .contact-vip')).toBeTruthy()
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'nora@far.example']))
    expect(document.querySelector('.section-head-heading')?.textContent).toBe('VIPs 2 people')
    press('x')
    press('J', { shiftKey: true })
    press('s')
    await waitFor(() => expect(vips()).toEqual([]))
    expect(await screen.findByText('2 people are no longer VIPs')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('No VIPs yet.')).toBeTruthy())
  })

  it('counts someone with two VIP addresses once, and S takes both off', async () => {
    const twice = contact({ ...people[0], addresses: ['anna@home.example'] })
    const server = await start({ notifications: { vips: ['anna@home.example', 'anna@acme.example'] } }, [me], () => {}, [twice, ...people.slice(1)])
    await openContacts()
    await waitFor(() => expect(screen.getByRole('button', { name: /^VIPs/ }).textContent).toMatch(/VIPs\s*1$/))
    press('s')
    await waitFor(() => expect(server.requests('POST settings').at(-1)?.body.notifications.vips).toEqual([]))
    expect(await screen.findByText('Anna Schmidt is no longer a VIP')).toBeInTheDocument()
  })

  it('opens on a right-click on a contact or a name', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await start()
    await openContacts()
    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[2], { clientX: 300, clientY: 200 })
    expect(menu()[0]).toBe('Write a message')
    expect(shown()).toBe('Zoë Quiet')
    fireEvent.keyDown(document.querySelector('.context-menu')!, { key: 'Escape' })
    expect(document.querySelector('.context-menu')).toBeNull()

    press('g')
    press('i')
    await waitFor(() => expect(document.querySelector('.list-row:not(.contact)')).toBeTruthy())
    press('Enter')
    await waitFor(() => expect(document.querySelector('.reader .meta strong')).toBeTruthy())
    fireEvent.contextMenu(document.querySelector('.reader .meta strong')!)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy address' }))
    expect(writeText).toHaveBeenCalledWith('anna@acme.example')
  })
})

describe('saving someone to contacts', () => {
  const work = { ...account('a3', 'me@work.example'), kind: 'google' as const }
  const home = { ...account('a2', 'me@outlook.com'), kind: 'microsoft' as const }

  it('is offered for someone not saved', async () => {
    const server = await start({}, [work])
    server.on('POST contacts/save', () => ({ saved: true }))
    await openContacts()
    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[2], { clientX: 300, clientY: 200 })
    expect(menu()).not.toContain('Save to contacts')
    fireEvent.keyDown(document.querySelector('.context-menu')!, { key: 'Escape' })

    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[0], { clientX: 300, clientY: 200 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Save to contacts' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Saved Anna Schmidt to .*contacts/))
    expect(server.requests('POST contacts/save')[0].body).toEqual({ accountId: 'a3', addresses: ['anna@acme.example'], name: 'Anna Schmidt', organization: 'Acme GmbH' })
    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[0], { clientX: 300, clientY: 200 })
    expect(menu()).not.toContain('Save to contacts')
  })

  it('asks which account when there are several', async () => {
    const server = await start({}, [me, work, home])
    server.on('POST contacts/save', () => ({ saved: true }))
    await openContacts()
    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[1], { clientX: 300, clientY: 200 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Save to contacts' }))
    const choices = [...document.querySelectorAll('.palette-item')].map((i) => i.textContent)
    expect(choices).toHaveLength(2)
    expect(choices.some((c) => c?.includes('me@outlook.com'))).toBe(true)
    fireEvent.click(document.querySelectorAll('.palette-item')[1])
    await waitFor(() => expect(server.requests('POST contacts/save')).toHaveLength(1))
    expect(server.requests('POST contacts/save')[0].body).toMatchObject({ accountId: 'a2', addresses: ['ben@gmail.com'], organization: '' })
  })

  it('imports the contacts of an opened .vcf file where picked', async () => {
    const server = await start({}, [me, work, home])
    server.on('POST contacts/import', () => ({ added: 2, known: 1, withoutAddress: 1, failed: 0 }))
    emit({ type: 'files', files: [{ name: 'team.vcf', content: btoa('BEGIN:VCARD\r\nEND:VCARD\r\n') }] })
    await screen.findByPlaceholderText('Add contacts to…')
    fireEvent.click(document.querySelectorAll('.palette-item')[1])
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Added 2 contacts to .* \(1 already in your contacts, 1 without an email address\)/))
    expect(server.requests('POST contacts/import')[0].body).toEqual({ accountId: 'a2', files: ['BEGIN:VCARD\r\nEND:VCARD\r\n'] })
  })

  it('opens the contact from the panel’s Save', async () => {
    const server = await start({}, [work], (s) => s.on('PATCH contacts', () => ({ changed: true })))
    server.on('POST contacts/save', () => ({ saved: true }))
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    const card = await waitFor(() => panel()!.querySelector<HTMLElement>('.offer')!)
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }))
    const name = await screen.findByRole('textbox', { name: 'Name' })
    expect(server.requests('POST contacts/save')[0].body).toMatchObject({ accountId: 'a3', addresses: ['anna@acme.example'] })
    expect((name as HTMLInputElement).value).toBe('Anna Schmidt')
    fireEvent.change(name, { target: { value: 'Anna Weber' } })
    fireEvent.keyDown(name, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(server.requests('PATCH contacts')[0]?.body).toMatchObject({ address: 'anna@acme.example', name: 'Anna Weber', addresses: ['anna@acme.example'] }))
    expect(await screen.findByText('Saved Anna Weber')).toBeInTheDocument()
    press('z')
    await waitFor(() => expect(server.requests('PATCH contacts')[1]?.body).toMatchObject({ address: 'anna@acme.example', name: 'Anna Schmidt' }))
  })

  const acme = { name: 'Anna Schmidt', organization: 'Acme GmbH', savedIn: 'me@work.example', saved: true }
  const details = { phones: [], places: [], birthday: null, websites: [], notes: '' }
  async function saveThenUndo(now: Partial<PersonInfo>) {
    const server = await start({}, [work])
    server.on('POST contacts/save', () => ({ saved: true }))
    server.on('DELETE contacts', () => ({ id: 'd1' }))
    await openContacts()
    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[0], { clientX: 300, clientY: 200 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Save to contacts' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^Saved Anna Schmidt/))
    server.on('GET person', () => ({ ...info(people[0]), ...acme, ...now }))
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    return server
  }

  it.each([
    ['as it was saved', { title: null, details }],
    ['while it is still being saved', { title: null, details: null }],
  ])('deletes it again with Undo, %s', async (_, now) => {
    const server = await saveThenUndo(now)
    await waitFor(() => expect(server.requests('DELETE contacts')[0]?.body).toEqual({ address: 'anna@acme.example' }))
  })

  it.each([
    ['with copies kept in sync', { title: null, details, syncedWith: ['me@outlook.com'] }],
    ['changed since', { title: null, details: { ...details, notes: 'Tea' } }],
    ['saved elsewhere now', { title: null, details, savedIn: 'me@outlook.com' }],
  ])('leaves a contact %s', async (_, now) => {
    const server = await saveThenUndo(now)
    expect(await screen.findByText('That can’t be undone.')).toBeInTheDocument()
    expect(server.requests('DELETE contacts')).toEqual([])
  })

  it('adds the address to a saved contact from the panel instead', async () => {
    const server = await start({}, [work], (s) => s.on('PATCH contacts', () => ({ changed: true })))
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    const card = await waitFor(() => panel()!.querySelector<HTMLElement>('.offer')!)
    fireEvent.click(within(card).getByRole('button', { name: 'Add to contact…' }))
    expect(screen.getByPlaceholderText('Add anna@acme.example to…')).toBeTruthy()
    expect([...document.querySelectorAll('.palette-item')].map((i) => i.textContent)).toEqual([expect.stringContaining('Zoë Quiet')])
    fireEvent.click(document.querySelector('.palette-item')!)
    await waitFor(() => expect(server.requests('PATCH contacts')[0]?.body).toMatchObject({ address: 'zoe@quiet.example', addresses: ['zoe@quiet.example', 'anna@acme.example'] }))
    expect(server.requests('POST contacts/save')).toEqual([])
    press('z')
    await waitFor(() => expect(server.requests('PATCH contacts')[1]?.body).toMatchObject({ address: 'zoe@quiet.example', addresses: ['zoe@quiet.example'] }))
  })

  it('lists the accounts their mail comes to first', async () => {
    const server = await start({}, [me, work, home], (s) => s.on('GET person', ({ params }) => ({ ...info(people.find((c) => c.address === params.get('address'))!), mailIn: ['a2'] })))
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    const card = await waitFor(() => panel()!.querySelector<HTMLElement>('.offer')!)
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }))
    expect([...document.querySelectorAll('.palette-item')].map((i) => i.textContent)[0]).toContain('me@outlook.com')
    expect(server.requests('POST contacts/save')).toEqual([])
  })

  it('offers a copy in accounts that have no contact for them', async () => {
    let copyTo = ['a3', 'a2']
    const server = await start({}, [me, work, home], (s) => {
      s.on('GET person', ({ params }) => ({ ...info(people.find((c) => c.address === params.get('address'))!), savedIn: 'me@gmail.com', mailIn: ['a1', 'a3', 'a2'], copyTo }))
      s.on('POST contacts/copy', () => ((copyTo = ['a2']), {}))
      s.on('POST contacts/keep-apart', () => ((copyTo = []), {}))
    })
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    const card = await waitFor(() => panel()!.querySelector<HTMLElement>('.offer')!)
    expect(card.querySelector('span')!.textContent).toBe('me@work.example and me@outlook.com get mail with Anna but have no contact for them.')
    fireEvent.click(within(card).getByRole('button', { name: 'Keep in me@work.example' }))
    await waitFor(() => expect(server.requests('POST contacts/copy')[0]?.body).toEqual({ address: 'anna@acme.example', accountId: 'a3' }))
    expect(await screen.findByText('Saved a copy of Anna Schmidt to me@work.example’s contacts')).toBeTruthy()
    await waitFor(() => expect(panel()!.querySelector('.offer-text')?.textContent).toBe('me@outlook.com gets mail with Anna but has no contact for them.'))
    press('.')
    expect(menu()).toContain('Keep a copy in me@outlook.com')
    fireEvent.keyDown(document.querySelector('.context-menu')!, { key: 'Escape' })
    fireEvent.click(within(panel()!.querySelector<HTMLElement>('.offer')!).getByRole('button', { name: 'Keep apart' }))
    await waitFor(() => expect(server.requests('POST contacts/keep-apart')[0]?.body).toEqual({ address: 'anna@acme.example', accountIds: ['a2'] }))
    await waitFor(() => expect(panel()!.querySelector('.offer')).toBeNull())
  })

  it('asks the account for the permission where it lacks it', async () => {
    const server = await start({}, [work])
    server.on('POST contacts/save', () => {
      throw Object.assign(new Error('Google hasn’t allowed Dispatch to add to this account’s contacts.'), { access: 'google', permission: 'save-contacts' })
    })
    server.on('POST oauth', () => ({ state: 's1' }))
    await openContacts()
    fireEvent.contextMenu(document.querySelectorAll('.list-row.contact')[1], { clientX: 300, clientY: 200 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Save to contacts' }))
    const sheet = await screen.findByRole('alertdialog', { name: 'Save Ben Okafor to contacts' })
    expect(sheet.textContent).toContain('Google hasn’t allowed Dispatch to add to this account’s contacts.')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Google again' }))
    await waitFor(() => expect(server.requests('POST oauth')[0]?.body).toEqual({ provider: 'google', email: 'me@work.example', ask: ['save-contacts'] }))
    fireEvent.keyDown(sheet, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})

it('asks your mail with ⌘J from People', async () => {
  await start({ ai: { ...AI_OFF, on: true, provider: 'anthropic', model: 'Sonnet', key: '4f2a', ready: true } })
  await openContacts()
  fireEvent.keyDown(document.body, { key: 'j', metaKey: true })
  expect(await screen.findByRole('dialog', { name: 'Ask your mail' })).toBeInTheDocument()
})

describe('a new contact', () => {
  const work = { ...account('a3', 'me@work.example'), kind: 'google' as const }
  const home = { ...account('a2', 'me@outlook.com'), kind: 'microsoft' as const }
  const sheet = () => screen.getByRole('dialog', { name: 'New contact' })
  const fill = (label: string, value: string) => fireEvent.change(within(sheet()).getByLabelText(label), { target: { value } })

  it('saves to the account picked, and lists and picks them', async () => {
    const server = await start({}, [me, work, home], (s) => s.on('GET person', ({ params }) => info(people.find((c) => c.address === params.get('address')) ?? contact({ address: params.get('address')!, name: 'Lea Vogel', saved: true }))))
    server.on('POST contacts/save', () => ({ saved: true }))
    await openContacts()
    fireEvent.click(document.querySelector('header button.compose')!)
    fill('Name', 'Lea Vogel')
    expect([...within(sheet()).getByLabelText('Save to').querySelectorAll('option')].map((o) => o.textContent)).toEqual(['me@work.example', 'me@outlook.com'])
    fill('Add an address', 'Lea@Vogel.example')
    fill('Organization', 'Vogel & Co')
    fireEvent.change(within(sheet()).getByLabelText('Save to'), { target: { value: 'account:a2' } })
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Save/ }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved Lea Vogel to me@outlook.com’s contacts'))
    expect(server.requests('POST contacts/save')[0].body).toMatchObject({ accountId: 'a2', addresses: ['lea@vogel.example'], name: 'Lea Vogel', organization: 'Vogel & Co', title: '' })
    expect(screen.queryByRole('dialog', { name: 'New contact' })).toBeNull()
    expect(rows()).toEqual(['Anna Schmidt', 'Ben Okafor', 'Zoë Quiet', 'Lea Vogel'])
    await waitFor(() => expect(document.querySelector('.list-row.contact[data-selected] strong')?.textContent).toBe('Lea Vogel'))
  })

  it('says why the account refused it', async () => {
    const server = await start({}, [work])
    server.on('POST contacts/save', () => {
      throw new Error('lea@vogel.example is among your contacts already.')
    })
    await openContacts()
    fireEvent.click(document.querySelector('header button.compose')!)
    fill('Add an address', 'lea@vogel.example')
    expect(within(sheet()).queryByLabelText('Save to')).toBeNull()
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Save/ }))
    expect(await within(sheet()).findByRole('alert')).toHaveTextContent('lea@vogel.example is among your contacts already.')
  })

  it('asks the account for the permission it lacks, keeping what was typed for another', async () => {
    const server = await start({}, [work, home])
    server.on('POST contacts/save', ({ body }) => {
      if (body.accountId === 'a2') return { saved: true }
      throw Object.assign(new Error('Google hasn’t allowed Dispatch to add to this account’s contacts.'), { access: 'google', permission: 'save-contacts' })
    })
    await openContacts()
    fireEvent.click(document.querySelector('header button.compose')!)
    fill('Name', 'Lea Vogel')
    fill('Add an address', 'lea@vogel.example')
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Save/ }))
    expect(await within(sheet()).findByRole('button', { name: 'Sign in to Google again' })).toBeInTheDocument()
    expect(within(sheet()).getByLabelText('Name')).toHaveValue('Lea Vogel')
    fill('Save to', 'account:a2')
    expect(within(sheet()).queryByRole('alert')).toBeNull()
    expect(within(sheet()).queryByRole('button', { name: 'Sign in to Google again' })).toBeNull()
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Save/ }))
    await waitFor(() => expect(server.requests('POST contacts/save')[1]?.body).toMatchObject({ accountId: 'a2', name: 'Lea Vogel', addresses: ['lea@vogel.example'] }))
  })

  it('saves once the account has allowed it', async () => {
    const server = await start({}, [work])
    let allowed = false
    server.on('POST contacts/save', () => {
      if (allowed) return { saved: true }
      throw Object.assign(new Error('Google hasn’t allowed Dispatch to add to this account’s contacts.'), { access: 'google', permission: 'save-contacts' })
    })
    server.on('POST oauth', () => ((allowed = true), { state: 's1', url: '', opened: true }))
    server.on('GET oauth/s1', () => ({ status: 'done', accountId: 'a3' }))
    await openContacts()
    fireEvent.click(document.querySelector('header button.compose')!)
    fill('Name', 'Lea Vogel')
    fill('Add an address', 'lea@vogel.example')
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Save/ }))
    fireEvent.click(await within(sheet()).findByRole('button', { name: 'Sign in to Google again' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New contact' })).toBeNull(), { timeout: 4000 })
    expect(server.requests('POST contacts/save')[1].body).toMatchObject({ accountId: 'a3', name: 'Lea Vogel' })
  })

  it('says where contacts can go when there is nowhere', async () => {
    await start({}, [me], (s) => s.on('GET address-books', () => []))
    await openContacts()
    fireEvent.click(document.querySelector('header button.compose')!)
    fill('Add an address', 'lea@vogel.example')
    expect(sheet().textContent).toContain('Contacts are saved to a Google or Microsoft account, or to a CardDAV address book.')
    expect(within(sheet()).getByRole('button', { name: /^Save/ })).toBeDisabled()
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Add an address book' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Other address books' })).toBeTruthy())
  })

  it('is in ⌘K wherever People is on', async () => {
    await start()
    press('k', { metaKey: true })
    fireEvent.change(screen.getByPlaceholderText(/Type a command/), { target: { value: 'new contact' } })
    fireEvent.click(screen.getByText('New contact…'))
    expect(screen.getByRole('dialog', { name: 'New contact' })).toBeInTheDocument()
  })
})

describe('address books', () => {
  const directory = { id: 'b1', kind: 'ldap' as const, name: 'ldap.example.com', url: 'ldaps://ldap.example.com', username: null, account: null, base: 'dc=example,dc=com', added: day(1) }
  const icloud = { id: 'b2', kind: 'carddav' as const, name: 'me@icloud.com', url: 'https://contacts.icloud.com/1/', username: 'me@icloud.com', account: null, base: null, added: day(1), count: 3, writable: true }

  it('adds whom the directories have', async () => {
    const server = await start({}, [me], (server) => {
      server.on('GET address-books', () => [directory, icloud])
      server.on('POST contacts/save', () => ({ saved: true }))
    })
    server.on('GET directory', ({ params }) =>
      params.get('q') === 'kra'
        ? [
            { name: 'Lena Kraus', addresses: ['lena@example.com'], organization: 'Example GmbH', department: 'Platform', title: 'Engineer' },
            { name: 'Anna Schmidt', addresses: ['anna@acme.example'], organization: null, department: null, title: null },
          ]
        : [],
    )
    search('kra')
    const found = await screen.findByRole('option', { name: /^Lena Kraus/ })
    expect(server.requests('GET directory').at(-1)!.params.get('q')).toBe('kra')
    fireEvent.click(found)
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Ben Okafor', 'Zoë Quiet', 'Lena Kraus']))
    await waitFor(() => expect(document.querySelector('.list-row.contact[data-selected] strong')?.textContent).toBe('Lena Kraus'))
    const lena = document.querySelector('.list-row.contact[data-selected]')!
    expect(lena.querySelector('.place')?.textContent).toBe('Engineer · Example GmbH')
    expect(lena.querySelector('.date')?.textContent).toBe('Directory')

    fireEvent.contextMenu(lena, { clientX: 300, clientY: 200 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Save to contacts' }))
    await waitFor(() => expect(server.requests('POST contacts/save')).toHaveLength(1))
    expect(server.requests('POST contacts/save')[0].body).toEqual({ bookId: 'b2', addresses: ['lena@example.com'], name: 'Lena Kraus', organization: 'Example GmbH' })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved Lena Kraus to me@icloud.com'))
    expect(document.querySelector('.list-row.contact[data-selected] .date')?.textContent).toBe('Saved')
  })

  it('asks the directories nothing without one', async () => {
    const server = await start({}, [me], (server) => server.on('GET address-books', () => [icloud]))
    search('kra')
    await waitFor(() => expect(server.requests('GET messages').at(-1)?.params.get('q')).toBe('kra'))
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(server.requests('GET directory')).toEqual([])
  })
})

describe('blocking someone', () => {
  it('blocks from the menu, and Z takes it back', async () => {
    const server = await start()
    const hello = server.mail[0]
    let blocked: Record<string, unknown> = {}
    server.on('POST block', ({ body }) => ((blocked = { [body.address]: [] }), { blocked: true }))
    server.on('POST unblock', () => ((blocked = {}), {}))
    server.on('GET settings', () => ({ blocked }))
    server.on('GET every', ({ params }) => ({ messages: params.get('q') === 'from:anna@acme.example' ? [hello] : [], errors: [] }))
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    press('.')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Block' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Blocked Anna Schmidt; 1 message moved to Spam/))
    expect(server.requests('POST block')[0].body).toEqual({ address: 'anna@acme.example' })
    expect(server.requests('POST move').at(-1)!.body.to).toBe('spam')
    press('.')
    expect(menu().at(-1)).toBe('Unblock')
    fireEvent.keyDown(document.querySelector('.context-menu')!, { key: 'Escape' })

    press('z')
    await waitFor(() => expect(server.requests('POST unblock')).toHaveLength(1))
    await waitFor(() => expect(server.requests('POST restore')).toHaveLength(1))
    press('.')
    await waitFor(() => expect(menu().at(-1)).toBe('Block'))
  })

  it('lists them where their mail puts them after Z', async () => {
    let blocked: Record<string, unknown> = {}
    let back = true
    const listed = () => (back ? people : [people[1], people[2], people[0]])
    const server = await start({}, [me], (s) => s.on('GET people', () => listed()))
    const told = () => emit({ type: 'people' })
    server.on('POST block', ({ body }) => ((blocked = { [body.address]: [] }), (back = false), told(), { blocked: true }))
    server.on('POST unblock', () => ((blocked = {}), told(), {}))
    server.on('GET settings', () => ({ blocked }))
    server.on('GET every', ({ params }) => ({ messages: params.get('q') === 'from:anna@acme.example' ? [server.mail[0]] : [], errors: [] }))
    server.on('POST restore', () => ((back = true), { restored: [] }))
    await openContacts()
    press('.')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Block' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Blocked Anna Schmidt/))
    press('z')
    await waitFor(() => expect(server.requests('POST restore')).toHaveLength(1))
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Ben Okafor', 'Zoë Quiet']))
  })
})

describe('blocking someone in another window', () => {
  it('shows them blocked here once the server tells', async () => {
    const server = await start()
    let blocked: Record<string, unknown> = {}
    server.on('GET settings', () => ({ blocked }))
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    press('.')
    expect(menu().at(-1)).toBe('Block')
    fireEvent.keyDown(document.querySelector('.context-menu')!, { key: 'Escape' })
    blocked = { 'anna@acme.example': [] }
    act(() => emit({ type: 'people' }))
    await waitFor(() => expect(server.requests('GET settings').length).toBeGreaterThan(1))
    press('.')
    await waitFor(() => expect(menu().at(-1)).toBe('Unblock'))
  })

  it('unblocks them by name, and Z blocks them again', async () => {
    const server = await start()
    server.on('GET settings', () => ({ blocked: { 'anna@acme.example': [] } }))
    server.on('POST unblock', () => ({}))
    server.on('POST block', () => ({ blocked: true }))
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    act(() => emit({ type: 'people' }))
    await waitFor(() => expect(server.requests('GET settings').length).toBeGreaterThan(1))
    press('.')
    await waitFor(() => expect(menu().at(-1)).toBe('Unblock'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unblock' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Anna Schmidt is no longer blocked'))
    press('z')
    await waitFor(() => expect(server.requests('POST block')).toHaveLength(1))
  })
})

describe('blocking someone with more mail than a page holds', () => {
  it('moves what is on every page of it to Spam', async () => {
    const server = await start()
    const hello = server.mail[0]
    const later = { ...hello, id: 'later', subject: 'Later' }
    server.on('POST block', () => ({ blocked: true }))
    server.on('GET settings', () => ({ blocked: {} }))
    server.on('GET every', ({ params }) => ({ messages: params.get('q') === 'from:anna@acme.example' ? [hello, later] : [], errors: [] }))
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    press('.')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Block' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Blocked Anna Schmidt; 2 messages moved to Spam/))
    expect(server.requests('POST move').at(-1)!.body.items).toHaveLength(2)
  })
})

describe('turning Calendar and People off', () => {
  it('takes them out of the rail until the palette turns them on', async () => {
    const server = await start({ calendar: false, people: false })
    const sidebar = () => [...document.querySelectorAll('.section-rail-label')].map((n) => n.textContent)
    expect(sidebar()).not.toContain('People')
    expect(sidebar()).not.toContain('Calendar')
    press('g')
    press('p')
    expect(firstShown('.contacts')).toBeNull()
    press('k', { metaKey: true })
    expect(screen.getByText('Turn on People')).toBeTruthy()
    expect(screen.getByText('Turn on Calendar')).toBeTruthy()

    fireEvent.click(screen.getByText('Turn on People'))
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toEqual({ people: true }))
    await waitFor(() => expect(sidebar()).toContain('People'))
  })
})

describe('who wrote last, and the order', () => {
  const now = new Date()
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString()
  const list = [
    contact({ address: 'anna@acme.example', name: 'Anna Schmidt', addresses: ['anna@posteo.example'], saved: true, count: 3, fromYou: 1, fromThem: 2, last: ago(0), lastFrom: 'them', unanswered: true }),
    contact({ address: 'ben@gmail.com', name: 'Ben Okafor', count: 2, fromYou: 1, fromThem: 1, last: ago(3), lastFrom: 'you' }),
    contact({ address: 'zoe@quiet.example', name: 'Zoë Quiet', saved: true }),
  ]

  it('marks whom you owe an answer', async () => {
    await start({}, [me], () => {}, list)
    fireEvent.click(screen.getByRole('button', { name: /^People/ }))
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt', 'Ben Okafor', 'Zoë Quiet']))
    const [a, b] = document.querySelectorAll('.list-row.contact')
    expect(a).toHaveClass('unread')
    expect(a.querySelector('.date')).toHaveClass('contact-waits')
    expect(a.querySelector('.contact-more-addresses')!.textContent).toBe('+1')
    expect(a.querySelector('.contact-saved')).toBeTruthy()
    expect(b.querySelector('.date')!.getAttribute('title')).toMatch(/^You wrote last · /)
    expect([...document.querySelectorAll('.contacts-band')].map((h) => h.textContent)).toEqual(['Today', 'This week', 'No mail yet'])
    expect(screen.getByRole('navigation', { name: 'People' }).querySelector('.item:nth-child(2)')!.textContent).toBe('Unanswered1')
  })

  it('shows who waits as their mail comes in', async () => {
    const waiting = mail({ subject: 'Lunch?', messageId: '<lunch@test>', from: anna, to: [self], date: ago(0) })
    let arrived = false
    await start({}, [me], (s) => {
      s.on('GET people', () => (arrived ? list : list.map((c) => ({ ...c, unanswered: false }))))
      s.on('GET person', ({ params }) => ({ ...info(list.find((c) => c.address === params.get('address'))!), unanswered: arrived && params.get('address') === anna.address ? waiting : null }))
    }, list)
    fireEvent.click(screen.getByRole('button', { name: /^People/ }))
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    const unanswered = () => screen.getByRole('navigation', { name: 'People' }).querySelector('.item:nth-child(2)')!.textContent
    expect(unanswered()).toBe('Unanswered')
    arrived = true
    act(() => emit({ type: 'mail', accountId: 'a1' }))
    await waitFor(() => expect(unanswered()).toBe('Unanswered1'))
    expect(await screen.findByRole('button', { name: /Done$/ })).toBeInTheDocument()
  })

  it('lists A to Z with ⇧O', async () => {
    const server = await start({}, [me], () => {}, list)
    fireEvent.click(screen.getByRole('button', { name: /^People/ }))
    await waitFor(() => expect(rows()).toHaveLength(3))
    press('O', { shiftKey: true })
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toEqual({ peopleOrder: 'name' }))
    await waitFor(() => expect([...document.querySelectorAll('.contacts-band')].map((h) => h.textContent)).toEqual(['A', 'B', 'Z']))
    fireEvent.click(screen.getByRole('button', { name: 'Recent' }))
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toEqual({ peopleOrder: 'recent' }))
  })

  it('shows those waiting for an answer alone', async () => {
    const waiting = mail({ subject: 'Lunch?', messageId: '<lunch@test>', from: anna, to: [self], date: ago(0) })
    const server = await start({}, [me], (s) => {
      s.on('GET person', ({ params }) => ({ ...info(list.find((c) => c.address === params.get('address'))!), unanswered: params.get('address') === anna.address ? waiting : null }))
      s.on('POST no-answer', () => ({}))
    }, list)
    fireEvent.click(screen.getByRole('button', { name: /^People/ }))
    await waitFor(() => expect(rows()).toHaveLength(3))
    press('2', { metaKey: true, shiftKey: true, code: 'Digit2' })
    await waitFor(() => expect(rows()).toEqual(['Anna Schmidt']))
    expect(document.querySelector('.section-head-heading')?.textContent).toBe('Unanswered 1 person')
    fireEvent.click(await screen.findByRole('button', { name: /Done$/ }))
    await waitFor(() => expect(server.requests('POST no-answer')[0]?.body).toEqual({ accountId: waiting.accountId, messageId: '<lunch@test>', value: true }))
    expect(server.requests('POST move')).toHaveLength(0)
  })

  it('picks several with X and ⇧J', async () => {
    await start({}, [me], () => {}, list)
    fireEvent.click(screen.getByRole('button', { name: /^People/ }))
    await waitFor(() => expect(rows()).toHaveLength(3))
    press('x')
    press('J', { shiftKey: true })
    await waitFor(() => expect(document.querySelector('.people-picked h2')?.textContent).toBe('2 people'))
    expect([...document.querySelectorAll('.list-row.contact[data-checked]')]).toHaveLength(2)
    press('c')
    await waitFor(() => expect([...document.querySelectorAll('.composer .recipient')].map((c) => c.getAttribute('title'))).toEqual(['anna@acme.example', 'ben@gmail.com']))
  })

  it('searches every address of those picked, from the button as with the key', async () => {
    const server = await start({}, [me], () => {}, list)
    fireEvent.click(screen.getByRole('button', { name: /^People/ }))
    await waitFor(() => expect(rows()).toHaveLength(3))
    press('x')
    press('J', { shiftKey: true })
    fireEvent.click(await screen.findByRole('button', { name: /All mail with them/ }))
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('with:anna@acme.example OR with:anna@posteo.example OR with:ben@gmail.com'))
  })

  it('lets go of those picked with Esc', async () => {
    await start({}, [me], () => {}, list)
    fireEvent.click(screen.getByRole('button', { name: /^People/ }))
    await waitFor(() => expect(rows()).toHaveLength(3))
    press('a', { metaKey: true })
    await waitFor(() => expect(document.querySelector('.people-picked h2')?.textContent).toBe('3 people'))
    press('Escape')
    await waitFor(() => expect(document.querySelector('.people-picked')).toBeNull())
    expect(document.querySelectorAll('.list-row.contact[data-checked]')).toHaveLength(0)
  })
})

describe('a group shown alone', () => {
  const board: ContactGroup = {
    id: 'contactGroups/board',
    place: { account: 'a1' },
    name: 'Board',
    where: 'me@work.example',
    members: [
      { name: 'Anna Schmidt', address: 'anna@acme.example' },
      { name: 'Treasurer', address: 'treasurer@club.example' },
    ],
  }

  it('edits a group with ⇧G, ⌫, R and its menu', async () => {
    const work = { ...account('a1', 'me@work.example'), kind: 'google' as const }
    let groups = [board]
    const server = await start({}, [work], (s) => {
      s.on('GET groups', () => groups)
      s.on('POST groups/members', () => ({ changed: true }))
      s.on('PATCH groups', () => ({ changed: true }))
      s.on('DELETE groups', () => ((groups = []), { changed: true }))
    })
    await openContacts()
    fireEvent.click(within(screen.getByRole('navigation', { name: 'People' })).getByRole('button', { name: /^Board/ }))
    await waitFor(() => expect(document.querySelector('.section-head-heading')?.textContent).toBe('Board 2 people'))
    expect(rows()).toEqual(['Anna Schmidt', 'Treasurer'])

    press('G', { shiftKey: true })
    const field = await screen.findByPlaceholderText('Add people to Board…')
    await userEvent.type(field, 'ben{Enter}')
    await waitFor(() => expect(server.requests('POST groups/members')[0]?.body).toEqual({ place: { account: 'a1' }, id: 'contactGroups/board', add: { address: 'ben@gmail.com', name: 'Ben Okafor' } }))

    press('Backspace')
    await waitFor(() => expect(server.requests('POST groups/members')[1]?.body).toEqual({ place: { account: 'a1' }, id: 'contactGroups/board', remove: 'anna@acme.example' }))

    press('r')
    const renaming = await screen.findByPlaceholderText('New name for Board…')
    expect(renaming).toHaveValue('Board')
    await userEvent.clear(renaming)
    await userEvent.type(renaming, 'Trustees{Enter}')
    await waitFor(() => expect(server.requests('PATCH groups')[0]?.body).toEqual({ place: { account: 'a1' }, id: 'contactGroups/board', name: 'Trustees' }))

    fireEvent.click(screen.getByRole('button', { name: 'More for Board' }))
    const menu = screen.getByRole('menu')
    expect([...menu.querySelectorAll('[role=menuitem]')].map((b) => b.textContent)).toEqual(['Write a messageC', 'Add people…⇧G', 'Rename…R', 'Delete…'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete…' }))
    expect(screen.getByText('Delete Board?')).toBeTruthy()
    expect(screen.getByText('Its people stay among your contacts.')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Keep/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Delete Board/ }))
    await waitFor(() => expect(server.requests('DELETE groups')[0]?.body).toEqual({ place: { account: 'a1' }, id: 'contactGroups/board' }))
    await waitFor(() => expect(document.querySelector('.section-head-heading')?.textContent).toBe('People 3 people'))
  }, 20000)

  it('shows rebound keys in its menu and in People’s commands', async () => {
    const work = { ...account('a1', 'me@work.example'), kind: 'google' as const }
    await start({ keys: { 'people-new': ['N'], 'people-group': ['⇧A'], 'people-rename': ['⇧R'] } }, [work], (s) => s.on('GET groups', () => [board]))
    await openContacts()
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'add anna')
    expect([...document.querySelectorAll('.palette-item')].find((o) => o.textContent?.startsWith('Add Anna Schmidt to group…'))?.textContent).toBe('Add Anna Schmidt to group…People⇧A')
    press('Escape')
    fireEvent.click(within(screen.getByRole('navigation', { name: 'People' })).getByRole('button', { name: /^Board/ }))
    await waitFor(() => expect(document.querySelector('.section-head-heading')?.textContent).toBe('Board 2 people'))
    fireEvent.click(screen.getByRole('button', { name: 'More for Board' }))
    expect([...screen.getByRole('menu').querySelectorAll('[role=menuitem]')].map((b) => b.textContent)).toEqual(['Write a messageN', 'Add people…⇧A', 'Rename…⇧R', 'Delete…'])
  })

  it('renames a group to no name another group has', async () => {
    const work = { ...account('a1', 'me@work.example'), kind: 'google' as const }
    const club: ContactGroup = { ...board, id: 'contactGroups/club', name: 'Book club', members: [] }
    const server = await start({}, [work], (s) => {
      s.on('GET groups', () => [board, club])
      s.on('PATCH groups', () => ({ changed: true }))
    })
    await openContacts()
    fireEvent.click(within(screen.getByRole('navigation', { name: 'People' })).getByRole('button', { name: /^Board/ }))
    await waitFor(() => expect(document.querySelector('.section-head-heading')?.textContent).toBe('Board 2 people'))
    press('r')
    const field = await screen.findByPlaceholderText('New name for Board…')
    await userEvent.type(field, 'book CLUB')
    expect(document.querySelector('.palette')?.textContent).not.toMatch(/Rename to/)
    await userEvent.clear(field)
    await userEvent.type(field, 'BOARD{Enter}')
    await waitFor(() => expect(server.requests('PATCH groups')[0]?.body).toEqual({ place: { account: 'a1' }, id: 'contactGroups/board', name: 'BOARD' }))

    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'new group{Enter}')
    await userEvent.type(await screen.findByPlaceholderText('Name of the new group…'), 'Book Club')
    expect(document.querySelector('.palette')?.textContent).not.toMatch(/New group/)
  })

  it('opens its menu at the pointer from a right-click', async () => {
    const work = { ...account('a1', 'me@work.example'), kind: 'google' as const }
    await start({}, [work], (s) => s.on('GET groups', () => [board]))
    await openContacts()
    const item = await within(screen.getByRole('navigation', { name: 'People' })).findByRole('button', { name: /^Board/ })
    fireEvent.contextMenu(item, { clientX: 40, clientY: 300 })
    const menu = screen.getByRole('menu')
    expect([menu.style.left, menu.style.top]).toEqual(['40px', '300px'])
    expect([...menu.querySelectorAll('[role=menuitem]')].map((b) => b.textContent)).toEqual(['Write a message', 'Add people…', 'Rename…', 'Delete…'])
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Rename…' }))
    expect(await screen.findByPlaceholderText('New name for Board…')).toBeTruthy()
  })
})

describe('copies kept in sync', () => {
  it('names every account a contact is kept in sync in', async () => {
    let synced = ['me@northwind.test']
    const server = await start({}, [me], (s) => {
      s.on('GET person', ({ params }) => ({ ...info(people.find((c) => c.address === params.get('address'))!), savedIn: 'me@gmail.com', syncedWith: synced }))
      s.on('POST contacts/unlink', () => ((synced = []), {}))
    })
    await openContacts()
    const line = () => panel()!.querySelector('.person-saved-in')
    await waitFor(() => expect(line()?.textContent).toBe('Saved in me@gmail.com and me@northwind.testStop syncing'))
    expect(line()!.querySelector('svg')).toHaveClass('lucide-refresh-cw')
    fireEvent.click(within(line() as HTMLElement).getByRole('button', { name: 'Stop syncing' }))
    await waitFor(() => expect(server.requests('POST contacts/unlink')).toHaveLength(1))
    expect(server.requests('POST contacts/unlink')[0].body).toEqual({ address: 'anna@acme.example' })
    expect(await screen.findByText('Anna Schmidt’s copies are no longer kept in sync')).toBeInTheDocument()
    act(() => emit({ type: 'people' }))
    await waitFor(() => expect(line()?.textContent).toBe('Saved in me@gmail.com'))
    expect(line()!.querySelector('svg')).toHaveClass('lucide-bookmark')
  })
})

describe('editing a contact', () => {
  it('says why E can’t edit someone not saved', async () => {
    await start()
    await openContacts()
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    await waitFor(() => expect(panel()).toBeTruthy())
    press('e')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Save Anna Schmidt to contacts to edit them.'))
  })

  it('opens with E for a saved contact', async () => {
    const details = { phones: [{ kind: 'mobile' as const, value: '+49 170 1' }], places: [], birthday: null, websites: [], notes: '' }
    const server = await start({}, [me], (s) => {
      s.on('GET person', ({ params }) => ({ ...info(people.find((c) => c.address === params.get('address'))!), savedIn: 'me@gmail.com', addresses: ['zoe@home.example'], labels: { 'zoe@home.example': 'Privat' }, details }))
      s.on('PATCH contacts', () => ({ changed: true }))
    })
    await openContacts()
    press('j')
    press('j')
    await waitFor(() => expect(shown()).toBe('Zoë Quiet'))
    await waitFor(() => expect(panel()!.querySelector('.person-saved-in')?.textContent).toBe('Saved in me@gmail.com'))
    press('e')
    const name = await screen.findByRole('textbox', { name: 'Name' })
    expect([...document.querySelectorAll('.contact-edit-addresses li > span:first-child')].map((s) => s.textContent)).toEqual(['zoe@quiet.example', 'zoe@home.example'])
    fireEvent.change(name, { target: { value: 'Zoë Quinn' } })
    fireEvent.click(screen.getByRole('button', { name: 'Make zoe@home.example the main address' }))
    expect((screen.getByRole('textbox', { name: 'Label of zoe@home.example' }) as HTMLInputElement).value).toBe('Privat')
    fireEvent.change(screen.getByRole('textbox', { name: 'Label of zoe@quiet.example' }), { target: { value: ' Arbeit ' } })
    expect((screen.getByRole('textbox', { name: 'Phone number' }) as HTMLInputElement).value).toBe('+49 170 1')
    fireEvent.click(screen.getByRole('button', { name: 'Add a number' }))
    expect(document.activeElement).toBe(screen.getAllByRole('textbox', { name: 'Phone number' })[1])
    fireEvent.change(document.activeElement!, { target: { value: 'no number' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Day' }), { target: { value: '29' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Month' }), { target: { value: '2' } })
    fireEvent.keyDown(name, { key: 'Enter', metaKey: true })
    expect(await screen.findByText('no number isn’t a phone number.')).toBeTruthy()
    expect(server.requests('PATCH contacts')).toEqual([])
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Phone number' })[1], { target: { value: '030 1234' } })
    fireEvent.change(screen.getAllByRole('combobox', { name: 'Kind' })[1], { target: { value: 'work' } })
    fireEvent.keyDown(name, { key: 'Enter', metaKey: true })
    await waitFor(() =>
      expect(server.requests('PATCH contacts')[0]?.body).toEqual({
        address: 'zoe@quiet.example',
        name: 'Zoë Quinn',
        organization: '',
        title: '',
        addresses: ['zoe@home.example', 'zoe@quiet.example'],
        labels: { 'zoe@home.example': 'Privat', 'zoe@quiet.example': 'Arbeit' },
        details: { ...details, phones: [...details.phones, { kind: 'work', value: '030 1234' }], birthday: '--02-29' },
      }),
    )
    await waitFor(() => expect(document.querySelector('.contact-edit')).toBeNull())
  })
})

describe('deleting a contact', () => {
  const work = { ...account('a3', 'me@gmail.com'), kind: 'google' as const }
  const zoe = () => document.querySelectorAll('.list-row.contact')[2]
  const startSaved = (syncedWith: string[] = []) =>
    start({}, [work], (s) => {
      s.on('GET person', ({ params }) => {
        const person = people.find((c) => c.address === params.get('address'))!
        return { ...info(person), ...(person.saved && { savedIn: 'me@gmail.com', syncedWith }) }
      })
      s.on('DELETE contacts', () => ({ id: 'd1' }))
      s.on('POST contacts/undelete', () => ({}))
    })
  async function askToDelete() {
    await openContacts()
    fireEvent.click(zoe())
    await waitFor(() => expect(panel()?.querySelector('.person-saved-in')).toBeTruthy())
    fireEvent.contextMenu(zoe(), { clientX: 300, clientY: 200 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete contact…' }))
    return screen.findByRole('alertdialog', { name: 'Delete Zoë Quiet?' })
  }

  it('asks first, naming every place it goes from, and Z puts it back', async () => {
    const server = await startSaved(['me@northwind.test'])
    const dialog = await askToDelete()
    expect(dialog).toHaveTextContent('The contact is deleted from me@gmail.com and me@northwind.test.')
    expect(server.requests('DELETE contacts')).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: /^Delete contact/ }))
    expect(await screen.findByText('Deleted Zoë Quiet')).toBeInTheDocument()
    expect(server.requests('DELETE contacts')[0].body).toEqual({ address: 'zoe@quiet.example' })
    press('z')
    await waitFor(() => expect(server.requests('POST contacts/undelete')[0]?.body).toEqual({ id: 'd1' }))
    expect(await screen.findByText('Undone')).toBeInTheDocument()
  })

  it('is in ⌘K for a saved contact alone', async () => {
    await startSaved()
    await openContacts()
    const offered = async () => {
      fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
      fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'from contacts' } })
      const labels = [...document.querySelectorAll('.palette-item')].map((i) => i.textContent)
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
      return labels.some((l) => l?.includes('from contacts…'))
    }
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    expect(await offered()).toBe(false)
    fireEvent.click(zoe())
    await waitFor(() => expect(panel()?.querySelector('.person-saved-in')).toBeTruthy())
    expect(await offered()).toBe(true)
  })

  it('says why it was refused', async () => {
    const server = await startSaved()
    server.on('DELETE contacts', () => {
      throw new Error('iCloud is read-only.')
    })
    fireEvent.click(within(await askToDelete()).getByRole('button', { name: /^Delete contact/ }))
    expect(await screen.findByText('iCloud is read-only.')).toBeInTheDocument()
  })

  it('asks the account for the permission it lacks', async () => {
    const server = await startSaved()
    server.on('DELETE contacts', () => {
      throw Object.assign(new Error('Google hasn’t allowed Dispatch to add to this account’s contacts.'), { access: 'google', permission: 'save-contacts', accountId: 'a3' })
    })
    fireEvent.click(within(await askToDelete()).getByRole('button', { name: /^Delete contact/ }))
    expect(await screen.findByRole('button', { name: 'Sign in to Google again' })).toBeInTheDocument()
  })
})

describe('finding a contact by what is written differently', () => {
  it('folds ß and ss, ø and o, and ae and ä alike', () => {
    const named = (name: string, address: string) => ({ ...people[0], name, address, organization: null, domain: null })
    const list = [named('Jürgen Müller', 'jm@x.de'), named('Søren Strauß', 'ss@x.dk')]
    expect(filterContacts(list, 'mueller').map((c) => c.address)).toEqual(['jm@x.de'])
    expect(filterContacts(list, 'soren strauss').map((c) => c.address)).toEqual(['ss@x.dk'])
  })
})

describe('People by birthday', () => {
  it('lists those with a birthday, the next first', () => {
    const now = new Date(2026, 4, 17, 9)
    const list = [
      { ...people[0], birthday: '1990-05-18' },
      { ...people[1], birthday: null },
      { ...people[2], birthday: '--05-17' },
      { ...people[0], address: 'jan@x.de', birthday: '--01-02' },
    ]
    expect(byNextBirthday(list, now).map((c) => c.address)).toEqual(['zoe@quiet.example', 'anna@acme.example', 'jan@x.de'])
  })
})

describe('finding a contact', () => {
  it('takes every word, in any of the name, address and organisation', () => {
    expect(filterContacts(people, 'anna acme').map((c) => c.address)).toEqual(['anna@acme.example'])
    expect(filterContacts(people, ' ').length).toBe(3)
    expect(filterContacts(people, 'quiet zoë').map((c) => c.name)).toEqual(['Zoë Quiet'])
    expect(filterContacts(people, 'anna gmail')).toEqual([])
  })

  it('reads with: as the person, and finds no one for a term people lack', () => {
    expect(filterContacts(people, 'with:anna').map((c) => c.address)).toEqual(['anna@acme.example'])
    expect(filterContacts(people, 'from:anna')).toEqual([])
    expect(filterContacts(people, '-anna').length).toBe(2)
  })
})
