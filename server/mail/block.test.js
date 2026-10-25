import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/electron.js'
import { removeAccount, saveAccount, settings, updateSettings } from '../accounts/accounts.js'
import { block, unblock } from './block.js'

// Each account's host keeps its filters; here a list per account, and one account whose host refuses.
// `gmail` hosts read a block back with the address in `from`, as Gmail does.
const hosts = vi.hoisted(() => ({ rules: {}, refuse: new Set(), gmail: new Set(), failDelete: new Set() }))
vi.mock('./mailbox.js', () => ({
  filters: async (account) => ({ rules: [...(hosts.rules[account.id] ?? [])] }),
  saveFilter: async (account, rule) => {
    if (hosts.refuse.has(account.id)) throw new Error('Google hasn’t allowed Dispatch to change filters.')
    const rules = (hosts.rules[account.id] ??= [])
    const when = hosts.gmail.has(account.id) ? { from: rule.when.sender } : rule.when
    // Gmail lists its filters by ID, not in the order they were made.
    rules[hosts.gmail.has(account.id) ? 'unshift' : 'push']({ ...rule, when, id: `f${rules.length + 1}` })
    return { rules: [...rules] }
  },
  deleteFilter: async (account, id) => {
    if (hosts.failDelete.has(account.id)) throw new Error('The host is not answering.')
    hosts.rules[account.id] = hosts.rules[account.id].filter((r) => r.id !== id)
    return { rules: hosts.rules[account.id] }
  },
}))

const account = (email) => saveAccount({ kind: 'password', name: 'Me', email, username: email, imap: { host: 'localhost', port: 143 }, smtp: { host: 'localhost', port: 25 } })
let work
let home

beforeEach(() => {
  hosts.rules = {}
  hosts.refuse = new Set()
  hosts.gmail = new Set()
  hosts.failDelete = new Set()
  work = account('me@work.example')
  home = account('me@home.example')
})
afterEach(() => resetData())

describe('blocking someone', () => {
  it('makes a filter sending their mail to Trash, read, in every account, and unblocking takes them away', async () => {
    hosts.rules[work.id] = [{ id: 'f0', when: { from: 'boss@work.example' }, then: { star: true } }]
    expect(await block(' Spam@Pushy.example ')).toEqual({ blocked: true, failed: [] })
    expect(hosts.rules[work.id].at(-1)).toEqual({ id: 'f2', when: { sender: 'spam@pushy.example' }, then: { trash: true, read: true } })
    expect(hosts.rules[home.id]).toEqual([{ id: 'f1', when: { sender: 'spam@pushy.example' }, then: { trash: true, read: true } }])
    expect(settings().blocked).toEqual({ 'spam@pushy.example': [{ accountId: work.id, id: 'f2' }, { accountId: home.id, id: 'f1' }] })

    expect(await unblock('spam@pushy.example')).toEqual({ failed: [] })
    expect(hosts.rules[work.id].map((r) => r.id)).toEqual(['f0'])
    expect(hosts.rules[home.id]).toEqual([])
    expect(settings().blocked).toEqual({})
  })

  it('says which accounts would not take the filter', async () => {
    hosts.refuse.add(home.id)
    expect(await block('spam@pushy.example')).toEqual({ blocked: true, failed: [{ email: 'me@home.example', error: 'Google hasn’t allowed Dispatch to change filters.' }] })
    expect(settings().blocked['spam@pushy.example']).toEqual([{ accountId: work.id, id: 'f1' }])
  })

  it('takes away the filter it made, not one just like it the user had made', async () => {
    hosts.gmail.add(work.id)
    hosts.rules[work.id] = [{ id: 'mine', when: { from: 'spam@pushy.example' }, then: { trash: true } }]
    await block('spam@pushy.example')
    expect(hosts.rules[work.id].map((r) => r.id)).toEqual(['f2', 'mine'])
    expect(settings().blocked['spam@pushy.example']).toContainEqual({ accountId: work.id, id: 'f2' })
    await unblock('spam@pushy.example')
    expect(hosts.rules[work.id].map((r) => r.id)).toEqual(['mine'])
  })

  it('keeps what it made when someone is blocked again, so unblocking takes every filter away', async () => {
    await block('spam@pushy.example')
    // Blocked again: the filters are there, so none is made twice, and the ones made first are still named.
    expect(await block('spam@pushy.example')).toEqual({ blocked: true, failed: [] })
    expect(hosts.rules[work.id]).toHaveLength(1)
    expect(hosts.rules[home.id]).toHaveLength(1)
    expect(settings().blocked['spam@pushy.example']).toEqual([{ accountId: work.id, id: 'f1' }, { accountId: home.id, id: 'f1' }])
    await unblock('spam@pushy.example')
    expect(hosts.rules[work.id]).toEqual([])
    expect(hosts.rules[home.id]).toEqual([])
  })

  it('remembers the filter that would not go, so unblocking can be tried again', async () => {
    await block('spam@pushy.example')
    // The host of one account fails to delete.
    hosts.failDelete = new Set([home.id])
    expect(await unblock('spam@pushy.example')).toEqual({ failed: [{ accountId: home.id, error: 'The host is not answering.' }] })
    expect(hosts.rules[work.id]).toEqual([])
    expect(settings().blocked).toEqual({ 'spam@pushy.example': [{ accountId: home.id, id: 'f1' }] })
    hosts.failDelete.clear()
    expect(await unblock('spam@pushy.example')).toEqual({ failed: [] })
    expect(hosts.rules[home.id]).toEqual([])
    expect(settings().blocked).toEqual({})
  })

  it('unblocks someone blocked before blocks matched the address exactly', async () => {
    hosts.rules[work.id] = [{ id: 'old', when: { from: 'spam@pushy.example' }, then: { trash: true } }]
    updateSettings({ blocked: { 'spam@pushy.example': [{ accountId: work.id, id: 'old' }] } })
    expect(await unblock('spam@pushy.example')).toEqual({ failed: [] })
    expect(hosts.rules[work.id]).toEqual([])
    expect(settings().blocked).toEqual({})
  })

  it('forgets the blocks of an account that is removed, and unblocks one that was left behind', async () => {
    await block('spam@pushy.example')
    removeAccount(home.id)
    expect(settings().blocked).toEqual({ 'spam@pushy.example': [{ accountId: work.id, id: 'f1' }] })
    // Settings saved before accounts took them along still name it.
    updateSettings({ blocked: { 'spam@pushy.example': [{ accountId: work.id, id: 'f1' }, { accountId: 'gone', id: 'f9' }] } })
    expect(await unblock('spam@pushy.example')).toEqual({ failed: [] })
    expect(settings().blocked).toEqual({})
  })
})
