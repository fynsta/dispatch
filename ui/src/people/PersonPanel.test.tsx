import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { recipientsIn } from '../../../test/recipients'
import { account, day, FakeServer, mail } from '../../../test/fake-backend'
import { firstShown } from '../../../test/app'
import { App } from '../App'
import { PersonPanel } from './PersonPanel'
import { theirTime } from '../dates'
import { clock } from '../times'
import { DEFAULT_KEYMAP, Keys, keymapOf } from '../keys'
import type { PersonInfo } from '../../../server/api/people.js'
import type { Summary } from '../../../server/api/mail.js'

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
const lea = { name: 'Lea Brandt', address: 'lea@brandt.example' }
const self = { name: 'Me', address: 'me@example.com' }

// Anna's plan, to Ben too, which Ben answered, copying Lea; and an older conversation with Anna, with a file.
const plan = [
  mail({ subject: 'The plan', messageId: '<plan-1@test>', from: anna, to: [self, ben], seen: true, date: day(10) }),
  mail({ subject: 'Re: The plan', messageId: '<plan-2@test>', parents: ['<plan-1@test>'], from: ben, to: [anna, self], seen: true, date: day(11) }),
]
const older = mail({ folder: 'Archive', subject: 'Offsite', messageId: '<offsite@test>', from: anna, snippet: 'Works for me', seen: false, date: day(2) })
const sent = mail({ folder: 'Sent', subject: 'Re: Offsite', messageId: '<offsite-2@test>', parents: ['<offsite@test>'], from: self, to: [anna], date: day(3) })

const conversation = (latest: Summary, ids: string[]) => ({ latest, count: 1, threadId: null, ids })
/** What /api/person says of Anna: this conversation, the older one, and a file. */
const annaInfo: PersonInfo = {
  address: 'anna@example.com',
  name: 'Anna Schmidt',
  addresses: ['anna@schmidt.example'],
  labels: {},
  used: [
    { address: 'anna@example.com', last: day(10) },
    { address: 'anna@schmidt.example', last: null },
  ],
  unanswered: null,
  meetings: { coming: [], past: [] },
  organization: 'Acme GmbH',
  title: 'Product Lead',
  department: null,
  saved: true,
  savedIn: 'me@gmail.com',
  syncedWith: [],
  mailIn: [],
  copyTo: [],
  details: null,
  domain: 'example.com',
  bulk: false,
  count: 42,
  since: '2024-03-01T10:00:00.000Z',
  fromThem: { count: 30, last: day(10) },
  fromYou: { count: 12, last: day(3) },
  conversations: [conversation(plan[1], ['<plan-1@test>', '<plan-2@test>']), conversation(sent, ['<offsite@test>', '<offsite-2@test>'])],
  files: [
    // The reader shows the open conversation's files already.
    { name: 'numbers.xlsx', size: 2048, type: 'application/vnd.ms-excel', date: day(10), fromYou: false, message: plan[0] },
    { name: 'plan.pdf', size: 4096, type: 'application/pdf', date: day(2), fromYou: false, message: older },
  ],
  whereabouts: { zone: 'America/New_York', by: 'mail' },
  syncing: false,
}
/** All mail with Anna, from both her addresses. */
const annaMail = 'with:anna@example.com OR with:anna@schmidt.example'
const nobody = (address: string): PersonInfo => ({
  ...annaInfo,
  address,
  name: '',
  addresses: [],
  organization: null,
  title: null,
  conversations: [],
  files: [],
  count: 1,
  fromYou: { count: 0, last: null },
})

describe('a group address in the panel', () => {
  const team = { name: 'Team', address: 'team@example.com' }
  const show = (group: PersonInfo['group']) => {
    const onSearch = vi.fn()
    render(
      <PersonPanel
        person={team}
        people={[team]}
        info={{ ...nobody('team@example.com'), name: 'Team', whereabouts: { zone: 'Europe/Athens', by: 'mail' }, domain: 'example.com', group }}
        rows={[]}
        accounts={[me]}
        isOwn={(p) => p.address === self.address}
        selected={null}
        over={false}
        always={false}
        onPerson={vi.fn()}
        onWrite={vi.fn()}
        onSearch={onSearch}
        onOpen={vi.fn()}
        onCopy={vi.fn()}
      />,
    )
    return onSearch
  }

  it('says what a group is and lists who is in it', () => {
    const onSearch = show({ kind: 'directory', size: 3, members: [anna, ben], you: true })
    const aside = panel()!
    expect(within(aside).getByText('Group · 3 people')).toBeInTheDocument()
    expect(within(aside).getByText('You’re in it')).toBeInTheDocument()
    expect([...aside.querySelectorAll('.entry.member .title')].map((e) => e.textContent)).toEqual(['Anna Schmidt', 'Ben Okafor'])
    expect(within(aside).getByText('and 1 more')).toBeInTheDocument()
    // A group lives in no time zone and works nowhere.
    expect(aside.querySelector('.org')).toBeNull()
    expect(within(aside).queryByText(/local time|there/)).toBeNull()
    fireEvent.click(within(aside).getByText('Ben Okafor'))
    expect(onSearch).toHaveBeenCalledWith('with:ben@example.com')
  })

  it('offers to ask the admin to show a Microsoft group', () => {
    show({ kind: 'microsoft365', size: null, members: null, you: null, allow: me.id })
    expect(panel()!.querySelector('.allow-access')).not.toBeNull()
  })

  it('says who can let Dispatch see who is in a Microsoft group', () => {
    show({ kind: 'microsoft365', size: null, members: null, you: null })
    expect(panel()!.querySelector('.allow-access')).toBeNull()
    expect(within(panel()!).getByText('Microsoft 365 group')).toBeInTheDocument()
    expect(within(panel()!).getByText('Who is in it, only your organisation’s admin can let Dispatch see')).toBeInTheDocument()
    expect(panel()!.querySelector('.entry.member')).toBeNull()
  })
})

describe('the panel’s buttons', () => {
  const doctor = { name: 'Dr. Anna Müller', address: 'anna@mueller.example' }
  const show = (keys = DEFAULT_KEYMAP) =>
    render(
      <Keys.Provider value={keys}>
        <PersonPanel
          person={doctor}
          people={[doctor]}
          info={{ ...nobody(doctor.address), name: doctor.name }}
          rows={[]}
          accounts={[me]}
          isOwn={() => false}
          selected={null}
          over={false}
          onPerson={vi.fn()}
          onWrite={vi.fn()}
          onSearch={vi.fn()}
          onOpen={vi.fn()}
          onCopy={vi.fn()}
        />
      </Keys.Provider>,
    )

  it('call them by their first name, not their title', () => {
    show()
    expect(screen.getByRole('button', { name: /Write/ })).toHaveAttribute('title', expect.stringMatching(/^Write to Anna/))
  })

  it('show the keys as the keymap has them', () => {
    show(keymapOf({ compose: ['W'], search: ['F'] }))
    expect(screen.getByRole('button', { name: /Write/ }).getAttribute('title')).toMatch(/\sW$/)
    expect(screen.getByRole('button', { name: /All mail/ }).getAttribute('title')).toMatch(/\sF$/)
  })
})

async function start({ room = true, settings = {}, more = [] as Summary[] } = {}) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(room ? 1200 : 700)
  const server = new FakeServer({ accounts: [me], mail: [...plan, older, sent, ...more] })
  server.on('GET person', ({ params }) => (params.get('address') === 'anna@example.com' ? annaInfo : nobody(params.get('address')!)))
  server.on('GET settings', () => settings)
  // Only the message itself says whom it was copied to.
  server.bodies.set('<plan-2@test>', { cc: [lea] })
  server.install()
  render(<App />)
  await waitFor(() => expect(firstShown('.list-row')).toBeTruthy())
  return server
}

const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const panel = () => document.querySelector<HTMLElement>('aside.person')
const shown = () => panel()?.querySelector('h2')?.textContent
const marked = () => panel()?.querySelector('[data-selected] .title')?.textContent
/** Opens the conversation about the plan, at its newest message, Ben's. */
async function readPlan() {
  press('Enter')
  await waitFor(() => expect(document.querySelector('.reader')).toBeTruthy())
}

afterEach(() => vi.restoreAllMocks())

describe('the person panel', () => {
  it('shows who the open message is from', async () => {
    const server = await start()
    await readPlan()
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    expect(server.requests('GET person').at(-1)!.params.get('address')).toBe('ben@example.com')

    // Anna's, once the next person is picked: everything /api/person knows, but the conversation that is open.
    press('[')
    await waitFor(() => expect(within(panel()!).getByText('Product Lead · Acme GmbH')).toBeTruthy())
    const aside = within(panel()!)
    expect(shown()).toBe('Anna Schmidt')
    expect(panel()!.querySelector('.person-head .address')!.textContent).toBe('anna@example.com')
    // Each of her addresses, the one last used first, with when.
    expect([...panel()!.querySelectorAll('.person-lines button')].map((b) => b.textContent)).toEqual([expect.stringMatching(/^anna@example\.comused /), 'anna@schmidt.example'])
    expect(aside.getByRole('button', { name: 'anna@schmidt.example' })).toHaveAttribute('title', 'Write to anna@schmidt.example')
    expect(panel()!.querySelector('.numbers')!.textContent).toMatch(/^42 messages since March 2024/)
    expect([...panel()!.querySelectorAll('.entry .title')].map((t) => t.textContent)).toEqual(['Re: Offsite', 'plan.pdf'])
    expect(panel()!.querySelector('.entry .gist')!.textContent).toBe('You: About message ' + sent.uid)
    expect(panel()!.querySelector('.their-time .event-zone-name')!.textContent).toMatch(/^\d?\d:\d\d( [AP]M)?( tomorrow| yesterday)? for them$/)
    // Their mail gives their clock, not where it is: the tooltip names its offset, and says so.
    expect(panel()!.querySelector('.their-time .zone-pick')!.getAttribute('title')).toMatch(/^UTC−[45]\nBy when their mail was sent$/)
  })

  it('says what the clock says in their zone', () => {
    // 16:40 in Berlin, in summer time. The time reads as the app's clock does.
    const at = (h: number, m: number) => clock(new Date(2026, 0, 1, h, m))
    const now = new Date('2026-07-01T14:40:00Z')
    expect(theirTime('America/New_York', now)).toBe(at(10, 40))
    expect(theirTime('Asia/Kolkata', now)).toBe(at(20, 10))
    expect(theirTime('Europe/Paris', now)).toBeNull()
    expect(theirTime('Australia/Brisbane', new Date('2026-07-01T20:00:00Z'))).toBe(`${at(6, 0)} tomorrow`)
    // 01:30 on the 2nd in Berlin is still the 1st in California.
    expect(theirTime('America/Los_Angeles', new Date('2026-07-01T23:30:00Z'))).toBe(`${at(16, 30)} yesterday`)
    expect(theirTime('America/Los_Angeles', new Date('2026-07-01T20:30:00Z'))).toBe(at(13, 30))
  })

  it('goes through the people in the conversation', async () => {
    await start()
    await readPlan()
    await waitFor(() => expect([...panel()!.querySelectorAll('.people button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Anna Schmidt', 'Ben Okafor', 'Lea Brandt']))
    expect(shown()).toBe('Ben Okafor')
    press(']')
    expect(shown()).toBe('Lea Brandt')
    press(']')
    expect(shown()).toBe('Anna Schmidt')
    press('[')
    expect(shown()).toBe('Lea Brandt')
    // P goes to Anna's message, and the panel with it.
    press('p')
    await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
    fireEvent.click(within(panel()!).getByRole('button', { name: 'Ben Okafor' }))
    expect(shown()).toBe('Ben Okafor')
  })

  it('shows whoever’s picture is clicked in the conversation', async () => {
    await start()
    await readPlan()
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    press('o')
    const [annas] = document.querySelectorAll<HTMLElement>('.avatar-button')
    fireEvent.click(annas)
    expect(shown()).toBe('Anna Schmidt')
  })

  it('hides and shows with I', async () => {
    const server = await start()
    await readPlan()
    await waitFor(() => expect(panel()).toBeTruthy())
    press('i')
    expect(panel()).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ person: { hidden: true } })
    press('i')
    expect(panel()).toBeTruthy()
  })

  it('hides when its edge is dragged to the right and let go there', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(288)
    const server = await start()
    await readPlan()
    await waitFor(() => expect(panel()).toBeTruthy())
    const edge = screen.getByRole('separator', { name: 'Resize the person panel' })
    const hiding = () => document.querySelector('.beside')!.classList.contains('person-hiding')
    fireEvent.pointerDown(edge, { button: 0, clientX: 900 })
    fireEvent.pointerMove(edge, { clientX: 960 })
    expect(hiding()).toBe(false)
    fireEvent.pointerMove(edge, { clientX: 1100 })
    expect(hiding()).toBe(true)
    // Still held, it comes back.
    fireEvent.pointerMove(edge, { clientX: 940 })
    expect(hiding()).toBe(false)
    fireEvent.pointerMove(edge, { clientX: 1100 })
    fireEvent.pointerUp(edge)
    expect(panel()).toBeNull()
    expect(hiding()).toBe(false)
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ person: { hidden: true } })
    // I shows it again at the size it had.
    press('i')
    expect(panel()).toBeTruthy()
    expect(document.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--person-width')).toBe('288px')
  })

  it('stays hidden when it was hidden last time', async () => {
    await start({ settings: { person: { hidden: true } } })
    await readPlan()
    expect(panel()).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Show person panel' })).toBeTruthy()
  })

  it('shows over the conversation in a narrow window without being remembered', async () => {
    const server = await start({ room: false })
    await readPlan()
    // Not shown beside it, so the head offers to show it, not to hide it.
    expect(panel()).toBeNull()
    expect(screen.getByRole('button', { name: 'Show person panel' })).toBeTruthy()
    press('i')
    expect(panel()).toHaveClass('over')
    expect(screen.getAllByRole('button', { name: 'Hide person panel' })).toBeTruthy()
    press('Escape')
    expect(panel()).toBeNull()
    // Esc took the panel away, not the conversation.
    expect(document.querySelector('.reader')).toBeTruthy()
    press('i')
    press('i')
    expect(panel()).toBeNull()
    expect(server.requests('POST settings')).toEqual([])
  })

  it('takes the keys after ⇧I', async () => {
    await start()
    await readPlan()
    press('[')
    await waitFor(() => expect(panel()!.querySelectorAll('.entry')).toHaveLength(2))
    press('I', { shiftKey: true })
    expect(marked()).toBe('Re: Offsite')
    press('j')
    expect(marked()).toBe('plan.pdf')
    press('j')
    expect(marked()).toBe('plan.pdf')
    press('k')
    expect(marked()).toBe('Re: Offsite')
    press('Escape')
    expect(marked()).toBeUndefined()
    expect(document.querySelector('.reader')).toBeTruthy()
  })

  it('opens a conversation from the panel on its own, and goes back to the one read before', async () => {
    const server = await start()
    await readPlan()
    press('[')
    await waitFor(() => expect(panel()!.querySelectorAll('.entry')).toHaveLength(2))
    press('I', { shiftKey: true })
    press('Enter')
    // The conversation by its newest message, your answer in Sent.
    await waitFor(() => expect(document.querySelector('.reader h1')?.textContent).toBe('Re: Offsite'))
    expect(server.requests('GET messages').filter((r) => r.params.get('q'))).toEqual([])
    press('u')
    await waitFor(() => expect(document.querySelector('.reader h1')?.textContent).toBe('The plan'))
  })

  it('opens their message that waits for your answer from the line that says so', async () => {
    const lunch = mail({ subject: 'Lunch?', messageId: '<lunch@test>', from: anna, to: [self], date: day(12) })
    const server = await start()
    server.on('GET person', ({ params }) => (params.get('address') === 'anna@example.com' ? { ...annaInfo, unanswered: lunch } : nobody(params.get('address')!)))
    await readPlan()
    press('[')
    await waitFor(() => expect(panel()!.querySelector('.person-waits-open')?.textContent).toBe('Waiting for your answer'))
    fireEvent.click(panel()!.querySelector('.person-waits-open')!)
    await waitFor(() => expect(document.querySelector('.reader h1')?.textContent).toBe('Lunch?'))
    expect(server.requests('GET messages').filter((r) => r.params.get('q'))).toEqual([])
  })

  it('counts mail that began this month as this month’s', async () => {
    const server = await start()
    server.on('GET person', ({ params }) => (params.get('address') === 'anna@example.com' ? { ...annaInfo, count: 3, since: new Date().toISOString() } : nobody(params.get('address')!)))
    await readPlan()
    press('[')
    await waitFor(() => expect(panel()!.querySelector('.numbers')?.textContent).toBe('3 messages this month'))
  })

  it('marks their waiting message as needing no answer', async () => {
    const lunch = mail({ subject: 'Lunch?', messageId: '<lunch@test>', from: anna, to: [self], date: day(12) })
    const done = async (settings = {}) => {
      const server = await start({ settings })
      server.on('GET person', ({ params }) => (params.get('address') === 'anna@example.com' ? { ...annaInfo, unanswered: lunch } : nobody(params.get('address')!)))
      server.on('POST no-answer', () => ({}))
      await readPlan()
      press('[')
      await waitFor(() => expect(panel()!.querySelector('.person-done')).toBeTruthy())
      fireEvent.click(panel()!.querySelector('.person-done')!)
      return server
    }

    const kept = await done()
    await waitFor(() => expect(kept.requests('POST no-answer')[0]?.body).toEqual({ accountId: 'a1', messageId: '<lunch@test>', value: true }))
    expect(kept.requests('POST move')).toHaveLength(0)
    // Z takes the mark back.
    press('z')
    await waitFor(() => expect(kept.requests('POST no-answer')[1]?.body).toEqual({ accountId: 'a1', messageId: '<lunch@test>', value: false }))
    cleanup()

    const archived = await done({ answerDone: 'archive' })
    await waitFor(() => expect(archived.requests('POST move')[0]?.body).toMatchObject({ to: 'archive' }))
    expect(archived.requests('POST no-answer')).toHaveLength(0)
  }, 15000)

  it('takes their waiting message out of the list when done means Done', async () => {
    const lunch = mail({ subject: 'Lunch?', messageId: '<lunch@test>', from: anna, to: [self], date: day(1) })
    const server = await start({ settings: { answerDone: 'archive' }, more: [lunch] })
    server.on('GET person', ({ params }) => (params.get('address') === 'anna@example.com' ? { ...annaInfo, unanswered: lunch } : nobody(params.get('address')!)))
    await readPlan()
    press('[')
    await waitFor(() => expect(panel()!.querySelector('.person-done')).toBeTruthy())
    fireEvent.click(panel()!.querySelector('.person-done')!)
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    press('u')
    await new Promise((r) => setTimeout(r, 100))
    expect([...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)).toEqual(['The plan'])
  })

  it('writes to them with C in the panel, and from the palette', async () => {
    await start()
    await readPlan()
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    press('I', { shiftKey: true })
    press('c')
    await waitFor(() => expect(recipientsIn('To')).toBe('Ben Okafor <ben@example.com>'))
  })

  it('searches all mail with them', async () => {
    const server = await start()
    await readPlan()
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    fireEvent.click(within(panel()!).getAllByRole('button', { name: /All mail/ })[0])
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('with:ben@example.com'))
    expect(panel()).toBeNull()
  })

  it('names them with the label of the address shown', async () => {
    const server = await start()
    const labels = { 'anna@example.com': 'Studio', 'anna@schmidt.example': 'Privat' }
    server.on('GET person', ({ params }) => (params.get('address') === 'anna@example.com' ? { ...annaInfo, labels } : nobody(params.get('address')!)))
    await readPlan()
    press('[')
    await waitFor(() => expect(shown()).toBe('Anna Schmidt - Studio'))
    expect([...panel()!.querySelectorAll('.person-line-label')].map((e) => e.textContent)).toEqual([' · Studio', ' · Privat'])
  })

  describe('searches every address of theirs', () => {
    async function searchAnna(search: () => void) {
      const server = await start()
      await readPlan()
      press('[')
      await waitFor(() => expect(shown()).toBe('Anna Schmidt'))
      search()
      await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toMatch(/^with:anna@example\.com OR/))
      return server.requests('GET messages').at(-1)!.params.get('q')
    }

    it('from All mail above their conversations', async () => {
      expect(await searchAnna(() => fireEvent.click(panel()!.querySelector('h3 .link')!))).toBe(annaMail)
    })

    it('from All files', async () => {
      expect(await searchAnna(() => fireEvent.click(within(panel()!).getByRole('button', { name: 'All files' })))).toBe(`${annaMail} has:attachment`)
    })

    it('with / in the panel', async () => {
      expect(await searchAnna(() => (press('I', { shiftKey: true }), press('/')))).toBe(annaMail)
    })
  })
})

describe('the person panel beside the list', () => {
  it('shows the people of the selected conversation', async () => {
    const server = await start()
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    expect(document.querySelector('.reader')).toBeNull()
    expect(server.requests('GET person').at(-1)!.params.get('address')).toBe('ben@example.com')
    press(']')
    await waitFor(() => expect(within(panel()!).getByText('Product Lead · Acme GmbH')).toBeTruthy())
    // The selected conversation is left out of its conversations, as the open one is beside the reader.
    expect([...panel()!.querySelectorAll('.entry .title')].map((t) => t.textContent)).toEqual(['Re: Offsite', 'plan.pdf'])
    // Opened, the panel goes on beside it, with whoever the message read is from.
    press('Enter')
    await waitFor(() => expect(document.querySelector('.reader')).toBeTruthy())
    expect(shown()).toBe('Ben Okafor')
  })

  it('hides and shows with I beside a conversation', async () => {
    const server = await start()
    await waitFor(() => expect(panel()).toBeTruthy())
    press('i')
    expect(panel()).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ person: { hidden: true } })
    press('i')
    await waitFor(() => expect(shown()).toBe('Ben Okafor'))
    press('I', { shiftKey: true })
    press('c')
    await waitFor(() => expect(recipientsIn('To')).toBe('Ben Okafor <ben@example.com>'))
  })

  it('stays out of a narrow window’s list', async () => {
    await start({ room: false })
    expect(panel()).toBeNull()
    press('i')
    await waitFor(() => expect(panel()).toHaveClass('over'))
    expect(shown()).toBe('Ben Okafor')
    press('Escape')
    expect(panel()).toBeNull()
    expect(firstShown('.list-row')).toBeTruthy()
  })

  it('stays out of the list while mail opens beside it', async () => {
    await start({ settings: { appearance: { readingPane: 'right' } } })
    expect(document.querySelector('.beside.split')).toBeTruthy()
    expect(panel()).toBeNull()
  })
})
