import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as written from './written.ts'
import { byRelevanceTo } from './relevant.ts'

vi.mock('./written.ts', { spy: true })

const mail = (subject: string, date: string, from = 'news@shop.example', bulk = false) => ({ id: subject, subject, date, from: { name: '', address: from }, bulk })

describe('mail by relevance', () => {
  beforeEach(() => standIn(written, { writtenTo: () => new Map([['anna@acme.de', 'Anna']]) }))

  it('puts an old exact match over newer mail that only mentions the words', () => {
    const found = [mail('Re: lunch', '2026-11-20T10:00:00Z'), mail('Quarterly report', '2023-01-05T10:00:00Z')]
    expect(byRelevanceTo('quarterly report', found).map((m) => m.subject)).toEqual(['Quarterly report', 'Re: lunch'])
  })

  it('puts mail from someone you wrote to over a stranger’s, and a newsletter’s last', () => {
    const found = [mail('Report', '2026-11-20T10:00:00Z', 'news@shop.example', true), mail('Report', '2026-11-19T10:00:00Z', 'who@else.example'), mail('Report', '2026-11-18T10:00:00Z', 'anna@acme.de')]
    expect(byRelevanceTo('report', found).map((m) => m.from.address)).toEqual(['anna@acme.de', 'who@else.example', 'news@shop.example'])
  })
})
