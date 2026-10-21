import { describe, expect, it } from 'vitest'
import type { Person, Summary } from './api'
import { senderOf, splitOf, threadsOf } from './threads'

let uid = 0
const message = (fields: Partial<Summary> = {}): Summary => {
  uid += 1
  return {
    id: `a:INBOX:${uid}`,
    accountId: 'a',
    folder: 'INBOX',
    uid,
    messageId: `<m${uid}@x>`,
    parents: [],
    threadId: null,
    from: { name: 'Anna', address: 'anna@example.com' },
    to: [],
    subject: 'Hello',
    date: `2026-10-${String(uid).padStart(2, '0')}T10:00:00.000Z`,
    woke: null,
    seen: true,
    starred: false,
    draft: false,
    bulk: false,
    snippet: '',
    ...fields,
  }
}
const thread = (...messages: Summary[]) => threadsOf(messages)[0]
const me = { name: 'Me', address: 'me@example.com' }
const isOwn = (p: Person) => p.address === me.address
const news = { name: 'Weekly', address: 'news@list.example.com' }

describe('splitOf', () => {
  it('puts mail from people under Important and from lists under Other', () => {
    expect(splitOf(thread(message()))).toBe('important')
    expect(splitOf(thread(message({ from: news, bulk: true })))).toBe('other')
  })

  it('keeps a list conversation under Important once a person writes in it', () => {
    const first = message({ from: news, bulk: true })
    expect(splitOf(thread(first, message({ parents: [first.messageId!] })))).toBe('important')
  })

  it('does not count your own messages, nor drafts', () => {
    const first = message({ from: news, bulk: true })
    const answer = message({ from: me, parents: [first.messageId!] })
    expect(splitOf(thread(first, answer), {}, isOwn)).toBe('other')
    // A conversation of only your own messages is yours to see.
    expect(splitOf(thread(message({ from: me })), {}, isOwn)).toBe('important')
  })

  it('brings back what was snoozed under Important', () => {
    expect(splitOf(thread(message({ from: news, bulk: true, woke: '2026-10-21T08:00:00.000Z' })))).toBe('important')
  })

  it('follows the split a sender was put under', () => {
    expect(splitOf(thread(message({ from: news, bulk: true })), { 'news@list.example.com': 'important' })).toBe('important')
    expect(splitOf(thread(message()), { 'anna@example.com': 'other' })).toBe('other')
  })
})

describe('senderOf', () => {
  it('is whoever else wrote last, in lower case', () => {
    const first = message({ from: { address: 'Anna@Example.com' } })
    expect(senderOf(thread(first, message({ from: me, parents: [first.messageId!] })), isOwn)).toBe('anna@example.com')
  })
})
