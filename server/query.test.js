import { describe, expect, it } from 'vitest'
import { clauses, criteria, day, forGmail, scope, tokens } from './query.js'

const NOW = new Date('2026-10-21T10:00:00Z')

describe('tokens', () => {
  it('splits words, phrases and terms, each perhaps negated', () => {
    expect(tokens('budget from:anna "next week" -is:unread subject:"Q3 plan"')).toEqual([
      { negated: false, key: null, value: 'budget', raw: 'budget' },
      { negated: false, key: 'from', value: 'anna', raw: 'from:anna' },
      { negated: false, key: null, value: 'next week', raw: '"next week"' },
      { negated: true, key: 'is', value: 'unread', raw: '-is:unread' },
      { negated: false, key: 'subject', value: 'Q3 plan', raw: 'subject:"Q3 plan"' },
    ])
  })

  it('reads a phrase left open to the end', () => {
    expect(tokens('"left open')).toEqual([{ negated: false, key: null, value: 'left open', raw: '"left open' }])
  })
})

describe('clauses', () => {
  it('groups the terms OR joins, beside the others, without in:', () => {
    const raw = (text) => clauses(text).map((group) => group.map((t) => t.raw))
    expect(raw('a b OR c OR -d in:sent e')).toEqual([['a'], ['b', 'c', '-d'], ['e']])
    expect(raw('OR a OR')).toEqual([['OR'], ['a']])
  })
})

describe('scope', () => {
  it('takes in: out of the query, as roles where it names one', () => {
    expect(scope('invoice in:sent in:Done -in:spam')).toEqual({ places: ['sent', 'archive'], without: ['spam'], text: 'invoice' })
  })

  it('keeps a folder name it does not know as it is', () => {
    expect(scope('in:Receipts').places).toEqual(['Receipts'])
  })

  it('names no places without in:', () => {
    expect(scope('from:anna')).toEqual({ places: null, without: [], text: 'from:anna' })
  })
})

describe('day', () => {
  it('reads ISO, slashed and German dates as the start of that day', () => {
    expect(day('2026-10-01')).toEqual(new Date(2026, 9, 1))
    expect(day('2026/10/01')).toEqual(new Date(2026, 9, 1))
    expect(day('1.10.2026')).toEqual(new Date(2026, 9, 1))
    expect(day('1.10.26')).toEqual(new Date(2026, 9, 1))
  })

  it('refuses days that do not exist', () => {
    expect(day('2026-02-30')).toBeNull()
    expect(day('yesterday')).toBeNull()
  })
})

describe('criteria', () => {
  it('searches all mail for an empty query', () => {
    expect(criteria('')).toEqual({ all: true })
    expect(criteria('in:sent')).toEqual({ all: true })
  })

  it('looks for each word anywhere, all of them, or for the words as typed', () => {
    expect(criteria('quarterly budget')).toEqual({ or: [{ text: 'quarterly', or: [{ text: 'budget' }] }, { text: 'quarterly budget' }] })
    expect(criteria('budget')).toEqual({ text: 'budget' })
  })

  it('keeps phrases, negated words and terms out of the words typed together', () => {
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
  })

  it('counts Cc and Bcc as whom a message is to, as Gmail does', () => {
    const to = { or: [{ to: 'ben' }, { cc: 'ben' }, { bcc: 'ben' }] }
    expect(criteria('to:ben')).toEqual(to)
    // An OR beside another term goes in twice turned round, which leaves room for the next.
    expect(criteria('to:ben invoice')).toEqual({ not: { not: to }, or: [{ text: 'invoice' }] })
  })

  it('finds mail with someone: from, to or copied to them', () => {
    expect(criteria('with:anna')).toEqual({ or: [{ from: 'anna' }, { to: 'anna' }, { cc: 'anna' }] })
  })

  it('reads dates and ages', () => {
    expect(criteria('before:2026-10-01')).toEqual({ before: new Date(2026, 9, 1) })
    expect(criteria('after:1.10.2026')).toEqual({ since: new Date(2026, 9, 1) })
    expect(criteria('older_than:2w', NOW)).toEqual({ before: new Date('2026-10-07T10:00:00Z') })
    expect(criteria('newer_than:3d', NOW)).toEqual({ since: new Date('2026-10-18T10:00:00Z') })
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

  it('searches for what is not a term as text', () => {
    expect(criteria('label:work')).toEqual({ text: 'label:work' })
    expect(criteria('before:someday')).toEqual({ text: 'before:someday' })
    expect(criteria('-has:rocket')).toEqual({ not: { text: 'has:rocket' } })
  })
})

describe('forGmail', () => {
  it('says with: as Gmail does, with braces for one of several', () => {
    expect(forGmail('with:anna@acme.de has:attachment')).toBe('{from:anna@acme.de to:anna@acme.de cc:anna@acme.de} has:attachment')
    expect(forGmail('budget -with:ben')).toBe('budget -{from:ben to:ben cc:ben}')
    expect(forGmail('withdrawal from:anna')).toBe('withdrawal from:anna')
  })
})
