import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { listAccounts, saveAccount } from '../accounts/accounts.ts'
import * as oauth from '../accounts/oauth.ts'
import { forgetGroupAddresses, groupAddresses, groupMembers, learntGroups, membersAllowed } from './groupAddresses.ts'

vi.mock('../accounts/oauth.ts', { spy: true })
let people
let directory
const fetch = vi.fn(async (url, init) => {
  const asker = init.headers.authorization.replace('Bearer token-', '')
  const { pathname, searchParams } = new URL(url)
  const ok = (body) => Response.json(body)
  if (pathname === '/v1.0/groups') {
    const mail = searchParams.get('$filter').match(/^mail eq '(.*)'$/)[1]
    return ok({ value: directory.filter((g) => g.mail === mail).map((g) => ({ id: g.id })) })
  }
  const members = pathname.match(/^\/v1\.0\/groups\/([^/]+)\/members$/)
  if (members) {
    const all = directory.find((g) => g.id === members[1]).members
    const from = Number(searchParams.get('skip') ?? 0)
    const next = from + 2 < all.length ? `https://graph.microsoft.com/v1.0/groups/${members[1]}/members?skip=${from + 2}` : undefined
    return ok({ value: all.slice(from, from + 2), ...(next && { '@odata.nextLink': next }) })
  }
  return ok({ value: people[asker] ?? [] })
})

const microsoft = (email, fields = {}) => saveAccount({ kind: 'microsoft', name: '', email, username: email, imap: {}, smtp: {}, ...fields })
const group = (name, address, subclass) => ({ displayName: name, scoredEmailAddresses: [{ address }], personType: { class: 'Group', subclass } })

beforeEach(() => {
  people = {}
  directory = []
  standIn(oauth, { mayUse: async () => true, accessToken: async (account) => `token-${account.email}` })
  vi.stubGlobal('fetch', fetch)
  forgetGroupAddresses()
})
afterEach(() => {
  resetData()
  vi.unstubAllGlobals()
  fetch.mockClear()
})

describe('groupAddresses', () => {
  it('has the groups and distribution lists Graph’s /me/people has', async () => {
    microsoft('me@work.org')
    people['me@work.org'] = [group('Team', 'Team@work.org', 'UnifiedGroup'), group('All staff', 'all@work.org', 'PublicDistributionList')]
    const me = listAccounts()[0].id
    expect(await groupAddresses()).toEqual([
      { address: 'team@work.org', name: 'Team', kind: 'microsoft365', size: null, account: me },
      { address: 'all@work.org', name: 'All staff', kind: 'distribution', size: null, account: me },
    ])
    const url = new URL(fetch.mock.calls[0][0])
    expect(url.pathname).toBe('/v1.0/me/people')
    expect(url.searchParams.get('$filter')).toBe("personType/class eq 'Group'")
    expect(oauth.accessToken).toHaveBeenCalledWith(expect.objectContaining({ email: 'me@work.org' }), 'https://graph.microsoft.com/People.Read')
  })

  it('asks no account that hasn’t allowed it', async () => {
    const me = microsoft('me@work.org')
    microsoft('info@work.org', { via: me.id })
    vi.mocked(oauth.mayUse).mockResolvedValue(false)
    expect(await groupAddresses()).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    expect(oauth.mayUse).toHaveBeenCalledTimes(1)
  })

  it('keeps them half an hour', async () => {
    microsoft('me@work.org')
    microsoft('me@other.org')
    people['me@work.org'] = [group('Team', 'team@work.org', 'UnifiedGroup')]
    people['me@other.org'] = [group('Team again', 'team@work.org', 'UnifiedGroup')]
    expect((await groupAddresses()).map((g) => g.name)).toEqual(['Team'])
    await groupAddresses()
    expect(fetch).toHaveBeenCalledTimes(2)
    forgetGroupAddresses()
    await groupAddresses()
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('answers with the ones it has while it asks again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      microsoft('me@work.org')
      people['me@work.org'] = [group('Team', 'team@work.org', 'UnifiedGroup')]
      expect((await groupAddresses()).map((g) => g.name)).toEqual(['Team'])
      const answers = fetch.getMockImplementation()
      const { promise: renamed, resolve: rename } = Promise.withResolvers()
      fetch.mockImplementationOnce((...asked) => renamed.then(() => answers(...asked)))
      vi.setSystemTime(Date.now() + 31 * 60_000)
      expect((await groupAddresses()).map((g) => g.name)).toEqual(['Team'])
      people['me@work.org'] = [group('Team renamed', 'team@work.org', 'UnifiedGroup')]
      rename()
      await vi.waitFor(async () => expect((await groupAddresses()).map((g) => g.name)).toEqual(['Team renamed']))
    } finally {
      vi.useRealTimers()
    }
  })

  it('has none from an account Graph refuses', async () => {
    microsoft('me@work.org')
    microsoft('me@other.org')
    people['me@other.org'] = [group('Team', 'team@other.org', 'UnifiedGroup')]
    fetch.mockImplementationOnce(async () => Response.json({ error: { message: 'Access is denied.' } }, { status: 403 }))
    expect((await groupAddresses()).map((g) => g.address)).toEqual(['team@other.org'])
  })

  it('asks again within the minute for an account Graph could not answer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      microsoft('me@work.org')
      people['me@work.org'] = [group('Team', 'team@work.org', 'UnifiedGroup')]
      fetch.mockImplementationOnce(async () => {
        throw new TypeError('fetch failed')
      })
      expect(await groupAddresses()).toEqual([])
      vi.setSystemTime(Date.now() + 61_000)
      expect((await groupAddresses()).map((g) => g.address)).toEqual(['team@work.org'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('who is in a Microsoft group', () => {
  const MEMBERS = ['https://graph.microsoft.com/GroupMember.Read.All', 'https://graph.microsoft.com/User.ReadBasic.All']

  beforeEach(() => {
    microsoft('me@work.org')
    people['me@work.org'] = [group('Team', 'team@work.org', 'UnifiedGroup')]
    directory = [
      {
        id: 'g1',
        mail: 'team@work.org',
        members: [
          { displayName: 'Anna Weber', mail: 'Anna@work.org' },
          { displayName: 'A printer', mail: null },
          { displayName: 'Me', mail: 'me@work.org' },
        ],
      },
    ]
  })

  it('is found by the group’s address once an admin has allowed it', async () => {
    expect(await groupMembers('Team@work.org')).toEqual([
      { name: 'Anna Weber', address: 'anna@work.org' },
      { name: 'Me', address: 'me@work.org' },
    ])
    expect(oauth.mayUse).toHaveBeenCalledWith(expect.objectContaining({ email: 'me@work.org' }), MEMBERS)
    expect(oauth.accessToken).toHaveBeenCalledWith(expect.objectContaining({ email: 'me@work.org' }), MEMBERS.join(' '))
    await groupMembers('team@work.org')
    expect(fetch.mock.calls.filter(([url]) => url.includes('/members')).length).toBe(2)
  })

  it('is unknown until the account may read it', async () => {
    vi.mocked(oauth.mayUse).mockImplementation(async (account, scopes) => scopes.includes('https://graph.microsoft.com/People.Read'))
    expect(await groupMembers('team@work.org')).toBeNull()
    expect(await membersAllowed('team@work.org')).toEqual({ account: listAccounts()[0].id, allowed: false })
    expect(await membersAllowed('nobody@work.org')).toBeNull()
    expect(fetch.mock.calls.some(([url]) => url.includes('/groups'))).toBe(false)
  })

  it('is asked again within the minute after a failed ask, not after an hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await groupAddresses()
      fetch.mockImplementationOnce(async () => {
        throw new TypeError('fetch failed')
      })
      expect(await groupMembers('team@work.org')).toBeNull()
      vi.setSystemTime(Date.now() + 61_000)
      expect((await groupMembers('team@work.org')).map((m) => m.address)).toEqual(['anna@work.org', 'me@work.org'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('is unknown for an address Graph has no group for', async () => {
    directory = []
    expect(await groupMembers('team@work.org')).toBeNull()
  })
})

describe('group addresses learnt from mail', () => {
  const own = new Set(['me@work.org'])
  const mail = (from, ...to) => ({ from: { address: from }, to: to.map((t) => (typeof t === 'string' ? { name: '', address: t } : t)), date: '2026-10-01' })

  it('are where mail came to you without naming you', () => {
    expect(
      learntGroups(
        [
          mail('anna@x.de', { name: 'Hiking', address: 'hiking@googlegroups.com' }),
          mail('ben@y.de', { name: 'Hiking club', address: 'hiking@googlegroups.com' }, 'carla@z.de'),
          mail('carla@z.de', { name: 'Hiking', address: 'hiking@googlegroups.com' }),
        ],
        own,
      ),
    ).toEqual([{ address: 'hiking@googlegroups.com', name: 'Hiking', kind: 'learnt', size: null }])
  })

  it('are not mail to you or from you alone', () => {
    expect(
      learntGroups(
        [
          mail('anna@x.de', 'team@x.de', 'me@work.org'),
          mail('ben@y.de', 'team@x.de', 'me@work.org'),
          mail('me@work.org', 'board@x.de'),
          mail('dora@x.de', 'board@x.de'),
          mail('client@a.de', 'partner@b.de'),
          mail('client@a.de', 'partner@b.de'),
          mail('news@shop.example', 'news@shop.example'),
          mail('news@shop.example', 'news@shop.example'),
        ],
        own,
      ),
    ).toEqual([])
  })
})
