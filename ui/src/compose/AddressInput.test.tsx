import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Contact, ContactGroup, DirectoryPerson, GroupAddress } from '../../../server/api/people.js'

type Module = typeof import('./AddressInput')

const people: Contact[] = [
  { name: 'Anna Schmidt', address: 'anna@example.com', weight: 5 },
  { name: 'Annabel Lee', address: 'annabel@example.org', weight: 9 },
  { name: 'Ben Anders', address: 'ben@example.com', weight: 3 },
  { name: '', address: 'hannah@example.net', weight: 1 },
  { name: 'Carla', address: 'carla@example.com', weight: 2 },
]

let module: Module
let fetch: ReturnType<typeof vi.fn>
const fetchesOf = (url: string) => fetch.mock.calls.filter(([asked]) => asked === url).length

// The directories answer whom they have for what was typed: none, unless a test gives them people; and there are no
// contact groups unless a test gives some.
function serve(list: Contact[] | Error, directory: DirectoryPerson[] = [], groups: ContactGroup[] = [], groupAddresses: GroupAddress[] = []) {
  fetch = vi.fn(async (url: string) => {
    if (url === '/api/groups') return { ok: true, status: 200, statusText: 'OK', json: async () => groups }
    if (url === '/api/group-addresses') return { ok: true, status: 200, statusText: 'OK', json: async () => groupAddresses }
    if (url.startsWith('/api/directory?q=')) {
      const q = decodeURIComponent(url.slice('/api/directory?q='.length)).toLowerCase()
      return { ok: true, status: 200, statusText: 'OK', json: async () => directory.filter((p) => p.name.toLowerCase().includes(q)) }
    }
    if (url !== '/api/contacts') throw new Error(`unexpected ${url}`)
    if (list instanceof Error) throw list
    return { ok: true, status: 200, statusText: 'OK', json: async () => list }
  })
  vi.stubGlobal('fetch', fetch)
}

/** The field with its value kept, as the composer keeps it. */
function setup(initial = '') {
  const changes: string[] = []
  const { AddressInput } = module
  function Field() {
    const [value, setValue] = useState(initial)
    return <AddressInput value={value} onChange={(v) => (setValue(v), changes.push(v))} />
  }
  const { container } = render(<Field />)
  const input = within(container).getByRole('textbox')
  // Each recipient shows as a chip with their name, or their address when they have none; what is typed after them stays in the field.
  const chips = () => [...container.querySelectorAll('.recipient')].map((c) => c.querySelector('.recipient-name')?.textContent)
  const options = () => screen.queryAllByRole('option').map((o) => o.textContent)
  const selected = () => screen.queryAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.textContent
  return { input, chips, container, options, selected, changes, user: userEvent.setup() }
}

const nameOf = (chip: Element | null | undefined) => chip?.querySelector('.recipient-name')?.textContent

/** The chip that has focus, by its name. */
const selectedChip = () => nameOf(document.activeElement?.closest('.recipient'))

/** To and Cc, each able to move a chip to the other, as the composer has them. */
function pair(to: string, cc: string) {
  const { AddressInput } = module
  function Fields() {
    const [values, setValues] = useState({ To: to, Cc: cc })
    const field = (label: 'To' | 'Cc', other: 'To' | 'Cc', place: 'above' | 'below') => (
      <div data-field={label}>
        <AddressInput
          label={label}
          value={values[label]}
          onChange={(v) => setValues((all) => ({ ...all, [label]: v }))}
          others={[{ label: other, place, value: values[other], onChange: (v) => setValues((all) => ({ ...all, [other]: v })) }]}
        />
      </div>
    )
    return (
      <>
        {field('To', 'Cc', 'below')}
        {field('Cc', 'To', 'above')}
      </>
    )
  }
  render(<Fields />)
  return { field: (label: string) => screen.getByRole('textbox', { name: label }), user: userEvent.setup() }
}

const chipsIn = (label: string) => [...document.querySelectorAll(`[data-field="${label}"] .recipient`)].map(nameOf)

beforeEach(async () => {
  serve(people)
  // The module keeps the people it fetched for ten minutes; each test starts without them.
  vi.resetModules()
  module = await import('./AddressInput')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AddressInput', () => {
  it('suggests nobody until something is typed', async () => {
    const { options } = setup()
    await act(async () => {})
    expect(fetchesOf('/api/contacts')).toBe(1)
    expect(options()).toEqual([])
  })

  it('suggests names and addresses that start with the text first, then names with a word that does, heaviest first', async () => {
    const { input, options, user } = setup()
    await user.type(input, 'an')
    expect(options()).toEqual(['Annabel Leeannabel@example.org', 'Anna Schmidtanna@example.com', 'Ben Andersben@example.com'])
  })

  it('suggests addresses that contain the text once it is three letters long', async () => {
    const { input, options, user } = setup()
    await user.type(input, 'ann')
    expect(options()).toEqual(['Annabel Leeannabel@example.org', 'Anna Schmidtanna@example.com', 'hannah@example.net'])
  })

  it('folds as search does: ß and ss, ø and o, and ae, oe, ue for ä, ö, ü', () => {
    const list = [
      { name: 'Jürgen Müller', address: 'jm@example.de', weight: 1 },
      { name: 'Søren Strauß', address: 'ss@example.dk', weight: 1 },
      { name: 'Miller Smith', address: 'ms@example.com', weight: 1 },
    ] as Contact[]
    const found = (text: string) => module.suggest(list, text, new Set()).map((c) => c.address)
    expect(found('mueller')).toEqual(['jm@example.de'])
    expect(found('JURGEN')).toEqual(['jm@example.de'])
    expect(found('soren')).toEqual(['ss@example.dk'])
    expect(found('strauss')).toEqual(['ss@example.dk'])
    expect(found('Strauß')).toEqual(['ss@example.dk'])
    expect(module.suggestGroups([{ id: 'g', name: 'Größe Gruppe', members: [{ name: '', address: 'x@y.z' }] }] as ContactGroup[], 'grosse', new Set())).toHaveLength(1)
  })

  it('suggests whom the company directories have after the people known, once typing pauses', async () => {
    const colleague = (name: string, address: string): DirectoryPerson => ({ name, addresses: [address], organization: 'Example GmbH', department: null, title: null })
    serve(people, [colleague('Anna Schmidt', 'anna@example.com'), colleague('Anneliese Brandt', 'a.brandt@example.com')])
    vi.resetModules()
    module = await import('./AddressInput')
    const { input, chips, changes, options, user } = setup()
    await user.type(input, 'ann')
    await screen.findByText('Anneliese Brandt')
    // Anna is known from mail already, and isn't suggested twice.
    expect(options()).toEqual(['Annabel Leeannabel@example.org', 'Anna Schmidtanna@example.com', 'hannah@example.net', 'Anneliese Brandta.brandt@example.com'])
    await user.keyboard('{ArrowUp}{Enter}')
    expect(chips()).toEqual(['Anneliese Brandt'])
    expect(changes.at(-1)).toBe('Anneliese Brandt <a.brandt@example.com>, ')
    expect(input).toHaveValue('')
  })

  it('suggests six people at most', async () => {
    serve(Array.from({ length: 8 }, (_, i) => ({ name: `Zed ${i}`, address: `zed${i}@example.com`, weight: i })))
    vi.resetModules()
    module = await import('./AddressInput')
    const { input, options, user } = setup()
    await user.type(input, 'zed')
    expect(options()).toHaveLength(6)
    expect(options()[0]).toBe('Zed 7zed7@example.com')
  })

  it('suggests only for the address after the last comma, leaving out people already in the field', async () => {
    const { input, options, user } = setup('Annabel Lee <annabel@example.org>, ')
    await user.type(input, 'an')
    expect(options()).toEqual(['Anna Schmidtanna@example.com', 'Ben Andersben@example.com'])
  })

  it('suggests a person whose address is inside the address of someone in the field', async () => {
    serve([...people, { name: 'Johanna Weber', address: 'johanna@example.com', weight: 1 }])
    vi.resetModules()
    module = await import('./AddressInput')
    const { input, options, user } = setup('Johanna Weber <johanna@example.com>, ')
    await user.type(input, 'anna')
    expect(options()).toContain('Anna Schmidtanna@example.com')
  })

  it('picks the selected person with Enter, adding a comma for the next', async () => {
    const { input, chips, options, changes, user } = setup()
    await user.type(input, 'an{Enter}')
    expect(chips()).toEqual(['Annabel Lee'])
    expect(changes.at(-1)).toBe('Annabel Lee <annabel@example.org>, ')
    expect(input).toHaveValue('')
    expect(options()).toEqual([])
  })

  it('picks after the addresses already there with Tab, and goes on to the next field', async () => {
    const { input, chips, changes, user } = setup('x@example.com,')
    await user.type(input, 'car{Tab}')
    expect(chips()).toEqual(['x@example.com', 'Carla'])
    expect(changes.at(-1)).toBe('x@example.com, Carla <carla@example.com>, ')
    expect(input).toHaveValue('')
    expect(input).not.toHaveFocus()
  })

  it('makes a chip of what is typed on Tab with nobody suggested, and goes on, so the subject typed next isn’t a recipient', async () => {
    const { field, user } = pair('', '')
    await user.type(field('To'), 'x@example.com{Tab}')
    expect(chipsIn('To')).toEqual(['x@example.com'])
    expect(field('Cc')).toHaveFocus()
  })

  it('stays in the field for the next address on Enter', async () => {
    const { input, chips, user } = setup()
    await user.type(input, 'x@example.com{Enter}')
    expect(chips()).toEqual(['x@example.com'])
    expect(input).toHaveFocus()
  })

  it('writes a person without a name as the address alone', async () => {
    const { input, chips, changes, user } = setup()
    await user.type(input, 'hann{Enter}')
    expect(chips()).toEqual(['hannah@example.net'])
    expect(changes.at(-1)).toBe('hannah@example.net, ')
    expect(input).toHaveValue('')
  })

  it('moves through the suggestions with the arrows, round from either end', async () => {
    const { input, chips, selected, user } = setup()
    await user.type(input, 'an')
    expect(selected()).toBe('Annabel Leeannabel@example.org')
    await user.keyboard('{ArrowUp}')
    expect(selected()).toBe('Ben Andersben@example.com')
    await user.keyboard('{ArrowDown}')
    expect(selected()).toBe('Annabel Leeannabel@example.org')
    await user.keyboard('{ArrowDown}{Enter}')
    expect(chips()).toEqual(['Anna Schmidt'])
  })

  it('picks a person clicked', async () => {
    const { input, chips, user } = setup()
    await user.type(input, 'ben')
    await user.click(screen.getByText('Ben Anders'))
    expect(chips()).toEqual(['Ben Anders'])
    expect(input).toHaveValue('')
  })

  it('closes the suggestions on Escape and when the field loses focus', async () => {
    const { input, options, user } = setup()
    await user.type(input, 'an{Escape}')
    expect(options()).toEqual([])
    await user.type(input, 'n')
    expect(options()).not.toEqual([])
    fireEvent.blur(input)
    expect(options()).toEqual([])
  })

  it('leaves ⌘Enter to the composer', async () => {
    const { input, options, user } = setup()
    await user.type(input, 'an')
    expect(fireEvent.keyDown(input, { key: 'Enter', metaKey: true })).toBe(true)
    expect(input).toHaveValue('an')
    expect(options()).toHaveLength(3)
  })

  it('shows each recipient before the last comma as a chip, by name, with the address on hover', () => {
    const { input, chips, container } = setup('"Weber, Jonas" <jonas@example.com>, anna@example.com, be')
    act(() => input.focus())
    expect(chips()).toEqual(['Weber, Jonas', 'anna@example.com'])
    expect(container.querySelector('.recipient')).toHaveAttribute('title', 'jonas@example.com')
    expect(input).toHaveValue('be')
  })

  it('shows what was typed as a chip too while the field is away from focus, leaving the recipients as they are', () => {
    const { input, chips, changes } = setup('anna@example.com, be')
    expect(chips()).toEqual(['anna@example.com', 'be'])
    expect(input).toHaveValue('')
    act(() => input.focus())
    expect(chips()).toEqual(['anna@example.com'])
    expect(input).toHaveValue('be')
    expect(changes).toEqual([])
  })

  it('makes a chip of the address typed when a comma or semicolon follows it', async () => {
    const { input, chips, changes, user } = setup()
    await user.type(input, 'x@example.com;y@example.com,')
    expect(chips()).toEqual(['x@example.com', 'y@example.com'])
    expect(changes.at(-1)).toBe('x@example.com, y@example.com, ')
    expect(input).toHaveValue('')
  })

  it('makes a chip of each address pasted, between semicolons, commas or lines', async () => {
    const { input, chips, changes, user } = setup('anna@example.com, ')
    await user.click(input)
    await user.paste('x@example.com; "Weber; Jonas" <jonas@example.com>;\ny@example.com\nz@example.com')
    expect(chips()).toEqual(['anna@example.com', 'x@example.com', 'Weber; Jonas', 'y@example.com', 'z@example.com'])
    expect(changes.at(-1)).toBe('anna@example.com, x@example.com, "Weber; Jonas" <jonas@example.com>, y@example.com, z@example.com, ')
    expect(input).toHaveValue('')
  })

  it('keeps a word typed without an address a chip of its own, apart from a named address typed after it', async () => {
    const { input, chips, changes, user } = setup()
    await user.type(input, 'zorro,Anna Becker <anna@example.com>,')
    expect(chips()).toEqual(['zorro', 'Anna Becker'])
    expect(changes.at(-1)).toBe('zorro, Anna Becker <anna@example.com>, ')
  })

  it('takes a name pasted as “Weber, Jonas <…>” as one person’s, quoting it', async () => {
    const { input, chips, changes, user } = setup()
    await user.click(input)
    await user.paste('Weber, Jonas <jonas@example.com>, anna@example.com')
    expect(chips()).toEqual(['Weber, Jonas', 'anna@example.com'])
    expect(changes.at(-1)).toBe('"Weber, Jonas" <jonas@example.com>, anna@example.com, ')
  })

  it('takes a whole address typed on Enter or Tab, not another that merely starts with it, unless one is picked', async () => {
    serve([{ name: 'Tom Long', address: 'tom@example.com.au', weight: 9 }])
    vi.resetModules()
    module = await import('./AddressInput')
    const { input, chips, user } = setup()
    await user.type(input, 'tom@example.com{Enter}')
    expect(chips()).toEqual(['tom@example.com'])
    await user.type(input, 'tom@example.com{ArrowDown}{Enter}')
    expect(chips()).toEqual(['tom@example.com', 'Tom Long'])
  })

  it('makes a chip of what is typed on Enter with nobody suggested', async () => {
    const { input, chips, changes, user } = setup()
    await user.type(input, 'x@example.com{Enter}')
    expect(chips()).toEqual(['x@example.com'])
    expect(changes.at(-1)).toBe('x@example.com, ')
    expect(input).toHaveValue('')
  })

  it('marks a chip that isn’t an address', () => {
    const { container } = setup('anna, ben@example.com, ')
    expect([...container.querySelectorAll('.recipient')].map((c) => c.getAttribute('aria-invalid'))).toEqual(['true', null])
  })

  it('selects the last chip with Backspace in the empty field, takes it away with another, and any with its ×', async () => {
    const { input, chips, changes, user } = setup('anna@example.com, Ben <ben@example.com>, carla@example.com, ')
    await user.click(input)
    await user.keyboard('{Backspace}')
    expect(selectedChip()).toBe('carla@example.com')
    await user.keyboard('{Backspace}')
    expect(chips()).toEqual(['anna@example.com', 'Ben'])
    expect(selectedChip()).toBe('Ben')
    await user.click(screen.getByRole('button', { name: 'Remove anna@example.com' }))
    expect(chips()).toEqual(['Ben'])
    expect(changes.at(-1)).toBe('Ben <ben@example.com>, ')
  })

  describe('chips', () => {
    const value = 'anna@example.com, Ben <ben@example.com>, Carla <carla@example.com>, '

    it('selects chips with ← and → from the start of the field, and goes back to it past the last or on typing', async () => {
      const { input, user } = setup(value)
      await user.click(input)
      await user.keyboard('{ArrowLeft}')
      expect(selectedChip()).toBe('Carla')
      await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}')
      expect(selectedChip()).toBe('anna@example.com')
      await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}')
      expect(input).toHaveFocus()
      await user.keyboard('{ArrowLeft}')
      await user.keyboard('d')
      expect(input).toHaveFocus()
      expect(input).toHaveValue('d')
    })

    it('moves the selected chip along with ⌥← and ⌥→', async () => {
      const { input, chips, changes, user } = setup(value)
      await user.click(input)
      await user.keyboard('{ArrowLeft}{Alt>}{ArrowLeft}{ArrowLeft}{/Alt}')
      expect(chips()).toEqual(['Carla', 'anna@example.com', 'Ben'])
      expect(changes.at(-1)).toBe('Carla <carla@example.com>, anna@example.com, Ben <ben@example.com>, ')
      expect(selectedChip()).toBe('Carla')
      await user.keyboard('{Alt>}{ArrowRight}{/Alt}')
      expect(chips()).toEqual(['anna@example.com', 'Carla', 'Ben'])
    })

    it('takes away the selected chip with ⌦, selecting the next', async () => {
      const { input, chips, user } = setup(value)
      await user.click(input)
      await user.keyboard('{ArrowLeft}{ArrowLeft}{Delete}')
      expect(chips()).toEqual(['anna@example.com', 'Carla'])
      expect(selectedChip()).toBe('Carla')
    })

    it('edits a chip’s name and address in place when it is double-clicked, Tab going between them and ↵ keeping them', async () => {
      const { chips, changes, user } = setup(value)
      await user.dblClick(screen.getByText('Ben'))
      const name = screen.getByRole('textbox', { name: 'Name' })
      expect(name).toHaveFocus()
      expect(name).toHaveValue('Ben')
      await user.keyboard('Ben Anders{Tab}')
      const address = screen.getByRole('textbox', { name: 'Address' })
      expect(address).toHaveFocus()
      await user.keyboard('{Control>}a{/Control}ben@example.org{Enter}')
      expect(chips()).toEqual(['anna@example.com', 'Ben Anders', 'Carla'])
      expect(changes.at(-1)).toBe('anna@example.com, Ben Anders <ben@example.org>, Carla <carla@example.com>, ')
      expect(selectedChip()).toBe('Ben Anders')
    })

    it('edits the selected chip’s name with ↵ and its address with ⇧↵, leaving it as it was on Esc', async () => {
      const { input, chips, changes, user } = setup(value)
      await user.click(input)
      await user.keyboard('{ArrowLeft}{Enter}')
      expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
      await user.keyboard('Someone{Escape}')
      expect(chips()).toEqual(['anna@example.com', 'Ben', 'Carla'])
      expect(changes).toEqual([])
      expect(selectedChip()).toBe('Carla')
      await user.keyboard('{Shift>}{Enter}{/Shift}')
      expect(screen.getByRole('textbox', { name: 'Address' })).toHaveFocus()
    })

    it('takes a chip away when its address is emptied', async () => {
      const { input, chips, user } = setup(value)
      await user.click(input)
      await user.keyboard('{ArrowLeft}{Shift>}{Enter}{/Shift}{Control>}a{/Control}{Backspace}{Enter}')
      expect(chips()).toEqual(['anna@example.com', 'Ben'])
    })

    it('moves the selected chip to the field below with ⌥↓ and back up with ⌥↑, and to any with its menu', async () => {
      const { field, user } = pair('Anna <anna@example.com>, Ben <ben@example.com>, ', '')
      await user.click(field('To'))
      await user.keyboard('{ArrowLeft}{Alt>}{ArrowDown}{/Alt}')
      expect(chipsIn('To')).toEqual(['Anna'])
      expect(chipsIn('Cc')).toEqual(['Ben'])
      expect(selectedChip()).toBe('Anna')
      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(chipsIn('To')).toEqual(['Anna'])
      await user.click(field('Cc'))
      await user.keyboard('{ArrowLeft}{Alt>}{ArrowUp}{/Alt}')
      expect(chipsIn('To')).toEqual(['Anna', 'Ben'])
      expect(chipsIn('Cc')).toEqual([])
      fireEvent.contextMenu(screen.getByText('Anna'))
      await user.click(screen.getByRole('menuitem', { name: /^Move to Cc/ }))
      expect(chipsIn('To')).toEqual(['Ben'])
      expect(chipsIn('Cc')).toEqual(['Anna'])
    })

    it('offers to edit, copy and take away a chip from its menu', async () => {
      const { chips, user } = setup(value)
      fireEvent.contextMenu(screen.getByText('Ben'))
      expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Edit name↵', 'Edit address⇧↵', 'Copy⌘C', 'Remove⌫'])
      await user.click(screen.getByRole('menuitem', { name: /^Remove/ }))
      expect(chips()).toEqual(['anna@example.com', 'Carla'])
    })
  })

  it('suggests nobody when the people cannot be fetched', async () => {
    serve(new Error('offline'))
    vi.resetModules()
    module = await import('./AddressInput')
    const { input, options, user } = setup()
    await user.type(input, 'an')
    expect(options()).toEqual([])
  })

  it('fetches the people once, and again after ten minutes', async () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 21, 10), toFake: ['Date'] })
    const first = setup()
    await act(async () => {})
    const second = setup()
    await act(async () => {})
    expect(fetchesOf('/api/contacts')).toBe(1)
    expect(fetchesOf('/api/groups')).toBe(1)
    vi.setSystemTime(new Date(2026, 9, 21, 10, 11))
    setup()
    await act(async () => {})
    expect(fetchesOf('/api/contacts')).toBe(2)
    expect(fetchesOf('/api/groups')).toBe(2)
    expect(first.input).not.toBe(second.input)
  })

  describe('group addresses', () => {
    beforeEach(async () => {
      serve(people, [], [], [
        { address: 'anna@example.com', name: 'Anna Schmidt', kind: 'directory', size: 4 },
        { address: 'allstaff@example.com', name: 'All staff', kind: 'distribution', size: null },
      ])
      vi.resetModules()
      module = await import('./AddressInput')
    })

    it('suggests a group address nobody has written to yet, saying what it is, and puts in the address itself', async () => {
      const { input, changes, options, user } = setup()
      await user.type(input, 'all')
      expect(options()).toEqual(['All staffDistribution list · allstaff@example.com'])
      await user.keyboard('{Enter}')
      expect(changes.at(-1)).toBe('All staff <allstaff@example.com>, ')
    })

    it('marks a known address that is a group, with how many are in it', async () => {
      const { input, options, user } = setup()
      await user.type(input, 'anna s')
      expect(options()).toEqual(['Anna SchmidtGroup · 4 people · anna@example.com'])
    })
  })

  describe('contact groups', () => {
    const board: ContactGroup = {
      id: 'contactGroups/board',
    place: { account: 'a1' },
      name: 'Board',
      where: 'me@gmail.com',
      members: [
        { name: 'Anna Schmidt', address: 'anna@example.com' },
        { name: '', address: 'treasurer@example.org' },
        { name: 'Ben Anders', address: 'ben@example.com' },
      ],
    }
    const family: ContactGroup = { id: 'book-1 fam', place: { book: 'book-1' }, name: 'The Family', where: 'iCloud', members: [{ name: 'Carla', address: 'carla@example.com' }] }
    beforeEach(async () => {
      serve(people, [], [board, family])
      vi.resetModules()
      module = await import('./AddressInput')
    })

    it('suggests a group by its name, with how many are in it and where it is kept', async () => {
      const { input, options, user } = setup()
      await user.type(input, 'bo')
      expect(options()).toEqual(['Board3 people · me@gmail.com'])
    })

    it('puts a group whose name starts with the text before the people, and one with a later word after them', async () => {
      const { input, options, user } = setup()
      await user.type(input, 'b')
      expect(options()[0]).toBe('Board3 people · me@gmail.com')
      await user.clear(input)
      await user.type(input, 'fam')
      expect(options()).toEqual(['The Family1 person · iCloud'])
    })

    it('puts in every member on Enter, those without a name as their address', async () => {
      const { input, changes, user } = setup()
      await user.type(input, 'boa{Enter}')
      expect(changes.at(-1)).toBe('Anna Schmidt <anna@example.com>, treasurer@example.org, Ben Anders <ben@example.com>, ')
    })

    it('leaves out members already in the field, and a group with all of them in', async () => {
      const { input, changes, options, user } = setup('Ben Anders <ben@example.com>, ')
      await user.type(input, 'boa{Enter}')
      expect(changes.at(-1)).toBe('Ben Anders <ben@example.com>, Anna Schmidt <anna@example.com>, treasurer@example.org, ')
      await user.type(input, 'boa')
      expect(options()).toEqual([])
    })

    it('puts in a member whose address is inside the address of someone in the field', async () => {
      const { input, changes, user } = setup('Johanna Weber <johanna@example.com>, ')
      await user.type(input, 'boa{Enter}')
      expect(changes.at(-1)).toBe('Johanna Weber <johanna@example.com>, Anna Schmidt <anna@example.com>, treasurer@example.org, Ben Anders <ben@example.com>, ')
    })
  })
})
