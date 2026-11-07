import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listAccounts, removeAccount, saveAccount } from '../accounts/accounts.ts'
import { updateSettings } from '../settings.ts'
import * as cache from '../mail/cache.ts'
import * as spotlight from './spotlight.ts'

// The stand-in for dispatch-spotlight keeps what it is given in a file of the test's own.
const store = () => JSON.parse(readFileSync(process.env.DISPATCH_FAKE_SPOTLIGHT, 'utf8')).items
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString()
let made = 0
const record = ({ uid = ++made, subject = 'Hello', date = ago(1), ...rest } = {}) => ({
  uid,
  messageId: `<m${uid}@example.com>`,
  parents: [],
  threadId: null,
  from: { name: 'Anna Schmidt', address: 'anna@example.com' },
  to: [{ name: 'Me', address: 'me@example.com' }],
  cc: [],
  bcc: [],
  subject,
  date,
  seen: true,
  starred: false,
  draft: false,
  bulk: false,
  attachment: false,
  snippet: 'A snippet',
  ...rest,
})

let account
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-spotlight-'))
  process.env.DISPATCH_SPOTLIGHT_HELPER = join(import.meta.dirname, '..', '..', 'test', 'fake-spotlight.ts')
  process.env.DISPATCH_FAKE_SPOTLIGHT = join(dir, 'spotlight.json')
  cache.open(join(dir, 'cache'))
  saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: 'me@example.com', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
  account = listAccounts()[0]
  cache.saveFolderList(account.id, [
    { path: 'INBOX', role: 'inbox' },
    { path: 'Archive', role: 'archive' },
    { path: 'Drafts', role: 'drafts' },
    { path: 'Junk', role: 'spam' },
    { path: 'Trash', role: 'trash' },
  ])
})

afterEach(async () => {
  updateSettings({ spotlight: false, keepMail: undefined })
  await spotlight.clear()
  for (const a of listAccounts()) removeAccount(a.id)
  cache.close()
})

const link = (uid) => `dispatch://message?id=%3Cm${uid}%40example.com%3E&account=me%40example.com`

describe('mail in Spotlight', () => {
  it('stays out until Settings turns it on', async () => {
    cache.put(account.id, 'INBOX', [record({ uid: 1 })])
    expect(await spotlight.update()).toEqual({ added: 0, removed: 0 })
    expect(existsSync(process.env.DISPATCH_FAKE_SPOTLIGHT)).toBe(false)
  })

  it('gives Spotlight the mail kept, once each, by the link that opens it, and leaves drafts, Spam and Trash out', async () => {
    updateSettings({ spotlight: true })
    cache.put(account.id, 'INBOX', [record({ uid: 1, subject: 'Lunch on Friday', body: 'See you at noon' })])
    cache.put(account.id, 'Archive', [record({ uid: 2, subject: 'Invoice' }), record({ uid: 1, subject: 'Lunch on Friday' })])
    cache.put(account.id, 'Drafts', [record({ uid: 3, subject: 'Half written', draft: true })])
    cache.put(account.id, 'Junk', [record({ uid: 4, subject: 'You won' })])
    cache.put(account.id, 'Trash', [record({ uid: 5, subject: 'Thrown away' })])
    // Older than Settings → Advanced keeps.
    cache.put(account.id, 'INBOX', [record({ uid: 6, subject: 'Long ago', date: ago(400) })])

    expect(await spotlight.update()).toEqual({ added: 2, removed: 0 })
    expect(Object.keys(store()).sort()).toEqual([link(1), link(2)])
    expect(store()[link(1)]).toEqual({
      id: link(1),
      domain: account.id,
      subject: 'Lunch on Friday',
      from: { name: 'Anna Schmidt', address: 'anna@example.com' },
      to: ['me@example.com'],
      date: expect.any(String),
      text: 'See you at noon',
    })
    expect(store()[link(2)].text).toBe('A snippet')
  })

  it('sends again only what changed, and takes out what went', async () => {
    updateSettings({ spotlight: true })
    cache.put(account.id, 'INBOX', [record({ uid: 1 }), record({ uid: 2 })])
    await spotlight.update()
    expect(await spotlight.update()).toEqual({ added: 0, removed: 0 })

    cache.remove(account.id, 'INBOX', [2])
    cache.putBodies(account.id, 'INBOX', new Map([[1, 'The whole text, fetched later']]))
    expect(await spotlight.update()).toEqual({ added: 1, removed: 1 })
    expect(Object.keys(store())).toEqual([link(1)])
    expect(store()[link(1)].text).toBe('The whole text, fetched later')
  })

  it('takes out a removed account’s mail, and everything once turned off', async () => {
    updateSettings({ spotlight: true })
    cache.put(account.id, 'INBOX', [record({ uid: 1 })])
    await spotlight.update()
    removeAccount(account.id)
    expect(await spotlight.update()).toEqual({ added: 0, removed: 1 })

    saveAccount({ ...account })
    await spotlight.update()
    expect(Object.keys(store())).toHaveLength(1)
    updateSettings({ spotlight: false })
    expect(await spotlight.update()).toEqual({ added: 0, removed: 1 })
    expect(store()).toEqual({})
  })
})
