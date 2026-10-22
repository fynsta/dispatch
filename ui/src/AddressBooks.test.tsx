import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, Refusal } from '../../test/fake-backend'
import { AddressBookSettings } from './AddressBooks'
import type { AccountContacts, AddressBook } from './api'

const icloud = account('a1', 'me@icloud.com')
const google = { ...account('a2', 'me@gmail.com'), kind: 'google' as const }
const outlook = { ...account('a3', 'me@northwind.test'), kind: 'microsoft' as const }
const book = (b: Partial<AddressBook> & Pick<AddressBook, 'id' | 'kind' | 'name' | 'url'>): AddressBook => ({ username: null, account: null, base: null, added: '2026-10-01T10:00:00Z', ...b })

function setup(books: AddressBook[], own: AccountContacts[] = []) {
  const server = new FakeServer({ accounts: [icloud, google, outlook] })
  server.on('GET address-books', () => books)
  server.on('GET account-contacts', () => own)
  server.install()
  const onChanged = vi.fn()
  const onClose = vi.fn()
  render(<AddressBookSettings accounts={[icloud, google, outlook]} onChanged={onChanged} onClose={onClose} />)
  return { server, onChanged, onClose }
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

afterEach(() => vi.restoreAllMocks())

describe('address books', () => {
  it('lists the contacts Google and Outlook accounts come with first, to read again, or to allow where the account hasn’t', async () => {
    const { server } = setup(
      [book({ id: 'b1', kind: 'ldap', name: 'ldap.example.com', url: 'ldaps://ldap.example.com' })],
      [
        { account: 'a2', count: 412, error: null, allowed: true, checked: '2026-10-22T09:00:00Z' },
        { account: 'a3', count: null, error: null, allowed: false, checked: '2026-10-22T09:00:00Z' },
      ],
    )
    await screen.findByText('Google contacts')
    expect([...document.querySelectorAll('.feed-row strong')].map((s) => s.textContent)).toEqual(['Google contacts', 'Outlook contacts', 'ldap.example.com'])
    expect(screen.getByText(/^412 addresses/)).toBeTruthy()
    expect(screen.getByText('The account hasn’t allowed Dispatch its contacts')).toBeTruthy()
    // They go with their account, never from here.
    expect(screen.queryByRole('button', { name: /Remove Google|Remove Outlook/ })).toBeNull()

    server.on('POST account-contacts/a2/refresh', () => ({}))
    fireEvent.click(screen.getByRole('button', { name: 'Read Google contacts of me@gmail.com again' }))
    await waitFor(() => expect(server.requests('POST account-contacts/a2/refresh')).toHaveLength(1))

    server.on('POST oauth', () => ({ state: 's1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Microsoft again' }))
    await waitFor(() => expect(server.requests('POST oauth')[0]?.body).toEqual({ provider: 'microsoft', email: 'me@northwind.test', ask: ['contacts'] }))
  })


  it('lists each with how many people it has or what went wrong, to read again or remove', async () => {
    const { server, onChanged } = setup([
      book({ id: 'b1', kind: 'carddav', name: 'me@fastmail.com', url: 'https://carddav.fastmail.com/dav/addressbooks/user/me@fastmail.com/', username: 'me@fastmail.com', count: 212, writable: true }),
      book({ id: 'b2', kind: 'ldap', name: 'ldap.example.com', url: 'ldaps://ldap.example.com', base: 'dc=example,dc=com' }),
      book({ id: 'b3', kind: 'carddav', name: 'old@example.com', url: 'https://dav.example.com/', error: 'dav.example.com did not accept the password for its contacts.' }),
    ])
    await screen.findByText('me@fastmail.com')
    expect(screen.getByText(/^212 addresses/)).toBeTruthy()
    expect(screen.getByText('Searched as you type a name, under dc=example,dc=com')).toBeTruthy()
    expect(screen.getByText(/did not accept the password/)).toBeTruthy()

    server.on('POST address-books/b1/refresh', () => ({}))
    fireEvent.click(screen.getByRole('button', { name: 'Read me@fastmail.com again' }))
    await waitFor(() => expect(server.requests('POST address-books/b1/refresh')).toHaveLength(1))
    server.on('DELETE address-books/b3', () => ({}))
    fireEvent.click(screen.getByRole('button', { name: 'Remove old@example.com' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(server.requests('DELETE address-books/b3')).toHaveLength(1))
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it('reads an IMAP account’s contacts with its sign-in, and asks for the server only when it can’t be found', async () => {
    const { server } = setup([])
    let found = false
    server.on('POST address-books', ({ body }) => {
      if (!found && !body.url) throw new Refusal('There is no contacts server at icloud.com.', 400)
      return book({ id: 'b1', kind: 'carddav', name: 'me@icloud.com', url: 'https://contacts.icloud.com/', account: 'a1' })
    })
    // Google's contacts come with the account.
    expect(screen.queryByRole('button', { name: /me@gmail.com/ })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Read the contacts of me@icloud.com' }))
    await screen.findByText('There is no contacts server at icloud.com.')
    expect(server.requests('POST address-books')[0].body).toEqual({ kind: 'carddav', account: 'a1' })
    type('Server', 'contacts.icloud.com')
    found = true
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(server.requests('POST address-books')).toHaveLength(2))
    expect(server.requests('POST address-books')[1].body).toMatchObject({ kind: 'carddav', account: 'a1', url: 'contacts.icloud.com' })
  })

  it('adds a CardDAV address book with a sign-in of its own, and an LDAP directory', async () => {
    const { server } = setup([])
    server.on('POST address-books', ({ body }) => book({ id: 'b9', kind: body.kind, name: 'x', url: 'x' }))
    fireEvent.click(await screen.findByRole('button', { name: 'CardDAV address book' }))
    type('Username', 'me@fastmail.com')
    type('Password', 'app-password')
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(server.requests('POST address-books')).toHaveLength(1))
    expect(server.requests('POST address-books')[0].body).toEqual({ kind: 'carddav', url: '', username: 'me@fastmail.com', password: 'app-password', base: '' })

    fireEvent.click(await screen.findByRole('button', { name: 'LDAP directory' }))
    type('Server', 'ldaps://ldap.example.com')
    // A password is asked for only to sign in.
    expect(screen.queryByLabelText('Password')).toBeNull()
    type('Sign in as', 'cn=reader,dc=example,dc=com')
    type('Password', 'secret')
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(server.requests('POST address-books')).toHaveLength(2))
    expect(server.requests('POST address-books')[1].body).toEqual({ kind: 'ldap', url: 'ldaps://ldap.example.com', username: 'cn=reader,dc=example,dc=com', password: 'secret', base: '' })
  })
})
