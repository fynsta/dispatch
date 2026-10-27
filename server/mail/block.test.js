import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.js'
import { removeAccount, saveAccount, settings, updateSettings } from '../accounts/accounts.js'
import { onWrite, reset, settled } from '../contacts/writing.js'
import { block, unblock } from './block.js'

// Each account's host keeps its filters; here a list per account, and one account whose host refuses.
// `gmail` hosts read a block back with the address in `from`, as Gmail does.
// `away` hosts can't be reached; `held` holds every host's answer until let go.
const hosts = vi.hoisted(() => ({ rules: {}, refuse: new Set(), gmail: new Set(), failDelete: new Set(), away: new Set(), held: null }))
const unreachable = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
vi.mock('./mailbox.js', () => ({
  filters: async (account) => {
    await hosts.held
    if (hosts.away.has(account.id)) throw unreachable()
    return { rules: [...(hosts.rules[account.id] ?? [])] }
  },
  saveFilter: async (account, rule) => {
    if (hosts.refuse.has(account.id)) throw new Error('Google hasn’t allowed Dispatch to change filters.')
    const rules = (hosts.rules[account.id] ??= [])
    const when = hosts.gmail.has(account.id) ? { from: rule.when.sender } : rule.when
    // Gmail lists its filters by ID, not in the order they were made.
    rules[hosts.gmail.has(account.id) ? 'unshift' : 'push']({ ...rule, when, id: `f${rules.length + 1}` })
    return { rules: [...rules] }
  },
  deleteFilter: async (account, id) => {
    await hosts.held
    if (hosts.away.has(account.id)) throw unreachable()
    if (hosts.failDelete.has(account.id)) throw new Error('The host would not.')
    hosts.rules[account.id] = hosts.rules[account.id].filter((r) => r.id !== id)
    return { rules: hosts.rules[account.id] }
  },
}))

const account = (email) => saveAccount({ kind: 'password', name: 'Me', email, username: email, imap: { host: 'localhost', port: 143 }, smtp: { host: 'localhost', port: 25 } })
let work
let home
let told
let notices

beforeEach(() => {
  hosts.rules = {}
  hosts.refuse = new Set()
  hosts.gmail = new Set()
  hosts.failDelete = new Set()
  hosts.away = new Set()
  hosts.held = null
  work = account('me@work.example')
  home = account('me@home.example')
  told = 0
  notices = []
  onWrite({ changed: () => told++, notice: (text, alert) => notices.push(alert ? `! ${text}` : text) })
})
afterEach(async () => {
  hosts.away.clear()
  await settled()
  reset()
  resetData()
})

/** Blocks or unblocks, and waits for every host to have done it. */
const done = async (result) => (await settled(), result)

describe('blocking someone', () => {
  it('makes a filter sending their mail to Trash, read, in every account, and unblocking takes them away', async () => {
    hosts.rules[work.id] = [{ id: 'f0', when: { from: 'boss@work.example' }, then: { star: true } }]
    expect(await done(block(' Spam@Pushy.example '))).toEqual({ blocked: true })
    expect(hosts.rules[work.id].at(-1)).toEqual({ id: 'f2', when: { sender: 'spam@pushy.example' }, then: { trash: true, read: true } })
    expect(hosts.rules[home.id]).toEqual([{ id: 'f1', when: { sender: 'spam@pushy.example' }, then: { trash: true, read: true } }])
    expect(settings().blocked['spam@pushy.example']).toEqual(expect.arrayContaining([{ accountId: work.id, id: 'f2' }, { accountId: home.id, id: 'f1' }]))

    await done(unblock('spam@pushy.example'))
    expect(hosts.rules[work.id].map((r) => r.id)).toEqual(['f0'])
    expect(hosts.rules[home.id]).toEqual([])
    expect(settings().blocked).toEqual({})
    expect(notices).toEqual([])
  })

  it('blocks at once, and tells every window, while the hosts take their time', async () => {
    let letGo
    hosts.held = new Promise((resolve) => (letGo = resolve))
    expect(block('spam@pushy.example')).toEqual({ blocked: true })
    expect(settings().blocked).toEqual({ 'spam@pushy.example': [] })
    expect(told).toBe(1)
    expect(hosts.rules).toEqual({})
    letGo()
    await settled()
    expect(settings().blocked['spam@pushy.example']).toHaveLength(2)
    expect(settings().peopleWaiting).toEqual([])
  })

  it('says which accounts would not take the filter, and stays blocked in the others', async () => {
    hosts.refuse.add(home.id)
    await done(block('spam@pushy.example'))
    expect(settings().blocked['spam@pushy.example']).toEqual([{ accountId: work.id, id: 'f1' }])
    expect(notices).toEqual(['me@home.example would not block spam@pushy.example: Google hasn’t allowed Dispatch to change filters.'])
  })

  it('isn’t blocked where no account would take the filter', async () => {
    hosts.refuse = new Set([work.id, home.id])
    await done(block('spam@pushy.example'))
    expect(settings().blocked).toEqual({})
    expect(notices).toHaveLength(2)
  })

  it('waits for an account that can’t be reached, and makes its filter once it can', async () => {
    hosts.away.add(home.id)
    await done(block('spam@pushy.example'))
    expect(settings().blocked['spam@pushy.example']).toEqual([{ accountId: work.id, id: 'f1' }])
    expect(notices).toEqual(['me@home.example can’t be reached. Dispatch makes your change once it can.'])
    expect(settings().peopleWaiting).toHaveLength(1)
    // As at the next start, or a minute later.
    hosts.away.clear()
    const { resume } = await import('../contacts/writing.js')
    resume()
    await settled()
    expect(settings().blocked['spam@pushy.example']).toEqual([{ accountId: work.id, id: 'f1' }, { accountId: home.id, id: 'f1' }])
    expect(hosts.rules[work.id]).toHaveLength(1)
    expect(notices.at(-1)).toBe('me@home.example is back. What you changed meanwhile is done.')
  })

  it('says nothing of an account the windows show offline already', async () => {
    const reach = await import('./reach.js')
    reach.wentDown(home.id)
    hosts.away.add(home.id)
    await done(block('spam@pushy.example'))
    expect(settings().peopleWaiting).toHaveLength(1)
    hosts.away.clear()
    reach.cameBack(home.id)
    const { resume } = await import('../contacts/writing.js')
    resume()
    await settled()
    expect(settings().blocked['spam@pushy.example']).toHaveLength(2)
    expect(notices).toEqual([])
    reach.reset()
  })

  it('unblocking while the block waits calls it off, and takes away what it made', async () => {
    hosts.away.add(home.id)
    await done(block('spam@pushy.example'))
    unblock('spam@pushy.example')
    expect(settings().blocked).toEqual({})
    await settled()
    hosts.away.clear()
    const { resume } = await import('../contacts/writing.js')
    resume()
    await settled()
    expect(hosts.rules[work.id]).toEqual([])
    expect(hosts.rules[home.id] ?? []).toEqual([])
    expect(settings().peopleWaiting).toEqual([])
  })

  it('takes away a filter made after it was unblocked, as the block was being done', async () => {
    let letGo
    hosts.held = new Promise((resolve) => (letGo = resolve))
    block('spam@pushy.example')
    await Promise.resolve()
    unblock('spam@pushy.example')
    expect(settings().blocked).toEqual({})
    letGo()
    await settled()
    expect(hosts.rules[work.id]).toEqual([])
    expect(hosts.rules[home.id]).toEqual([])
    expect(settings().peopleWaiting).toEqual([])
  })

  it('takes away the filter it made, not one just like it the user had made', async () => {
    hosts.gmail.add(work.id)
    hosts.rules[work.id] = [{ id: 'mine', when: { from: 'spam@pushy.example' }, then: { trash: true } }]
    await done(block('spam@pushy.example'))
    expect(hosts.rules[work.id].map((r) => r.id)).toEqual(['f2', 'mine'])
    expect(settings().blocked['spam@pushy.example']).toContainEqual({ accountId: work.id, id: 'f2' })
    await done(unblock('spam@pushy.example'))
    expect(hosts.rules[work.id].map((r) => r.id)).toEqual(['mine'])
  })

  it('keeps what it made when someone is blocked again, so unblocking takes every filter away', async () => {
    await done(block('spam@pushy.example'))
    // Blocked again: the filters are there, so none is made twice, and the ones made first are still named.
    expect(await done(block('spam@pushy.example'))).toEqual({ blocked: true })
    expect(hosts.rules[work.id]).toHaveLength(1)
    expect(hosts.rules[home.id]).toHaveLength(1)
    expect(settings().blocked['spam@pushy.example']).toHaveLength(2)
    await done(unblock('spam@pushy.example'))
    expect(hosts.rules[work.id]).toEqual([])
    expect(hosts.rules[home.id]).toEqual([])
  })

  it('shows them blocked again where a filter would not go, so unblocking can be tried again', async () => {
    await done(block('spam@pushy.example'))
    // The host of one account refuses to delete.
    hosts.failDelete = new Set([home.id])
    await done(unblock('spam@pushy.example'))
    expect(hosts.rules[work.id]).toEqual([])
    expect(settings().blocked).toEqual({ 'spam@pushy.example': [{ accountId: home.id, id: 'f1' }] })
    expect(notices).toEqual(['! me@home.example would not unblock spam@pushy.example: The host would not.'])
    hosts.failDelete.clear()
    await done(unblock('spam@pushy.example'))
    expect(hosts.rules[home.id]).toEqual([])
    expect(settings().blocked).toEqual({})
  })

  it('unblocks someone blocked before blocks matched the address exactly', async () => {
    hosts.rules[work.id] = [{ id: 'old', when: { from: 'spam@pushy.example' }, then: { trash: true } }]
    updateSettings({ blocked: { 'spam@pushy.example': [{ accountId: work.id, id: 'old' }] } })
    await done(unblock('spam@pushy.example'))
    expect(hosts.rules[work.id]).toEqual([])
    expect(settings().blocked).toEqual({})
  })

  it('forgets the blocks of an account that is removed, and unblocks one that was left behind', async () => {
    await done(block('spam@pushy.example'))
    removeAccount(home.id)
    expect(settings().blocked).toEqual({ 'spam@pushy.example': [{ accountId: work.id, id: 'f1' }] })
    // Settings saved before accounts took them along still name it.
    updateSettings({ blocked: { 'spam@pushy.example': [{ accountId: work.id, id: 'f1' }, { accountId: 'gone', id: 'f9' }] } })
    await done(unblock('spam@pushy.example'))
    expect(settings().blocked).toEqual({})
    expect(notices).toEqual([])
  })
})
