import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as identities from './identities.ts'
import * as written from './written.ts'
import { byRelevanceTo } from './relevant.ts'

vi.mock('./identities.ts', { spy: true })
vi.mock('./written.ts', { spy: true })

const ME = 'me@home.example'
const mail = (subject: string, date: string, from = 'news@shop.example', bulk = false, to = ME) => ({ id: subject, subject, date, from: { name: '', address: from }, to: [{ name: '', address: to }], bulk })

describe('mail by relevance', () => {
  beforeEach(() => {
    standIn(identities, { ownAddresses: () => [ME] })
    standIn(written, { writtenTo: () => new Map([['anna@acme.de', 'Anna']]) })
  })

  it('puts an old exact match over newer mail that only mentions the words', () => {
    const found = [mail('Re: lunch', '2026-11-20T10:00:00Z'), mail('Quarterly report', '2023-01-05T10:00:00Z')]
    expect(byRelevanceTo('quarterly report', found).map((m) => m.subject)).toEqual(['Quarterly report', 'Re: lunch'])
  })

  it('puts mail from someone you wrote to over a stranger’s, and a newsletter’s last', () => {
    const found = [mail('Report', '2026-11-20T10:00:00Z', 'news@shop.example', true), mail('Report', '2026-11-19T10:00:00Z', 'who@else.example'), mail('Report', '2026-11-18T10:00:00Z', 'anna@acme.de')]
    expect(byRelevanceTo('report', found).map((m) => m.from.address)).toEqual(['anna@acme.de', 'who@else.example', 'news@shop.example'])
  })

  it('puts the newest first of the mail with someone, whoever wrote it', () => {
    const found = [mail('Heating', '2026-01-05T10:00:00Z', 'rent@northwind.example'), mail('Notice', '2026-11-20T10:00:00Z', ME, false, 'rent@northwind.example'), mail('Feedback for Northwind', '2025-03-01T10:00:00Z', 'rent@northwind.example')]
    expect(byRelevanceTo('northwind', found).map((m) => m.subject)).toEqual(['Notice', 'Heating', 'Feedback for Northwind'])
  })

  it('knows your own mail as that of someone you wrote to', () => {
    const found = [mail('Report', '2026-11-19T10:00:00Z', 'anna@acme.de'), mail('Report', '2026-11-20T10:00:00Z', ME, false, 'who@else.example')]
    expect(byRelevanceTo('report', found).map((m) => m.from.address)).toEqual([ME, 'anna@acme.de'])
  })

  it('puts starred mail first', () => {
    const found = [mail('Report', '2026-11-20T10:00:00Z'), { ...mail('Report', '2026-11-01T10:00:00Z'), starred: true }]
    expect(byRelevanceTo('report', found).map((m) => m.date)).toEqual(['2026-11-01T10:00:00Z', '2026-11-20T10:00:00Z'])
  })

  it('does not count you among the people a search names', () => {
    const found = [mail('Lunch', '2026-11-20T10:00:00Z'), mail('Back home', '2026-01-05T10:00:00Z')]
    expect(byRelevanceTo('home', found).map((m) => m.subject)).toEqual(['Back home', 'Lunch'])
  })
})
