import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Contact, DirectoryPerson } from './api'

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

// The directories answer whom they have for what was typed: none, unless a test gives them people.
function serve(list: Contact[] | Error, directory: DirectoryPerson[] = []) {
  fetch = vi.fn(async (url: string) => {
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
  const options = () => screen.queryAllByRole('option').map((o) => o.textContent)
  const selected = () => screen.queryAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.textContent
  return { input, options, selected, changes, user: userEvent.setup() }
}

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
    expect(fetch).toHaveBeenCalledOnce()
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

  it('suggests whom the company directories have after the people known, once typing pauses', async () => {
    const colleague = (name: string, address: string): DirectoryPerson => ({ name, addresses: [address], organization: 'Example GmbH', department: null, title: null })
    serve(people, [colleague('Anna Schmidt', 'anna@example.com'), colleague('Anneliese Brandt', 'a.brandt@example.com')])
    vi.resetModules()
    module = await import('./AddressInput')
    const { input, options, user } = setup()
    await user.type(input, 'ann')
    await screen.findByText('Anneliese Brandt')
    // Anna is known from mail already, and isn't suggested twice.
    expect(options()).toEqual(['Annabel Leeannabel@example.org', 'Anna Schmidtanna@example.com', 'hannah@example.net', 'Anneliese Brandta.brandt@example.com'])
    await user.keyboard('{ArrowUp}{Enter}')
    expect(input).toHaveValue('Anneliese Brandt <a.brandt@example.com>, ')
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

  it('picks the selected person with Enter, adding a comma for the next', async () => {
    const { input, options, changes, user } = setup()
    await user.type(input, 'an{Enter}')
    expect(input).toHaveValue('Annabel Lee <annabel@example.org>, ')
    expect(changes.at(-1)).toBe('Annabel Lee <annabel@example.org>, ')
    expect(options()).toEqual([])
  })

  it('picks after the addresses already there', async () => {
    const { input, user } = setup('x@example.com,')
    await user.type(input, 'car{Tab}')
    expect(input).toHaveValue('x@example.com, Carla <carla@example.com>, ')
  })

  it('writes a person without a name as the address alone', async () => {
    const { input, user } = setup()
    await user.type(input, 'hann{Enter}')
    expect(input).toHaveValue('hannah@example.net, ')
  })

  it('moves through the suggestions with the arrows, round from either end', async () => {
    const { input, selected, user } = setup()
    await user.type(input, 'an')
    expect(selected()).toBe('Annabel Leeannabel@example.org')
    await user.keyboard('{ArrowUp}')
    expect(selected()).toBe('Ben Andersben@example.com')
    await user.keyboard('{ArrowDown}')
    expect(selected()).toBe('Annabel Leeannabel@example.org')
    await user.keyboard('{ArrowDown}{Enter}')
    expect(input).toHaveValue('Anna Schmidt <anna@example.com>, ')
  })

  it('picks a person clicked', async () => {
    const { input, user } = setup()
    await user.type(input, 'ben')
    await user.click(screen.getByText('Ben Anders'))
    expect(input).toHaveValue('Ben Anders <ben@example.com>, ')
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
    expect(fetch).toHaveBeenCalledOnce()
    vi.setSystemTime(new Date(2026, 9, 21, 10, 11))
    setup()
    await act(async () => {})
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(first.input).not.toBe(second.input)
  })
})
