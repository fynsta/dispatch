import { describe, expect, it } from 'vitest'
import { criteria, forGmail } from './criteria.ts'

const NOW = new Date('2026-10-21T10:00:00Z')

describe('criteria', () => {
  it('searches all mail for an empty query', () => {
    expect(criteria('')).toEqual({ all: true })
    expect(criteria('in:sent')).toEqual({ all: true })
  })

  it('looks for each word anywhere, or for the words as typed', () => {
    expect(criteria('quarterly budget')).toEqual({ or: [{ text: 'quarterly', or: [{ text: 'budget' }] }, { text: 'quarterly budget' }] })
    expect(criteria('budget')).toEqual({ text: 'budget' })
  })

  it('keeps phrases, negated words and terms out of the words typed', () => {
    expect(criteria('"exact words" plan')).toEqual({ text: 'exact words', or: [{ text: 'plan' }] })
    expect(criteria('done with -this from:anna')).toEqual({
      not: { not: { or: [{ text: 'done', or: [{ text: 'with' }] }, { text: 'done with' }] } },
      or: [{ not: { text: 'this' }, or: [{ from: 'anna' }] }],
    })
  })

  it('turns terms into IMAP keys', () => {
    expect(criteria('from:anna subject:"Q3 plan"')).toEqual({ from: 'anna', or: [{ subject: 'Q3 plan' }] })
    expect(criteria('is:unread')).toEqual({ seen: false })
    expect(criteria('is:starred')).toEqual({ flagged: true })
    expect(criteria('has:attachment')).toEqual({ header: { 'content-type': 'multipart/mixed' } })
    // IMAP has no key for an attachment's name, which is in the headers of its part, in the message's text.
    expect(criteria('filename:pdf')).toEqual({ header: { 'content-type': 'multipart/mixed' }, or: [{ text: 'pdf' }] })
  })

  it('counts Cc and Bcc as whom a message is to', () => {
    const to = { or: [{ to: 'ben' }, { cc: 'ben' }, { bcc: 'ben' }] }
    expect(criteria('to:ben')).toEqual(to)
    // An OR beside another term goes in twice turned round, which leaves room for the next.
    expect(criteria('to:ben invoice')).toEqual({ not: { not: to }, or: [{ text: 'invoice' }] })
  })

  it('finds mail with someone: from, to or copied to them', () => {
    expect(criteria('with:anna')).toEqual({ or: [{ from: 'anna' }, { to: 'anna' }, { cc: 'anna' }] })
  })

  // ImapFlow writes a Date's day in UTC, so each day is given as midnight UTC: local midnight (Europe/Berlin in tests)
  // would be asked for as the day before.
  it('reads dates and ages, as the days IMAP names', () => {
    expect(criteria('before:2026-10-01')).toEqual({ before: new Date('2026-10-01T00:00:00Z') })
    expect(criteria('after:1.10.2026')).toEqual({ since: new Date('2026-10-01T00:00:00Z') })
    expect(criteria('older_than:2w', NOW)).toEqual({ before: new Date('2026-10-08T00:00:00Z') })
    expect(criteria('newer_than:3d', NOW)).toEqual({ since: new Date('2026-10-18T00:00:00Z') })
  })

  it('turns a term round with a leading minus', () => {
    expect(criteria('-from:noreply -is:unread')).toEqual({ not: { from: 'noreply' }, or: [{ not: { seen: false } }] })
  })

  it('finds either of the terms OR joins, as Gmail does', () => {
    expect(criteria('from:lena OR from:jonas')).toEqual({ or: [{ from: 'lena' }, { from: 'jonas' }] })
    expect(criteria('budget from:lena OR -is:read OR q3')).toEqual({ text: 'budget', or: [{ or: [{ from: 'lena' }, { not: { seen: true } }, { text: 'q3' }] }] })
    // Joined by OR, words are not also looked for as typed together; or in small letters, and an OR with nothing on a side, is a word.
    expect(criteria('budget OR plan')).toEqual({ or: [{ text: 'budget' }, { text: 'plan' }] })
    expect(criteria('budget or plan')).toEqual({ or: [{ text: 'budget', or: [{ text: 'or', or: [{ text: 'plan' }] }] }, { text: 'budget or plan' }] })
    expect(criteria('OR budget OR')).toEqual({ or: [{ text: 'OR', or: [{ text: 'budget' }] }, { text: 'OR budget' }] })
  })

  it('reads me as the account’s own addresses, not the letters “me”', () => {
    const own = ['me@example.com', 'sales@example.com']
    expect(criteria('from:me', NOW, own)).toEqual({ or: [{ from: 'me@example.com' }, { from: 'sales@example.com' }] })
    expect(criteria('cc:me', NOW, ['me@example.com'])).toEqual({ cc: 'me@example.com' })
    expect(criteria('to:me', NOW, ['me@example.com'])).toEqual({ or: [{ to: 'me@example.com' }, { cc: 'me@example.com' }, { bcc: 'me@example.com' }] })
  })

  it('reads sizes, lists, deliveries and keywords', () => {
    expect(criteria('larger:5M')).toEqual({ larger: 5 * 1024 * 1024 })
    expect(criteria('size:100K')).toEqual({ larger: 100 * 1024 })
    expect(criteria('smaller:2000')).toEqual({ smaller: 2000 })
    expect(criteria('list:news.example.com')).toEqual({ header: { 'list-id': 'news.example.com' } })
    expect(criteria('deliveredto:me@example.com')).toEqual({ header: { 'delivered-to': 'me@example.com' } })
    expect(criteria('label:work')).toEqual({ keyword: 'work' })
  })

  it('searches for what is not a term as text', () => {
    expect(criteria('larger:huge')).toEqual({ text: 'larger:huge' })
    expect(criteria('before:someday')).toEqual({ text: 'before:someday' })
    expect(criteria('-has:rocket')).toEqual({ not: { text: 'has:rocket' } })
  })

  it('looks for the headers of mail sent to many', () => {
    expect(criteria('is:bulk')).toEqual({
      or: [
        { header: { 'list-id': true } },
        { header: { 'list-unsubscribe': true } },
        { header: { precedence: 'bulk' } },
        { header: { precedence: 'list' } },
        { header: { precedence: 'junk' } },
        { header: { 'auto-submitted': true }, not: { header: { 'auto-submitted': 'no' } } },
      ],
    })
  })
})

describe('forGmail', () => {
  it('says with: as Gmail does', () => {
    expect(forGmail('with:anna@acme.de has:attachment')).toBe('{from:anna@acme.de to:anna@acme.de cc:anna@acme.de} has:attachment')
    expect(forGmail('budget -with:ben')).toBe('budget -{from:ben to:ben cc:ben}')
    expect(forGmail('withdrawal from:anna')).toBe('withdrawal from:anna')
  })

  it('says title: as subject:', () => {
    expect(forGmail('-title:plan subtitle:x')).toBe('-subject:plan subtitle:x')
  })

  it('says is:bulk as Gmail’s categories', () => {
    expect(forGmail('is:bulk -from:github')).toBe('{category:promotions category:updates category:forums} -from:github')
    expect(forGmail('-is:bulk')).toBe('-{category:promotions category:updates category:forums}')
  })

  it('names a label as Gmail does', () => {
    expect(forGmail('label:"[Clients] Äpfel/Kind ✓" budget')).toBe('label:[clients]-äpfel-kind-✓ budget')
    expect(forGmail('-label:Work/2026')).toBe('-label:work-2026')
    expect(forGmail('mislabel:x')).toBe('mislabel:x')
  })
})
