import { afterEach, describe, expect, it, vi } from 'vitest'
import { platform, resetData } from '../../test/platform.ts'
import { forgetChanges, googleList, graphDelta, seldom } from './changes.ts'
import * as db from './db.ts'

/** changes.ts as Dispatch has it after a restart: nothing in memory, contacts.db opened anew. */
async function restarted() {
  db.close()
  vi.resetModules()
  ;(await import('../platform.ts')).setPlatform(platform)
  return import('./changes.ts')
}

afterEach(() => {
  forgetChanges('a1')
  db.close()
  resetData()
})

describe('what seldom changes, as Google’s labels', () => {
  it('is read once an hour, again at once when what it hangs on changed, and after Dispatch writes to the account', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      let n = 0
      const read = vi.fn(async () => ++n)
      expect(await seldom('a1', 'labels', 'm1', read)).toBe(1)
      expect(await seldom('a1', 'labels', 'm1', read)).toBe(1)
      const again = await restarted()
      expect(await again.seldom('a1', 'labels', 'm1', read)).toBe(1)
      expect(await again.seldom('a1', 'labels', 'm2', read)).toBe(2)
      vi.advanceTimersByTime(3600_000)
      expect(await again.seldom('a1', 'labels', 'm2', read)).toBe(3)
      again.forgetChanges('a1')
      expect(await again.seldom('a1', 'labels', 'm2', read)).toBe(4)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Google’s contacts by their sync token', () => {
  it('reads them whole the first time, then only what changed, taking out who was deleted', async () => {
    const get = vi.fn(async (params: string[][]) => {
      const asked = Object.fromEntries(params)
      if (asked.requestSyncToken) return asked.pageToken ? { connections: [{ resourceName: 'people/b', names: ['Ben'] }], nextSyncToken: 't1' } : { connections: [{ resourceName: 'people/a', names: ['Anna'] }], nextPageToken: 'p2' }
      expect(asked.syncToken).toBe('t1')
      return { connections: [{ resourceName: 'people/a', names: ['Anna Weber'] }, { resourceName: 'people/b', metadata: { deleted: true } }, { resourceName: 'people/c', names: ['Clara'] }], nextSyncToken: 't2' }
    })
    expect((await googleList('a1', 'connections', 'connections', get)).map((p) => p.names[0])).toEqual(['Anna', 'Ben'])
    expect((await googleList('a1', 'connections', 'connections', get)).map((p) => p.names[0])).toEqual(['Anna Weber', 'Clara'])
    expect(get).toHaveBeenCalledTimes(3)
  })

  it('asks only what changed after a restart, too', async () => {
    const get = vi.fn(async (params: string[][]) => (Object.fromEntries(params).syncToken === 't1' ? { connections: [{ resourceName: 'people/b', names: ['Ben'] }], nextSyncToken: 't2' } : { connections: [{ resourceName: 'people/a', names: ['Anna'] }], nextSyncToken: 't1' }))
    await googleList('a1', 'connections', 'connections', get)
    expect((await (await restarted()).googleList('a1', 'connections', 'connections', get)).map((p) => p.names[0])).toEqual(['Anna', 'Ben'])
    expect(get.mock.calls.at(-1)![0]).toContainEqual(['syncToken', 't1'])
  })

  it('reads them whole again once Google no longer knows the token, and after the account is forgotten', async () => {
    let calls = 0
    const get = vi.fn(async (params: string[][]) => {
      calls++
      if (Object.fromEntries(params).syncToken) throw Object.assign(new Error('Sync token is expired.'), { status: 400, reasons: ['EXPIRED_SYNC_TOKEN'] })
      return { connections: [{ resourceName: `people/${calls}` }], nextSyncToken: 't' }
    })
    await googleList('a1', 'connections', 'connections', get)
    expect((await googleList('a1', 'connections', 'connections', get)).map((p) => p.resourceName)).toEqual(['people/3'])
    forgetChanges('a1')
    await googleList('a1', 'connections', 'connections', get)
    expect(get.mock.calls.at(-1)![0]).toContainEqual(['requestSyncToken', 'true'])
  })

  it('reads them whole again when Google refuses the token as an invalid argument, which it says of a token it can’t read', async () => {
    let calls = 0
    const get = vi.fn(async (params: string[][]) => {
      calls++
      if (Object.fromEntries(params).syncToken) throw Object.assign(new Error('Request contains an invalid argument.'), { status: 400, reasons: [] })
      return { connections: [{ resourceName: `people/${calls}` }], nextSyncToken: 't' }
    })
    await googleList('a1', 'connections', 'connections', get)
    expect((await googleList('a1', 'connections', 'connections', get)).map((p) => p.resourceName)).toEqual(['people/3'])
  })

  it('doesn’t read them again when a whole read fails', async () => {
    const get = vi.fn(async () => Promise.reject(Object.assign(new Error('Request contains an invalid argument.'), { status: 400, reasons: [] })))
    await expect(googleList('a1', 'connections', 'connections', get)).rejects.toThrow('invalid argument')
    expect(get).toHaveBeenCalledTimes(1)
  })
})

describe('Outlook’s contacts by Graph’s delta', () => {
  const first = 'https://graph.microsoft.com/v1.0/me/contactFolders/f1/contacts/delta?$select=id'
  it('reads a folder whole the first time, then only what changed, taking out what was removed', async () => {
    const get = vi.fn(async (url: string) => {
      if (url === first) return { value: [{ id: '1', displayName: 'Anna' }], '@odata.nextLink': 'next' }
      if (url === 'next') return { value: [{ id: '2', displayName: 'Ben' }], '@odata.deltaLink': 'delta1' }
      expect(url).toBe('delta1')
      return { value: [{ id: '1', '@removed': { reason: 'deleted' } }, { id: '2', displayName: 'Ben Fischer' }], '@odata.deltaLink': 'delta2' }
    })
    expect((await graphDelta('a1', 'f1', first, get)).map((c) => c.displayName)).toEqual(['Anna', 'Ben'])
    expect((await graphDelta('a1', 'f1', first, get)).map((c) => c.displayName)).toEqual(['Ben Fischer'])
  })

  it('asks only what changed after a restart, too', async () => {
    const get = vi.fn(async (url: string) => (url === 'delta1' ? { value: [{ id: '2', displayName: 'Ben' }], '@odata.deltaLink': 'delta2' } : { value: [{ id: '1', displayName: 'Anna' }], '@odata.deltaLink': 'delta1' }))
    await graphDelta('a1', 'f1', first, get)
    expect((await (await restarted()).graphDelta('a1', 'f1', first, get)).map((c) => c.displayName)).toEqual(['Anna', 'Ben'])
    expect(get).toHaveBeenLastCalledWith('delta1')
  })

  it('reads the folder whole again where Graph no longer knows the delta link', async () => {
    const get = vi.fn(async (url: string) => {
      if (url === 'delta1') throw Object.assign(new Error('Gone'), { status: 410 })
      return { value: [{ id: String(get.mock.calls.length), displayName: 'Anna' }], '@odata.deltaLink': 'delta1' }
    })
    await graphDelta('a1', 'f1', first, get)
    expect((await graphDelta('a1', 'f1', first, get)).map((c) => c.id)).toEqual(['3'])
  })
})
