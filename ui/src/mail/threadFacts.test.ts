import { describe, expect, it } from 'vitest'
import { threadFacts, type Known } from './threadFacts'
import { threadsOf, type Thread } from './threads'
import type { Account } from '../../../server/api/accounts.ts'
import { Folders, type Folder, type Summary } from '../../../server/api/mail.ts'

let uid = 0
const message = (fields: Partial<Summary> = {}): Summary => {
  uid += 1
  return {
    id: `${fields.accountId ?? 'a'}:${fields.folder ?? 'INBOX'}:${uid}`,
    accountId: 'a',
    folder: 'INBOX',
    uid,
    messageId: `<m${uid}@x>`,
    parents: [],
    threadId: null,
    from: { name: 'Anna', address: 'anna@example.com' },
    to: [],
    subject: 'Hello',
    date: `2026-10-${String(uid % 28 + 1).padStart(2, '0')}T10:00:00.000Z`,
    woke: null,
    seen: true,
    starred: false,
    draft: false,
    snippet: '',
    ...fields,
  }
}
const thread = (...messages: Summary[]): Thread => threadsOf(messages)[0]

const folder = (path: string, fields: Partial<Folder> = {}) => ({ path, name: path, ...fields }) as Folder
const mail: Account = { id: 'a', kind: 'password', name: 'Me', email: 'me@example.com' }
const gmail: Account = { id: 'g', kind: 'google', name: 'Me', email: 'me@gmail.com' }
const known = (more: Partial<Known> = {}): Known => ({
  folders: {
    a: new Folders([folder('INBOX', { role: 'inbox' }), folder('Sent', { role: 'sent' }), folder('Drafts', { role: 'drafts' }), folder('Projects')]),
    g: new Folders([folder('INBOX', { role: 'inbox' }), folder('Work'), folder('[Gmail]/Starred', { role: 'starred' })]),
    s: new Folders([folder('Shared/Team', { shared: { owner: 'team@example.com', inbox: false }, rights: 'lrs' })]),
  },
  accounts: [mail, gmail],
  viewRole: 'inbox',
  draftReplies: {},
  muted: [],
  isOwn: (p) => p.address === 'me@example.com',
  nameOf: (accountId) => accountId,
  ...more,
})

describe('threadFacts', () => {
  it('lets mail leave its folder unless shared read-only', () => {
    const facts = threadFacts(known())
    expect(facts.mayMove([thread(message())])).toBe(true)
    const shared = thread(message({ accountId: 's', folder: 'Shared/Team' }))
    expect(facts.mayMove([shared])).toBe(false)
    expect(facts.mayMark([shared], 'seen')).toBe(true)
    expect(facts.mayMark([shared], 'starred')).toBe(false)
    expect(facts.isShared([shared])).toBe(true)
    expect(facts.snoozesHere([shared])).toBe(true)
    expect(facts.snoozesHere([])).toBe(false)
  })

  it('marks done neither drafts nor Sent mail', () => {
    const facts = threadFacts(known())
    expect(facts.mayMarkDone(thread(message()))).toBe(true)
    expect(facts.mayMarkDone(thread(message({ folder: 'Sent' })))).toBe(false)
    expect(facts.mayMarkDone(thread(message({ draft: true })))).toBe(false)
    expect(facts.isDrafts(thread(message({ folder: 'Drafts' })))).toBe(true)
    expect(threadFacts(known({ viewRole: 'archive' })).mayMarkDone(thread(message()))).toBe(false)
  })

  it('on Gmail, Done in a label only takes the conversation out of the inbox', () => {
    const facts = threadFacts(known())
    expect(facts.staysListed(thread(message({ accountId: 'g', folder: 'Work' })), 'archive')).toBe(true)
    expect(facts.staysListed(thread(message({ accountId: 'g', folder: 'Work' })), 'trash')).toBe(false)
    expect(facts.staysListed(thread(message({ accountId: 'g', folder: 'INBOX' })), 'archive')).toBe(false)
    expect(facts.staysListed(thread(message({ folder: 'Projects' })), 'archive')).toBe(false)
    expect(facts.labelsOf('g')).toBe('folders')
  })

  it('shows an answer or forward by the newest message from others', () => {
    const facts = threadFacts(known())
    const theirs = message({ answered: true, threadId: 't' })
    const mine = message({ from: { name: 'Me', address: 'me@example.com' }, threadId: 't' })
    expect(facts.hasAnswer(thread(theirs, mine))).toBe(true)
    expect(facts.hasForward(thread(theirs, mine))).toBe(false)
    expect(facts.hasAnswer(thread(message({ threadId: 'u' })))).toBe(false)
  })

  it('finds a draft replying to a conversation among the account’s drafts', () => {
    const asked = message({ messageId: '<asked@x>' })
    const facts = threadFacts(known({ draftReplies: { a: [{ threadId: null, ids: ['<asked@x>'] }] } }))
    expect(facts.hasDraft(thread(asked))).toBe(true)
    expect(threadFacts(known()).hasDraft(thread(asked))).toBe(false)
  })

  it('knows a muted conversation by its thread', () => {
    const muted = message({ messageId: '<muted@x>' })
    const facts = threadFacts(known({ muted: [{ id: 'm1', accountId: 'a', threadId: null, ids: ['<muted@x>'], subject: 'Muted' }, { id: 'm2', accountId: 'a', threadId: null, ids: [], list: 'news.example.com', subject: 'News' }] }))
    expect(facts.isMuted(thread(muted))).toBe(true)
    expect(facts.isMuted(thread(message()))).toBe(false)
    expect(facts.isListMuted('a', { id: 'news.example.com', name: 'News' } as Parameters<typeof facts.isListMuted>[1])).toBe(true)
  })
})
