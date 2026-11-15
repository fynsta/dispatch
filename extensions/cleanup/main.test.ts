import { describe, expect, it } from 'vitest'
import { picksIn, promptOf } from './main.js'
import type { Summary } from '../../server/api/mail.js'

const message = (n: number, more: Partial<Summary> = {}) =>
  ({ id: `m${n}`, accountId: 'a', folder: 'INBOX', uid: n, subject: `Subject ${n}`, from: { name: 'Shop', address: 'news@shop.example' }, date: '2026-10-01T09:00:00Z', seen: true, starred: false, snippet: 'Sale\n now on', ...more }) as Summary

describe('clean up mail', () => {
  it('shows the model each message on one line, by its number in the batch', () => {
    const prompt = promptOf('old newsletters', [message(1, { bulk: true }), message(2, { seen: false, subject: 'Two\nlines' })])
    expect(prompt).toContain('What can go: old newsletters')
    expect(prompt).toContain('1 | Shop <news@shop.example> | Subject 1 | 2026-10-01 | read,bulk | Sale now on')
    expect(prompt).toContain('2 | Shop <news@shop.example> | Two lines | 2026-10-01 | unread | Sale now on')
  })

  it('takes the messages the model names, each once, and nothing else it writes', () => {
    const batch = [message(1), message(2), message(3)]
    const picks = picksIn('Here you go:\n1 | Newsletter\n3 |  Old notices \n1 | Again\n9 | Not there', batch)
    expect(picks).toEqual([
      { message: batch[0], reason: 'Newsletter' },
      { message: batch[2], reason: 'Old notices' },
    ])
  })
})
