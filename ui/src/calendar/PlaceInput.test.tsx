import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PlaceInput } from './PlaceInput'

let asked: string[]

// The server answers with the places for what was typed, as the Where field asks.
beforeEach(() => {
  asked = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      asked.push(url)
      const q = decodeURIComponent(url.slice('/api/places?q='.length)).toLowerCase()
      const places = ['Café Rosa', 'Studio 3'].filter((p) => p.toLowerCase().includes(q))
      return { ok: true, status: 200, statusText: 'OK', json: async () => places }
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const changes: string[] = []
  function Field() {
    const [value, setValue] = useState('')
    return <PlaceInput label="Where" placeholder="Add a place" value={value} onChange={(v) => (setValue(v), changes.push(v))} />
  }
  render(<Field />)
  return { input: screen.getByRole('textbox', { name: 'Where' }), changes }
}

// A real keyboard sends `key` and `keyCode`; the field goes by `key`.
const key = (input: HTMLElement, name: string, keyCode: number) => fireEvent.keyDown(input, { key: name, keyCode })

describe('the place field', () => {
  it('suggests places as one is typed, and takes the one marked with ↵', async () => {
    const { input, changes } = setup()
    fireEvent.change(input, { target: { value: 'stu' } })
    expect(await screen.findByRole('option', { name: 'Studio 3' })).toBeTruthy()
    key(input, 'Enter', 13)
    expect(changes.at(-1)).toBe('Studio 3')
    expect(input).toHaveValue('Studio 3')
    expect(screen.queryByRole('option')).toBeNull()
  })

  it('moves through them with the arrows and takes one with a click', async () => {
    const { input } = setup()
    fireEvent.change(input, { target: { value: 'o' } })
    await screen.findAllByRole('option')
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false'])
    key(input, 'ArrowDown', 40)
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Café Rosa' }))
    expect(input).toHaveValue('Café Rosa')
  })

  it('closes on Esc without the key reaching the editor, and suggests nothing for a place no one has had', async () => {
    const { input } = setup()
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    fireEvent.change(input, { target: { value: 'stu' } })
    await screen.findByRole('option')
    key(input, 'Escape', 27)
    expect(screen.queryByRole('option')).toBeNull()
    expect(outer).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: 'Room 4' } })
    await waitFor(() => expect(asked.at(-1)).toMatch(/q=Room/))
    expect(screen.queryByRole('option')).toBeNull()
    document.removeEventListener('keydown', outer)
  })

  it('leaves ↵ alone when nothing is suggested', async () => {
    const { input, changes } = setup()
    fireEvent.change(input, { target: { value: 'Room 4' } })
    await waitFor(() => expect(asked).toHaveLength(1))
    expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 })).toBe(true)
    expect(changes).toEqual(['Room 4'])
  })
})
