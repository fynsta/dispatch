import { describe, expect, it, vi } from 'vitest'
import { picksIn, picksOf, promptOf } from './main.js'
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

  it('asks for the messages a few batches at once, says how many are done after each, and keeps their order', async () => {
    const messages = Array.from({ length: 40 }, (_, i) => message(i + 1))
    const steps: number[] = []
    // The second batch answers first, as the model may.
    const ask = async (batch: Summary[]) => (await new Promise((r) => setTimeout(r, batch[0] === messages[15] ? 0 : 5)), '1 | Old')
    const picks = await picksOf(messages, ask, (done) => steps.push(done), new AbortController().signal)
    expect(steps).toEqual([0, 15, 30, 40])
    expect(picks.map((p) => p.message)).toEqual([messages[0], messages[15], messages[30]])
  })

  it('asks for no more once stopped', async () => {
    const stopping = new AbortController()
    const ask = vi.fn(async () => (stopping.abort(), ''))
    await picksOf(Array.from({ length: 100 }, (_, i) => message(i + 1)), ask, () => {}, stopping.signal)
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
