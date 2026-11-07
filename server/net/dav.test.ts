import { describe, expect, it, vi } from 'vitest'
import { syncedOrByEtags } from './dav.ts'

const refused = (status: number) => Object.assign(new Error(`Answered ${status}.`), { status })

describe('syncedOrByEtags', () => {
  it('goes by ETags for a collection read so before', async () => {
    const bySync = vi.fn()
    expect(await syncedOrByEtags('etags', bySync, async () => 'etags')).toBe('etags')
    expect(bySync).not.toHaveBeenCalled()
  })

  it('reads the collection whole by sync-collection where its token is no longer valid, else by ETags', async () => {
    const bySync = vi.fn(async (token: string | null) => (token ? Promise.reject(refused(409)) : 'whole'))
    expect(await syncedOrByEtags('t1', bySync, async () => 'etags')).toBe('whole')
    expect(bySync.mock.calls).toEqual([['t1'], [null]])
    expect(await syncedOrByEtags('t1', async () => Promise.reject(refused(403)), async () => 'etags')).toBe('etags')
  })

  it('goes by ETags on a server without sync-collection, but not past a refused password', async () => {
    expect(await syncedOrByEtags(null, async () => Promise.reject(refused(501)), async () => 'etags')).toBe('etags')
    await expect(syncedOrByEtags(null, async () => Promise.reject(refused(401)), async () => 'etags')).rejects.toThrow('Answered 401.')
    await expect(syncedOrByEtags(null, async () => Promise.reject(new Error('Could not reach it.')), async () => 'etags')).rejects.toThrow('Could not reach it.')
  })
})
