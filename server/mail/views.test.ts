import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as sources from './sources.ts'
import * as written from './written.ts'
import { pageOf } from './views.ts'

vi.mock('./sources.ts', { spy: true })
vi.mock('./written.ts', { spy: true })

const mail = (id: string, date: string, from = 'news@shop.example', bulk = false) => ({ id, messageId: `<${id}>`, accountId: 'a', folder: 'INBOX', uid: 1, date, subject: id, from: { name: '', address: from }, to: [], bulk })
const recent = mail('recent', '2026-10-20T10:00:00Z', 'anna@acme.de')
const old = mail('old', '2019-01-01T10:00:00Z', 'news@shop.example', true)
const listing = { expand: async (q: string) => q, withSplitMail: async () => [] }

describe('a search’s page', () => {
  beforeEach(() => {
    const source = { id: 'a', search: async () => ({ messages: [recent], left: 0 }), best: async () => [old, recent] }
    standIn(sources, { sourceOf: () => source as unknown as sources.Source })
    standIn(written, { writtenTo: () => new Map([['anna@acme.de', 'Anna']]) })
  })

  it('adds the best matches to the first page when ranked best, once each', async () => {
    const first = await pageOf({ account: 'a', folder: 'INBOX', q: 'report', order: 'best' }, listing)
    expect(first.messages.map((m) => m.id)).toEqual(['recent', 'old'])
    expect((await pageOf({ account: 'a', folder: 'INBOX', q: 'report' }, listing)).messages.map((m) => m.id)).toEqual(['recent'])
    expect((await pageOf({ account: 'a', folder: 'INBOX', q: 'report', order: 'best', cursor: '{"a":"cache:1"}' }, listing)).messages.map((m) => m.id)).toEqual(['recent'])
  })

  it('says how well the user knows each sender', async () => {
    const first = await pageOf({ account: 'a', folder: 'INBOX', q: 'report', order: 'best' }, listing)
    expect(first.messages.map((m) => m.known)).toEqual([1, -1])
  })
})
