import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { dropEvents, emit, FakeServer, Refusal } from '../../test/fake-backend'
import { inbox, press, start, toasted } from '../../test/app'

const team = { id: 's1', name: 'Team', query: 'from:team.example' }
const bills = { id: 's2', name: 'Bills', query: 'from:bills.example' }

async function openSettings(section: string, server = inbox()) {
  await start(server)
  press(',', { metaKey: true })
  fireEvent.click(screen.getByRole('tab', { name: section }))
  return server
}

function savedInAnotherWindow(server: FakeServer, settings: FakeServer['settings']) {
  server.settings = { ...server.settings, ...settings }
  emit({ type: 'settings' })
}

const names = () => screen.queryAllByRole('textbox', { name: 'Name' }).map((input) => (input as HTMLInputElement).value)

describe('settings changed in another window', () => {
  it('show here, and outlast a change made here', async () => {
    const server = await openSettings('Searches')
    savedInAnotherWindow(server, { searches: [team] })
    await waitFor(() => expect(names()).toEqual(['Team']))
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'The team' } })
    press('Escape')
    await waitFor(() => expect(server.settings.searches).toEqual([{ ...team, name: 'The team' }]))
  })

  it('leave what is being typed here', async () => {
    const server = await openSettings('Searches')
    fireEvent.click(screen.getByRole('button', { name: 'Add search' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Invoices' } })
    const asked = server.requests('GET settings').length
    savedInAnotherWindow(server, { searches: [bills] })
    await waitFor(() => expect(server.requests('GET settings')).toHaveLength(asked + 1))
    await waitFor(() => expect(server.requests('GET settings').at(-1)!.result).toBeDefined())
    expect(names()).toEqual(['Invoices'])
  })

  it('are read again once the connection is back', async () => {
    const server = await openSettings('Searches')
    const connection = dropEvents()
    server.settings = { searches: [team] }
    connection.reconnect()
    await waitFor(() => expect(names()).toEqual(['Team']))
  })
})

describe('a setting that could not be saved', () => {
  it('goes back to what it was', async () => {
    const server = await openSettings('Writing')
    server.on('POST settings', () => {
      throw new Refusal('The disk is full.')
    })
    const spelling = () => screen.getByRole('switch', { name: 'Check spelling as you type' })
    fireEvent.click(spelling())
    expect(spelling()).not.toBeChecked()
    await toasted('The disk is full.')
    await waitFor(() => expect(spelling()).toBeChecked())
  })

  it('stays in the field it was typed in', async () => {
    const server = await openSettings('Writing', Object.assign(inbox(), { settings: { snippets: [{ name: 'hi', text: 'Hello' }] } }))
    server.on('POST settings', () => {
      throw new Refusal('The disk is full.')
    })
    fireEvent.change(screen.getByDisplayValue('Hello'), { target: { value: 'Hello there' } })
    const asked = server.requests('GET settings').length
    await waitFor(() => expect(server.requests('POST settings')).toHaveLength(1), { timeout: 3000 })
    await waitFor(() => expect(server.requests('GET settings').length).toBeGreaterThan(asked))
    await toasted('The disk is full.')
    expect(screen.getByDisplayValue('Hello there')).toBeInTheDocument()
  })
})
