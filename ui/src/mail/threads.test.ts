import { describe, expect, it } from 'vitest'
import { newestFromOthers, roughly, sameMessage, threadsOf } from './threads'
import { idsNow, mailEntry } from '../list/entries'
import type { Person, Summary } from '../../../server/api/mail.js'

let uid = 0
const message = (fields: Partial<Summary> = {}): Summary => {
  uid += 1
  return {
    id: `a:INBOX:${fields.uid ?? uid}`,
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
    snippet: '',
    ...fields,
  }
}

describe('threadsOf', () => {
  it('keeps unrelated messages apart, newest first', () => {
    const a = message({ date: '2026-10-01T10:00:00.000Z' })
    const b = message({ date: '2026-10-02T10:00:00.000Z' })
    expect(threadsOf([a, b]).map((t) => t.latest.id)).toEqual([b.id, a.id])
  })

  it('groups replies by the Message-IDs they answer, oldest first within', () => {
    const first = message({ messageId: '<1@x>', date: '2026-10-01T10:00:00.000Z', subject: 'Lunch?' })
    const reply = message({ messageId: '<2@x>', parents: ['<1@x>'], date: '2026-10-02T10:00:00.000Z', subject: 'Re: Lunch?' })
    const later = message({ messageId: '<3@x>', parents: ['<1@x>', '<2@x>'], date: '2026-10-03T10:00:00.000Z', subject: 'Re: Lunch?' })
    const [thread] = threadsOf([later, first, reply])
    expect(thread.messages.map((m) => m.messageId)).toEqual(['<1@x>', '<2@x>', '<3@x>'])
    expect(thread.subject).toBe('Lunch?')
    expect(thread.latest).toBe(later)
    expect(thread.date).toBe(later.date)
  })

  it('joins messages that share a missing parent', () => {
    const a = message({ parents: ['<gone@x>'] })
    const b = message({ parents: ['<gone@x>'] })
    expect(threadsOf([a, b])).toHaveLength(1)
  })

  it('groups by the host thread ID where there is one', () => {
    const a = message({ threadId: 't1', messageId: '<a@x>' })
    const b = message({ threadId: 't1', messageId: '<b@x>' })
    const c = message({ threadId: 't2', messageId: '<c@x>' })
    const threads = threadsOf([a, b, c])
    expect(threads).toHaveLength(2)
    expect(threads.find((t) => t.messages.includes(a))?.messages).toEqual([a, b])
  })

  it('joins a reply Gmail put in a thread of its own because its subject changed', () => {
    const sent = message({ threadId: 't1', messageId: '<a@x>', subject: 'Heizkosten Fragen' })
    const reply = message({ threadId: 't2', messageId: '<b@x>', parents: ['<a@x>'], subject: 'AW: Heizkosten Fragen / PID65121' })
    expect(threadsOf([sent, reply]).map((t) => t.messages)).toEqual([[sent, reply]])
  })

  it('keeps folders and accounts apart', () => {
    const inbox = message({ messageId: '<1@x>' })
    const sent = message({ folder: 'Sent', id: 'a:Sent:1', parents: ['<1@x>'] })
    const other = message({ accountId: 'b', id: 'b:INBOX:1', parents: ['<1@x>'] })
    expect(threadsOf([inbox, sent, other])).toHaveLength(3)
  })

  it('names a conversation by its first message, so the ID holds as replies arrive', () => {
    const first = message({ messageId: '<1@x>', date: '2026-10-01T10:00:00.000Z' })
    const before = threadsOf([first])[0].id
    const reply = message({ messageId: '<2@x>', parents: ['<1@x>'], date: '2026-10-02T10:00:00.000Z' })
    expect(threadsOf([first, reply])[0].id).toBe(before)
    expect(before).toBe('a:INBOX:<1@x>')
  })

  it('is the same entry when an older message renames it, by the messages it had', () => {
    const first = message({ messageId: '<1@x>', date: '2026-10-01T10:00:00.000Z' })
    const second = message({ messageId: '<2@x>', parents: ['<1@x>'], date: '2026-10-02T10:00:00.000Z' })
    const third = message({ messageId: '<3@x>', parents: ['<2@x>'], date: '2026-10-03T10:00:00.000Z' })
    const loaded = threadsOf([third]).map(mailEntry)
    const more = threadsOf([second, third]).map(mailEntry)
    expect(loaded[0].id).not.toBe(more[0].id)
    expect(idsNow(loaded, more)(loaded[0].id)).toBe(more[0].id)
    expect(idsNow(loaded, loaded)(loaded[0].id)).toBe(loaded[0].id)
    expect(idsNow(loaded, threadsOf([first]).map(mailEntry))(loaded[0].id)).toBeUndefined()
  })

  it('is unread while any message is, and starred when any is', () => {
    const a = message({ messageId: '<1@x>', seen: true, starred: false })
    const b = message({ parents: ['<1@x>'], seen: false, starred: true })
    const [thread] = threadsOf([a, b])
    expect(thread.seen).toBe(false)
    expect(thread.starred).toBe(true)
  })

  it('sorts a conversation back from snoozing by when it woke', () => {
    const old = message({ date: '2026-09-01T10:00:00.000Z', woke: '2026-10-20T10:00:00.000Z' })
    const recent = message({ date: '2026-10-10T10:00:00.000Z' })
    const threads = threadsOf([recent, old])
    expect(threads[0].latest).toBe(old)
    expect(threads[0].date).toBe('2026-10-20T10:00:00.000Z')
    expect(threads[0].woke).toBe(true)
    expect(threads[1].woke).toBe(false)
  })

  it('is no longer back from snoozing once a newer message arrives', () => {
    const old = message({ date: '2026-09-01T10:00:00.000Z', woke: '2026-10-20T10:00:00.000Z' })
    const reply = message({ date: '2026-10-21T10:00:00.000Z', parents: [old.messageId!] })
    expect(threadsOf([old, reply])[0].woke).toBe(false)
  })

  it('orders messages with the same date by UID', () => {
    const a = message({ uid: 5, id: 'a:INBOX:5', date: '2026-10-01T10:00:00.000Z' })
    const b = message({ uid: 6, id: 'a:INBOX:6', date: '2026-10-01T10:00:00.000Z' })
    expect(threadsOf([a, b]).map((t) => t.latest.uid)).toEqual([6, 5])
  })
})

const me = { name: 'Me', address: 'me@example.com' }
const isOwn = (p: Person) => p.address === me.address
const thread = (...messages: Summary[]) => threadsOf(messages)[0]

describe('newestFromOthers', () => {
  it('is whoever else wrote last, drafts left out', () => {
    const first = message({ from: { address: 'anna@example.com' } })
    const draft = message({ from: { address: 'ben@example.com' }, draft: true, parents: [first.messageId!] })
    expect(newestFromOthers(thread(first, message({ from: me, parents: [first.messageId!] }), draft).messages, isOwn)).toBe(first)
  })
})

describe('sameMessage', () => {
  it('matches a Message-ID only within the account', () => {
    const own = message({ messageId: '<same@x>' })
    expect(sameMessage(own, { messageId: '<same@x>', accountId: 'a' })).toBe(true)
    expect(sameMessage(own, { messageId: '<same@x>', accountId: 'b' })).toBe(false)
    expect(sameMessage(own, { messageId: '<same@x>' })).toBe(true)
  })
})

describe('roughly', () => {
  it('rounds counts past a thousand down to two digits', () => {
    expect(roughly(999)).toBe('999')
    expect(roughly(1000)).toBe('1,000')
    expect(roughly(10626)).toBe('10,000+')
    expect(roughly(254300)).toBe('250,000+')
  })
})
