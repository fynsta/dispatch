import { describe, expect, it, vi } from 'vitest'
import { dayOf, picksIn, picksOf, promptOf } from './main.js'
import type { Summary } from '../../server/api/mail.js'

const message = (n: number, more: Partial<Summary> = {}) =>
  ({ id: `m${n}`, accountId: 'a', folder: 'INBOX', uid: n, subject: `Subject ${n}`, from: { name: 'Shop', address: 'news@shop.example' }, date: '2026-10-01T09:00:00Z', seen: true, starred: false, snippet: 'Sale\n now on', ...more }) as Summary

describe('clean up mail', () => {
  it('shows the model each message on one line', () => {
    const prompt = promptOf('old newsletters', [message(1, { bulk: true }), message(2, { seen: false, subject: 'Two\nlines' })])
    expect(prompt).toContain('What can go: old newsletters')
    expect(prompt).toContain('1 | Shop <news@shop.example> | Subject 1 | 2026-10-01 | read,bulk | Sale now on')
    expect(prompt).toContain('2 | Shop <news@shop.example> | Two lines | 2026-10-01 | unread | Sale now on')
  })

  it('takes only the messages the model names, each once', () => {
    const batch = [message(1), message(2), message(3)]
    const picks = picksIn('Here you go:\n1 | Newsletter\n3 |  Old notices \n1 | Again\n9 | Not there', batch)
    expect(picks).toEqual([
      { message: batch[0], reason: 'Newsletter' },
      { message: batch[2], reason: 'Old notices' },
    ])
  })

  it('asks for the messages a few batches at once', async () => {
    const messages = Array.from({ length: 100 }, (_, i) => message(i + 1))
    const steps: number[] = []
    // The second batch answers first, as the model may.
    const ask = async (batch: Summary[]) => (await new Promise((r) => setTimeout(r, batch[0] === messages[40] ? 0 : 5)), '1 | Old')
    const picks = await picksOf(messages, ask, (done) => steps.push(done), new AbortController().signal)
    expect(steps).toEqual([0, 40, 80, 100])
    expect(picks.map((p) => p.message)).toEqual([messages[0], messages[40], messages[80]])
  })

  it('fails only once every batch asked has answered', async () => {
    const messages = Array.from({ length: 200 }, (_, i) => message(i + 1))
    const steps: number[] = []
    const ask = async (batch: Summary[]) => {
      await new Promise((r) => setTimeout(r, batch[0] === messages[0] ? 0 : 5))
      if (batch[0] === messages[0]) throw new Error('Overloaded')
      return ''
    }
    await expect(picksOf(messages, ask, (done) => steps.push(done), new AbortController().signal)).rejects.toThrow('Overloaded')
    const stepsWhenFailed = steps.length
    await new Promise((r) => setTimeout(r, 20))
    expect(steps.length).toBe(stepsWhenFailed)
  })

  it('counts days as they are here', () => {
    expect(dayOf(new Date(2026, 10, 21, 0, 30))).toBe('2026-11-21')
  })

  it('asks again for a batch that failed', async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error('Overloaded')).mockResolvedValue('1 | Old')
    const picks = await picksOf([message(1)], ask, () => {}, new AbortController().signal)
    expect(picks).toHaveLength(1)
  })

  it('asks for no more once stopped', async () => {
    const stopping = new AbortController()
    const ask = vi.fn(async () => (stopping.abort(), ''))
    await picksOf(Array.from({ length: 100 }, (_, i) => message(i + 1)), ask, () => {}, stopping.signal)
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
