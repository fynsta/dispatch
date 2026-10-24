import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../test/electron.js'
import { saveAccount } from './accounts.js'
import { forgetGroupAddresses, groupAddresses } from './groups.js'

// Whether each Microsoft account may read whom it writes to (People.Read), and what Graph's /me/people has.
const oauth = vi.hoisted(() => ({ mayUse: vi.fn(), accessToken: vi.fn(async (account) => `token-${account.email}`) }))
vi.mock('./oauth.js', async (importOriginal) => ({ ...(await importOriginal()), ...oauth }))
let people
const fetch = vi.fn(async (url, init) => {
  const asker = init.headers.authorization.replace('Bearer token-', '')
  return { ok: true, status: 200, json: async () => ({ value: people[asker] ?? [] }) }
})

const microsoft = (email, fields = {}) => saveAccount({ kind: 'microsoft', name: '', email, username: email, imap: {}, smtp: {}, ...fields })
const group = (name, address, subclass) => ({ displayName: name, scoredEmailAddresses: [{ address }], personType: { class: 'Group', subclass } })

beforeEach(() => {
  people = {}
  oauth.mayUse.mockResolvedValue(true)
  vi.stubGlobal('fetch', fetch)
  forgetGroupAddresses()
})
afterEach(() => {
  resetData()
  vi.unstubAllGlobals()
  fetch.mockClear()
})

describe('groupAddresses', () => {
  it('has the groups and distribution lists Graph’s /me/people has, asked for groups alone', async () => {
    microsoft('me@work.org')
    people['me@work.org'] = [group('Team', 'Team@work.org', 'UnifiedGroup'), group('All staff', 'all@work.org', 'PublicDistributionList')]
    expect(await groupAddresses()).toEqual([
      { address: 'team@work.org', name: 'Team', kind: 'microsoft365', size: null },
      { address: 'all@work.org', name: 'All staff', kind: 'distribution', size: null },
    ])
    const url = new URL(fetch.mock.calls[0][0])
    expect(url.pathname).toBe('/v1.0/me/people')
    expect(url.searchParams.get('$filter')).toBe("personType/class eq 'Group'")
    expect(oauth.accessToken).toHaveBeenCalledWith(expect.objectContaining({ email: 'me@work.org' }), 'https://graph.microsoft.com/People.Read')
  })

  it('asks no account that hasn’t allowed it, and no shared mailbox', async () => {
    const me = microsoft('me@work.org')
    microsoft('info@work.org', { via: me.id })
    oauth.mayUse.mockResolvedValue(false)
    expect(await groupAddresses()).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    expect(oauth.mayUse).toHaveBeenCalledTimes(1)
  })

  it('keeps them half an hour, each address once, and asks again once forgotten', async () => {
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

  it('has none from an account Graph refuses, and the others’ still', async () => {
    microsoft('me@work.org')
    microsoft('me@other.org')
    people['me@other.org'] = [group('Team', 'team@other.org', 'UnifiedGroup')]
    fetch.mockImplementationOnce(async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'Access is denied.' } }) }))
    expect((await groupAddresses()).map((g) => g.address)).toEqual(['team@other.org'])
  })
})
