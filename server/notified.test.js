import { beforeEach, describe, expect, it } from 'vitest'
import * as notified from './notified.js'

beforeEach(() => notified.clear())

describe('the notifications of mail shown', () => {
  it('go once their messages are named as read or moved from the inbox, each once', () => {
    notified.add('a', [{ uid: 1 }, { uid: 2 }])
    expect(notified.withdraw({ items: [{ accountId: 'a', folder: 'Archive', uid: 1 }, { accountId: 'b', folder: 'INBOX', uid: 1 }] })).toEqual([])
    expect(notified.withdraw({ items: [{ accountId: 'a', folder: 'INBOX', uid: '1' }] })).toEqual([{ accountId: 'a', uid: 1 }])
    expect(notified.withdraw({ items: [{ accountId: 'a', folder: 'INBOX', uid: 1 }] })).toEqual([])
  })

  it('go once the copy says they are read or gone', () => {
    notified.add('a', [{ uid: 1 }, { uid: 2 }])
    expect(notified.withdraw({ done: (n) => n.uid === 2 })).toEqual([{ accountId: 'a', uid: 2 }])
  })

  it('are kept for two days at most', () => {
    notified.add('a', [{ uid: 1 }], 0)
    notified.add('a', [{ uid: 2 }], 3 * 86_400_000)
    expect(notified.withdraw({ done: () => true })).toEqual([{ accountId: 'a', uid: 2 }])
  })
})
