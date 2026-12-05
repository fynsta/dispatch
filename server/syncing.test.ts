import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectTo } from '../test/connections.ts'
import { reset } from './net/reach.ts'
import { stopAll } from './scheduler.ts'
import { applyChanges, dueAgain, failed, fetched, fetchInto, keepRows, listEach, occasionally, rounds } from './syncing.ts'

const KIND = { area: 'things', table: 'lists', one: 'list', many: 'lists' } as const
let db: DatabaseSync
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE lists (id TEXT PRIMARY KEY, source TEXT NOT NULL, remote TEXT, name TEXT NOT NULL, color TEXT, writable INTEGER NOT NULL DEFAULT 0,
    cursor TEXT, checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT)`)
})
afterEach(() => {
  reset()
  db.close()
  stopAll()
  vi.useRealTimers()
})

const row = (id: string) => ({ ...(db.prepare('SELECT * FROM lists WHERE id = ?').get(id) as Record<string, unknown>) })

describe('keepRows', () => {
  it('keeps a row for each one found and says which are gone', () => {
    expect(keepRows(db, KIND, 'a', [{ remote: 'r1', name: 'One', color: '#111111', writable: true }, { remote: 'r2', name: 'Two' }], (f) => `a:${f.remote}`)).toEqual({ gone: [], came: true })
    expect(keepRows(db, KIND, 'a', [{ remote: 'r1', name: 'Renamed', color: null }], (f) => `a:${f.remote}`)).toEqual({ gone: ['a:r2'], came: false })
    expect(row('a:r1')).toMatchObject({ name: 'Renamed', color: '#111111', writable: 0 })
  })
})

describe('applyChanges', () => {
  const run = (changes: Parameters<typeof applyChanges<{ href: string }>>[0], had: string[], dropped?: (key: string) => boolean) => {
    const done = { dropped: [] as string[], kept: [] as string[] }
    const changed = applyChanges(changes, { had, keys: (r) => [r.href], drop: (key) => done.dropped.push(key), keep: (r) => done.kept.push(r.href), dropped })
    return { changed, ...done }
  }

  it('drops what all leaves out and says whether anything changed', () => {
    expect(run({ all: [{ href: 'b' }] }, ['a', 'b'])).toEqual({ changed: true, dropped: ['a'], kept: ['b'] })
    expect(run({ changed: [{ href: 'c' }], removed: ['a'] }, ['a', 'b'])).toEqual({ changed: true, dropped: ['a'], kept: ['c'] })
    expect(run({}, ['a'], (key) => key === 'a')).toEqual({ changed: true, dropped: ['a'], kept: [] })
    expect(run({}, ['a'])).toEqual({ changed: false, dropped: [], kept: [] })
  })
})

describe('marking rows', () => {
  it('marks a row failed, counting, and fetched again', () => {
    keepRows(db, KIND, 'a', [{ remote: 'r', name: 'Old' }], () => 'x')
    failed(db, KIND, 'x', { message: 'down', error: new Error('down') })
    failed(db, KIND, 'x', { message: 'still down', error: new Error('still down') })
    expect(row('x')).toMatchObject({ failures: 2, error: 'still down' })
    fetched(db, KIND, 'x', { set: { cursor: 'c1' }, orKept: { name: null } })
    expect(row('x')).toMatchObject({ failures: 0, error: null, cursor: 'c1', name: 'Old' })
  })
})

describe('fetchInto', () => {
  beforeEach(() => keepRows(db, KIND, 'a', [{ remote: 'r', name: 'One' }], () => 'x'))

  it('takes in what was fetched unless what waits holds the copy', async () => {
    const apply = vi.fn(() => true)
    expect(await fetchInto(() => db, KIND, 'x', { changes: async () => 'got', held: () => false, apply })).toBe(true)
    expect(apply).toHaveBeenCalledWith('got')
    expect(await fetchInto(() => db, KIND, 'x', { changes: async () => 'got', held: () => true, apply })).toBe(false)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('asks whether a row its source no longer has went', async () => {
    const missing = async () => {
      throw Object.assign(new Error('Not Found'), { status: 404 })
    }
    expect(await fetchInto(() => db, KIND, 'x', { changes: missing, held: () => false, apply: () => true, removed: async () => true })).toBe(true)
    expect(row('x').failures).toBe(0)
    expect(await fetchInto(() => db, KIND, 'x', { changes: missing, held: () => false, apply: () => true, removed: async () => false })).toBe(false)
    expect(row('x')).toMatchObject({ failures: 1, error: 'Not Found' })
  })

  it('leaves a row unmarked when the Mac slept while it was fetched', async () => {
    vi.useFakeTimers()
    const slept = async () => {
      vi.setSystemTime(Date.now() + 15 * 60_000)
      throw new Error('example.com took too long to answer.')
    }
    expect(await fetchInto(() => db, KIND, 'x', { changes: slept, apply: () => true })).toBe(false)
    expect(row('x')).toMatchObject({ failures: 0, error: null, checked: null })
  })

  const unreached = async () => {
    throw Object.assign(new Error('Couldn’t reach example.com.'), { unreachable: true })
  }

  it('leaves a row unmarked while nothing answers', async () => {
    expect(await fetchInto(() => db, KIND, 'x', { changes: unreached, apply: () => true })).toBe(false)
    expect(row('x')).toMatchObject({ failures: 0, error: null, checked: null })
    connectTo('93.184.215.14')
    await fetchInto(() => db, KIND, 'x', { changes: unreached, apply: () => true })
    expect(row('x')).toMatchObject({ failures: 1, error: null })
    await fetchInto(() => db, KIND, 'x', { changes: unreached, apply: () => true })
    expect(row('x')).toMatchObject({ failures: 2, error: 'Couldn’t reach example.com.' })
  })

  it('takes nothing fetched on this Mac as a server answering', async () => {
    await fetchInto(() => db, KIND, 'x', { changes: async () => 'birthdays', apply: () => true })
    await fetchInto(() => db, KIND, 'x', { changes: unreached, apply: () => true })
    expect(row('x')).toMatchObject({ failures: 0, error: null })
  })
})

describe('listEach', () => {
  it('asks each account that has something and goes on past one that fails', async () => {
    const kept: string[] = []
    const changed = await listEach(KIND, [{ id: 'a' }, { id: 'b' }, { id: 'c' }], (account) =>
      account.id === 'b' ? null : async () => {
        if (account.id === 'a') throw new Error('no')
        return ['one']
      },
    (source) => (kept.push(source), true))
    expect(changed).toBe(true)
    expect(kept).toEqual(['c'])
  })
})

describe('when to fetch', () => {
  it('is due every so often, longer after each failure but never past the longest', () => {
    const now = Date.parse('2026-11-02T12:00:00Z')
    const ago = (ms: number) => new Date(now - ms).toISOString()
    expect(dueAgain({ checked: null, failures: 0 }, 1000, 10_000, now)).toBe(true)
    expect(dueAgain({ checked: ago(1000), failures: 0 }, 1000, 10_000, now)).toBe(true)
    expect(dueAgain({ checked: ago(1000), failures: 1 }, 1000, 10_000, now)).toBe(false)
    expect(dueAgain({ checked: ago(10_000), failures: 9 }, 1000, 10_000, now)).toBe(true)
  })

  it('does something occasionally', async () => {
    vi.useFakeTimers()
    const fn = vi.fn(async () => true)
    const sometimes = occasionally(1000, fn)
    expect(await sometimes()).toBe(true)
    expect(await sometimes()).toBe(false)
    vi.advanceTimersByTime(1001)
    expect(await sometimes()).toBe(true)
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('runs rounds one at a time and logs one that fails', async () => {
    vi.useFakeTimers()
    let finish = () => {}
    const round = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const loop = rounds('things', round, { every: 1000 })
    expect(round).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(round).toHaveBeenCalledTimes(1)
    finish()
    await vi.advanceTimersByTimeAsync(1000)
    expect(round).toHaveBeenCalledTimes(2)
    loop.stop()
    expect(loop.running).toBe(false)
    const later = vi.fn(async () => {
      throw new Error('no')
    })
    rounds('things', later, { every: 60_000, firstAfter: 5000 })
    expect(later).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    expect(later).toHaveBeenCalledTimes(1)
    stopAll()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(later).toHaveBeenCalledTimes(1)
  })
})
