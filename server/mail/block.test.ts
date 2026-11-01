import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { removeAccount, saveAccount } from '../accounts/accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import { onWrite, reset, settled } from '../contacts/writing.ts'
import { block, check, unblock } from './block.ts'

// Each account's host keeps its filters: here a list per account, the shared filter for blocked senders as { id, senders }
// and others as { id }, as mailbox.setBlocked keeps one filter where the host takes them all.
// `refuse` hosts won't take the filter; `away` hosts can't be reached; `held` holds every host's answer until let go.
const hosts = vi.hoisted(() => ({ rules: {}, refuse: new Set(), failDelete: new Set(), away: new Set(), held: null, made: 0 }))
const unreachable = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
vi.mock('./mailbox.ts', () => ({
  setBlocked: async (account, senders, made) => {
    await hosts.held
    if (hosts.away.has(account.id)) throw unreachable()
    if (hosts.refuse.has(account.id)) throw new Error('Google hasn’t allowed Dispatch to change filters.')
    const rules = (hosts.rules[account.id] ??= [])
    const shared = rules.find((r) => r.id === made[0]?.id)
    if (!senders.length) {
      if (shared) rules.splice(rules.indexOf(shared), 1)
      return []
    }
    if (shared) shared.senders = [...senders].sort()
    else rules.push({ id: `b${++hosts.made}`, senders: [...senders].sort() })
    const now = shared ?? rules.at(-1)
    return [{ id: now.id, senders: now.senders }]
  },
  deleteFilter: async (account, id) => {
    await hosts.held
    if (hosts.away.has(account.id)) throw unreachable()
    if (hosts.failDelete.has(account.id)) throw new Error('The host would not.')
    hosts.rules[account.id] = (hosts.rules[account.id] ?? []).filter((r) => r.id !== id)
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
  hosts.failDelete = new Set()
  hosts.made = 0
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
  it('has one filter in each account hold everyone blocked, and unblocking the last takes it away', async () => {
    hosts.rules[work.id] = [{ id: 'f0' }]
    expect(await done(block(' Spam@Pushy.example '))).toEqual({ blocked: true })
    await done(block('more@pushy.example'))
    expect(hosts.rules[work.id]).toEqual([{ id: 'f0' }, { id: 'b1', senders: ['more@pushy.example', 'spam@pushy.example'] }])
    expect(hosts.rules[home.id]).toEqual([{ id: 'b2', senders: ['more@pushy.example', 'spam@pushy.example'] }])
    expect(settings().blocked).toEqual({ 'spam@pushy.example': [], 'more@pushy.example': [] })
    expect(settings().blockFilters[work.id]).toEqual([{ id: 'b1', senders: ['more@pushy.example', 'spam@pushy.example'] }])

    await done(unblock('spam@pushy.example'))
    expect(hosts.rules[home.id]).toEqual([{ id: 'b2', senders: ['more@pushy.example'] }])
    await done(unblock('more@pushy.example'))
    expect(hosts.rules[work.id]).toEqual([{ id: 'f0' }])
    expect(hosts.rules[home.id]).toEqual([])
    expect(settings().blocked).toEqual({})
    expect(settings().blockFilters).toEqual({ [work.id]: [], [home.id]: [] })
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
    expect(hosts.rules[work.id]).toEqual([{ id: 'b1', senders: ['spam@pushy.example'] }])
    expect(settings().peopleWaiting).toEqual([])
  })

  it('says which account would not take the filter, and stays blocked in the others', async () => {
    hosts.refuse.add(home.id)
    await done(block('spam@pushy.example'))
    expect(hosts.rules[work.id]).toEqual([{ id: 'b1', senders: ['spam@pushy.example'] }])
    expect(settings().blocked).toEqual({ 'spam@pushy.example': [] })
    expect(notices).toEqual(['! me@home.example would not change its filters for blocked senders: Google hasn’t allowed Dispatch to change filters.'])
  })

  it('changes each account once for several blocked while it waits, to hold all of them', async () => {
    hosts.away.add(home.id)
    await done(block('a@pushy.example'))
    await done(block('b@pushy.example'))
    expect(settings().peopleWaiting).toHaveLength(1)
    hosts.away.clear()
    const { resume } = await import('../contacts/writing.ts')
    resume()
    await settled()
    expect(hosts.rules[home.id]).toEqual([{ id: 'b2', senders: ['a@pushy.example', 'b@pushy.example'] }])
  })

  it('waits for an account that can’t be reached, and changes its filter once it can', async () => {
    hosts.away.add(home.id)
    await done(block('spam@pushy.example'))
    expect(hosts.rules[work.id]).toEqual([{ id: 'b1', senders: ['spam@pushy.example'] }])
    expect(notices).toEqual(['me@home.example can’t be reached. Dispatch makes your change once it can.'])
    expect(settings().peopleWaiting).toHaveLength(1)
    // As at the next start, or a minute later.
    hosts.away.clear()
    const { resume } = await import('../contacts/writing.ts')
    resume()
    await settled()
    expect(hosts.rules[home.id]).toEqual([{ id: 'b2', senders: ['spam@pushy.example'] }])
    expect(notices.at(-1)).toBe('me@home.example is back. What you changed meanwhile is done.')
  })

  it('says nothing of an account the windows show offline already', async () => {
    const reach = await import('../reach.ts')
    reach.wentDown(home.id)
    hosts.away.add(home.id)
    await done(block('spam@pushy.example'))
    expect(settings().peopleWaiting).toHaveLength(1)
    hosts.away.clear()
    reach.cameBack(home.id)
    const { resume } = await import('../contacts/writing.ts')
    resume()
    await settled()
    expect(hosts.rules[home.id]).toHaveLength(1)
    expect(notices).toEqual([])
    reach.reset()
  })

  it('unblocking while the block waits leaves no filter', async () => {
    hosts.away.add(home.id)
    await done(block('spam@pushy.example'))
    unblock('spam@pushy.example')
    expect(settings().blocked).toEqual({})
    await settled()
    hosts.away.clear()
    const { resume } = await import('../contacts/writing.ts')
    resume()
    await settled()
    expect(hosts.rules[work.id]).toEqual([])
    expect(hosts.rules[home.id] ?? []).toEqual([])
    expect(settings().peopleWaiting).toEqual([])
  })

  it('takes away a filter made as it was unblocked, while the block was being done', async () => {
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

  it('makes no second filter when someone is blocked again', async () => {
    await done(block('spam@pushy.example'))
    expect(await done(block('spam@pushy.example'))).toEqual({ blocked: true })
    expect(hosts.rules[work.id]).toEqual([{ id: 'b1', senders: ['spam@pushy.example'] }])
    expect(hosts.rules[home.id]).toHaveLength(1)
  })

  it('stays blocked in the other accounts when one is removed, which takes its filters with it', async () => {
    await done(block('spam@pushy.example'))
    removeAccount(home.id)
    expect(settings().blocked).toEqual({ 'spam@pushy.example': [] })
    expect(Object.keys(settings().blockFilters)).toEqual([work.id])
    await done(unblock('spam@pushy.example'))
    expect(hosts.rules[work.id]).toEqual([])
    expect(notices).toEqual([])
  })
})

describe('blocks made before blocked senders shared a filter', () => {
  const old = () => {
    hosts.rules[work.id] = [{ id: 'old1' }, { id: 'old2' }, { id: 'mine' }]
    hosts.rules[home.id] = [{ id: 'old3' }]
    updateSettings({
      blocked: {
        'a@pushy.example': [{ accountId: work.id, id: 'old1' }, { accountId: home.id, id: 'old3' }],
        'b@pushy.example': [{ accountId: work.id, id: 'old2' }],
      },
    })
  }

  it('go at the start, once the shared filter holds who they blocked', async () => {
    old()
    check()
    await settled()
    expect(hosts.rules[work.id]).toEqual([{ id: 'mine' }, { id: 'b1', senders: ['a@pushy.example', 'b@pushy.example'] }])
    expect(hosts.rules[home.id]).toEqual([{ id: 'b2', senders: ['a@pushy.example', 'b@pushy.example'] }])
    expect(settings().blocked).toEqual({ 'a@pushy.example': [], 'b@pushy.example': [] })
    // Once done, the next start has nothing to do.
    check()
    expect(settings().peopleWaiting).toEqual([])
  })

  it('go with someone unblocked, even before the start brought the rest over', async () => {
    old()
    await done(unblock('a@pushy.example'))
    expect(hosts.rules[work.id]).toEqual([{ id: 'mine' }, { id: 'b1', senders: ['b@pushy.example'] }])
    expect(hosts.rules[home.id]).toEqual([{ id: 'b2', senders: ['b@pushy.example'] }])
    expect(settings().blocked).toEqual({ 'b@pushy.example': [] })
  })

  it('are left where a host would not delete them, as the shared filter blocks them anyway', async () => {
    old()
    hosts.failDelete.add(home.id)
    check()
    await settled()
    expect(hosts.rules[home.id]).toEqual([{ id: 'old3' }, { id: 'b2', senders: ['a@pushy.example', 'b@pushy.example'] }])
    expect(settings().blocked['a@pushy.example']).toEqual([])
    expect(notices).toEqual([])
  })

  it('that waited when Dispatch quit are done the new way', async () => {
    hosts.rules[work.id] = [{ id: 'old1' }]
    updateSettings({
      blocked: { 'b@pushy.example': [] },
      peopleWaiting: [
        { id: 'w1', kind: 'unblock', line: 'block a@pushy.example', address: 'a@pushy.example', entries: [{ accountId: work.id, id: 'old1' }] },
        { id: 'w2', kind: 'block', line: 'block b@pushy.example', address: 'b@pushy.example' },
      ],
    })
    const { resume } = await import('../contacts/writing.ts')
    resume()
    await settled()
    expect(hosts.rules[work.id]).toEqual([{ id: 'b1', senders: ['b@pushy.example'] }])
    expect(hosts.rules[home.id]).toEqual([{ id: 'b2', senders: ['b@pushy.example'] }])
    expect(settings().peopleWaiting).toEqual([])
  })

  it('reach an account added since someone was blocked, at the start', async () => {
    await done(block('spam@pushy.example'))
    const added = account('me@new.example')
    check()
    await settled()
    expect(hosts.rules[added.id]).toEqual([{ id: 'b3', senders: ['spam@pushy.example'] }])
  })
})
