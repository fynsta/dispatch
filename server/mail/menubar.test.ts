import { describe, expect, it } from 'vitest'
import { latestUnread } from './menubar.ts'

const account = (id: string, label?: string) => ({ id, email: `${id}@example.com`, label }) as any
const message = (uid: number, extra: Record<string, unknown> = {}) =>
  ({ id: `a:${uid}`, accountId: 'a', folder: 'INBOX', uid, messageId: `<${uid}@x>`, threadId: null, parents: [], from: { name: 'Anna', address: 'anna@x.com' }, subject: `Subject ${uid}`, date: `2026-11-0${uid}T10:00:00Z`, seen: false, draft: false, snippet: `Text ${uid}`, ...extra }) as any

describe('latestUnread', () => {
  it('lists the newest unread first, up to the limit', () => {
    const found = latestUnread([{ account: account('a'), hasDoneFolder: true, messages: [message(1), message(3), message(2), message(4)] }], 3, false)
    expect(found.map((m) => m.uid)).toEqual([4, 3, 2])
  })

  it('leaves out what is read and drafts', () => {
    const found = latestUnread([{ account: account('a'), hasDoneFolder: true, messages: [message(1, { seen: true }), message(2, { draft: true }), message(3)] }], 5, false)
    expect(found.map((m) => m.uid)).toEqual([3])
  })

  it('lists a conversation once, by its newest message', () => {
    const found = latestUnread([{ account: account('a'), hasDoneFolder: true, messages: [message(1, { threadId: 't' }), message(2, { threadId: 't' }), message(3)] }], 5, false)
    expect(found.map((m) => m.uid)).toEqual([3, 2])
    expect(latestUnread([{ account: account('a'), hasDoneFolder: true, messages: [message(1), message(2, { parents: ['<1@x>'] })] }], 5, false).map((m) => m.uid)).toEqual([2])
  })

  it('merges accounts and names where mail came to only with several', () => {
    const results = [
      { account: account('a', 'Work'), hasDoneFolder: true, messages: [message(1)] },
      { account: account('b'), hasDoneFolder: true, messages: [message(2, { accountId: 'b', id: 'b:2' })] },
    ]
    expect(latestUnread(results, 5, true).map((m) => [m.uid, m.account])).toEqual([[2, 'b@example.com'], [1, 'Work']])
    expect(latestUnread(results, 5, false)[0]).not.toHaveProperty('account')
  })

  it('says which mail has a Done folder to go to', () => {
    const results = [
      { account: account('a'), hasDoneFolder: true, messages: [message(1)] },
      { account: account('b'), hasDoneFolder: false, messages: [message(2, { accountId: 'b', id: 'b:2' })] },
    ]
    expect(latestUnread(results, 5, true).map((m) => [m.uid, m.hasDoneFolder])).toEqual([[2, false], [1, true]])
  })

  it('shows the sender’s address when there is no name', () => {
    expect(latestUnread([{ account: account('a'), hasDoneFolder: true, messages: [message(1, { from: { address: 'bot@x.com' } })] }], 5, false)[0].from).toBe('bot@x.com')
  })
})
