// What contacts' readers found is kept in contacts.db and answers at once after a restart, read again behind
// (docs/COPY-FIRST.md).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import * as db from './db.ts'
import { keeper } from './kept.ts'
import { onWrite } from './writing.ts'

const KEEPING = { fresh: 60_000, retry: 60_000, fallback: 'none' }
// Read again whenever asked, as after a restart once what was found is no longer fresh.
const STALE = { ...KEEPING, fresh: -1 }
let told: number

/** A read that answers once `answer` is called, with what it is given. */
function held<T>() {
  let answer!: (value: T) => void
  let refuse!: (error: Error) => void
  const read = vi.fn(() => new Promise<T>((resolve, reject) => ((answer = resolve), (refuse = reject))))
  return { read, answer: (value: T) => answer(value), refuse: (error: Error) => refuse(error) }
}

/** As Dispatch starting again: what was in memory is gone, contacts.db is opened anew. */
const restarted = () => {
  db.close()
  return keeper('test')
}

beforeEach(() => {
  told = 0
  onWrite({ changed: () => told++ })
})

afterEach(() => {
  db.close()
  resetData()
})

describe('kept on disk', () => {
  it('answers at once after a restart with what was found, reads it again behind, and tells the windows once it changed', async () => {
    await keeper('test').get('a people', async () => new Map([['anna@example.com', { photo: { type: 'image/png', data: Buffer.from('png') } }]]), STALE)
    const again = held<Map<string, unknown>>()
    const answered = await restarted().get('a people', again.read, KEEPING)
    expect(answered).toEqual(new Map([['anna@example.com', { photo: { type: 'image/png', data: Buffer.from('png') } }]]))
    expect(again.read).toHaveBeenCalledWith(answered)
    again.answer(new Map([['ben@example.com', {}]]))
    await vi.waitFor(() => expect(told).toBe(1))
    expect(await restarted().get('a people', held().read, KEEPING)).toEqual(new Map([['ben@example.com', {}]]))
  })

  it('reads nothing again after a restart while what was found is fresh', async () => {
    await keeper('test').get('k', async () => 'found', KEEPING)
    const again = held<string>()
    expect(await restarted().get('k', again.read, KEEPING)).toBe('found')
    expect(again.read).not.toHaveBeenCalled()
  })

  it('tells the windows nothing when the read behind finds the same', async () => {
    await keeper('test').get('k', async () => ({ name: 'Anna' }), STALE)
    const again = held<{ name: string }>()
    const kept = restarted()
    await kept.get('k', again.read, KEEPING)
    again.answer({ name: 'Anna' })
    await vi.waitFor(() => expect(again.read).toHaveBeenCalled())
    await kept.get('k', again.read, KEEPING)
    expect(told).toBe(0)
  })

  it('keeps what was found when the read behind fails, as offline', async () => {
    await keeper('test').get('k', async () => 'found', STALE)
    const kept = restarted()
    const again = held<string>()
    expect(await kept.get('k', again.read, KEEPING)).toBe('found')
    again.refuse(new Error('offline'))
    expect(await restarted().get('k', held<string>().read, KEEPING)).toBe('found')
  })

  it('stands in once a value is no longer fresh, too', async () => {
    vi.useFakeTimers()
    try {
      const kept = keeper('test')
      await kept.get('k', async () => 'old', KEEPING)
      vi.advanceTimersByTime(KEEPING.fresh + 1)
      const again = held<string>()
      expect(await kept.get('k', again.read, KEEPING)).toBe('old')
      again.answer('new')
      await vi.waitFor(() => expect(told).toBe(1))
      expect(await kept.get('k', again.read, KEEPING)).toBe('new')
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for the read of what was expired, after a restart too', async () => {
    await keeper('test').get('k', async () => 'old', KEEPING)
    const kept = restarted()
    kept.expire((key) => key === 'k')
    expect(await kept.get('k', async () => 'new', KEEPING)).toBe('new')
  })

  it('forgets what was dropped, on disk too', async () => {
    const kept = keeper('test')
    await kept.get('a one', async () => 'one', KEEPING)
    await kept.get('b one', async () => 'other', KEEPING)
    kept.drop((key) => key.startsWith('a '))
    const later = restarted()
    expect(await later.get('a one', async () => { throw new Error('offline') }, KEEPING)).toBe('none')
    expect(await later.get('b one', held<string>().read, KEEPING)).toBe('other')
  })

  it('keeps each keeper’s values apart', async () => {
    await keeper('test').get('k', async () => 'mine', KEEPING)
    db.close()
    expect(await keeper('other').get('k', async () => 'theirs', KEEPING)).toBe('theirs')
  })
})
