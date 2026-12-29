import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { noDetails } from '../../../server/contacts/details.ts'
import { account, FakeServer, Refusal } from '../../../test/fake-backend'
import { whenShown } from '../../../test/app'
import { DuplicateContacts } from './DuplicateContacts'
import type { DuplicateGroup } from '../../../server/api/people.ts'

const contact = (id: string, fields: Partial<DuplicateGroup['records'][number]>) => ({ id, place: { account: 'a1', contact: id }, where: 'me@gmail.com', name: '', addresses: [], labels: {}, organization: null, title: null, photo: false, details: noDetails(), ...fields })
const anna: DuplicateGroup = {
  id: 'anna',
  records: [
    contact('c1', { name: 'Anna Weber', addresses: ['anna@acme.example'], details: { ...noDetails(), phones: [{ kind: 'mobile', value: '+49 170 2345678' }] } }),
    contact('c2', { name: 'Anna', addresses: ['anna@home.example'], photo: true, where: 'iCloud' }),
    contact('c3', { name: 'A. Weber', addresses: ['anna@acme.example'] }),
  ],
}
const ben: DuplicateGroup = { id: 'ben', records: [contact('b1', { name: 'Ben Fischer' }), contact('b2', { name: 'Ben Fischer' })] }

function setup(groups: DuplicateGroup[]) {
  const gmail = { ...account('a1', 'me@gmail.com'), kind: 'google' as const }
  const server = new FakeServer({ accounts: [gmail] })
  server.on('GET contacts/duplicates', () => groups)
  server.on('POST contacts/merge', () => ({ id: 'merge-1' }))
  server.install()
  const onMerged = vi.fn()
  render(<DuplicateContacts accounts={[gmail]} version={0} onMerged={onMerged} onClose={() => {}} />)
  return { server, onMerged }
}
const key = (k: string) => fireEvent.keyDown(screen.getByRole('dialog'), { key: k })
const fates = () => [...document.querySelectorAll('.contact-merge-where > :last-child')].map((f) => f.textContent)
const kept = () => document.querySelector('.contact-merge-kept strong')?.textContent

afterEach(() => vi.restoreAllMocks())

describe('merging duplicate contacts', () => {
  it('merges the copies kept with ↵', async () => {
    const { server, onMerged } = setup([anna, ben])
    await screen.findByText('2 people saved more than once')
    expect(kept()).toBe('Anna Weber')
    expect(screen.getByText('Gains 1 address and a picture')).toBeTruthy()
    expect(fates()).toEqual(['Kept', 'Merged in and deleted', 'Merged in and deleted'])
    key('ArrowDown')
    expect(kept()).toBe('Anna')
    key(' ')
    expect(fates()).toEqual(['Merged in and deleted', 'Kept', 'Left as it is'])
    key('Enter')
    await waitFor(() => expect(server.requests('POST contacts/merge')).toHaveLength(1))
    expect(server.requests('POST contacts/merge')[0].body).toEqual({ keep: 'c2', merge: ['c1'] })
    await waitFor(() => expect(onMerged).toHaveBeenCalledWith('Anna Weber', 'merge-1'))
  })

  it('leaves the other of two out with Space, and takes it back in', async () => {
    setup([ben])
    await screen.findByText('1 person saved more than once')
    expect(screen.getByRole('checkbox')).toHaveAttribute('title', 'Leave this one out  Space')
    key(' ')
    expect(fates()).toEqual(['Kept', 'Left as it is'])
    key(' ')
    expect(fates()).toEqual(['Kept', 'Merged in and deleted'])
    key('ArrowDown')
    key(' ')
    expect(fates()).toEqual(['Left as it is', 'Kept'])
  })

  it('takes a key pressed the moment the copies show', async () => {
    setup([anna])
    await whenShown(() => document.querySelector('.contact-merge-kept strong'), () => key('ArrowDown'))
    await screen.findByText('1 person saved more than once')
    expect(kept()).toBe('Anna')
  })

  it('keeps copies in other accounts in sync', async () => {
    const elsewhere: DuplicateGroup = { id: 'jonas', records: [contact('j1', { name: 'Jonas Weber', addresses: ['jonas@test.local'] }), contact('j2', { name: 'Jonas', addresses: ['jonas@test.local'], place: { account: 'a2', contact: 'j2' }, where: 'me@outlook.com' })] }
    setup([elsewhere])
    await screen.findByText('1 person saved more than once')
    expect(fates()).toEqual(['Kept', 'Kept in sync'])
    expect(screen.getByText('Other accounts keep their own copy, with everything in it.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sync ↵' })).toBeTruthy()
  })

  it('remembers with D that they are different people', async () => {
    const { server } = setup([anna, ben])
    await screen.findByText('2 people saved more than once')
    key('d')
    await waitFor(() => expect(server.requests('POST contacts/duplicates/apart')).toHaveLength(1))
    expect(server.requests('POST contacts/duplicates/apart')[0].body).toEqual({ id: 'anna' })
    key('ArrowRight')
    expect(kept()).toBe('Ben Fischer')
    key('ArrowRight')
    expect(screen.getByText('That was every possible duplicate.')).toBeTruthy()
  })

  it('asks to sign in again where changing contacts is not allowed', async () => {
    const { server } = setup([anna])
    server.on('POST contacts/merge', () => {
      throw Object.assign(new Refusal('Google hasn’t allowed Dispatch to add to this account’s contacts.', 403), { access: 'google', permission: 'save-contacts', accountId: 'a1' })
    })
    await screen.findByText('1 person saved more than once')
    key('Enter')
    expect(await screen.findByText('Google hasn’t allowed Dispatch to add to this account’s contacts.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign in to Google again' })).toBeTruthy()
  })

  it('says so where no contact is saved twice', async () => {
    setup([])
    expect(await screen.findByText('No contact is saved twice.')).toBeTruthy()
  })
})
