import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { raw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import * as cache from './cache.ts'
import * as mute from './mute.ts'
import * as outbox from './outbox.ts'
import * as connections from './connections.ts'
import * as finding from './finding.ts'

let account
let client

beforeAll(async () => {
  await serversReady()
  // The copy of mail, which keeps what the outbox is to do.
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mute-')))
  account = testAccount()
  client = await seeder(account)
})

afterAll(async () => {
  await connections.forget(account.id)
  await client.logout()
  cache.close()
})

const put = async (subject, fields = {}, flags = []) => {
  await client.append('INBOX', raw({ to: account.email, subject, ...fields }), flags)
  return (await finding.page(account, 'INBOX')).messages.find((m) => m.subject === subject)
}
// What the server has, once what waits in the outbox is done there.
const subjectsIn = async (folder) => (await outbox.ready(account.id), (await finding.page(account, folder)).messages.map((m) => m.subject).sort())
const itemOf = (m) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid, messageId: m.messageId })

describe('mute against Dovecot', () => {
  it('marks a conversation done, sends what comes in for it to Done read, and leaves other mail', async () => {
    const first = await put('Reply-all storm', { id: '<storm@test.local>' })
    const undo = await mute.mute([{ items: [itemOf(first)], ids: ['<storm@test.local>'], threadId: null, subject: first.subject }])
    expect(undo).toHaveLength(1)
    expect(await subjectsIn('INBOX')).toEqual([])
    expect(mute.list()).toEqual([{ accountId: account.id, threadId: null, ids: ['<storm@test.local>'] }])

    // New mail is announced on the watching connection, before Dispatch's own has seen it arrive.
    const arrived = async (subject, id, parents = []) => {
      const { uid } = await client.append('INBOX', raw({ to: account.email, subject, id, parents }), [])
      return { uid, messageId: id, parents, threadId: null, subject }
    }
    const reply = await arrived('Re: Reply-all storm', '<storm-2@test.local>', ['<storm@test.local>'])
    const other = await arrived('Something else', '<else@test.local>')
    expect(await mute.muffle(account, [reply, other])).toEqual([other])
    expect(await subjectsIn('INBOX')).toEqual(['Something else'])
    const done = (await finding.page(account, 'Archive')).messages
    expect(done.map((m) => [m.subject, m.seen]).sort()).toEqual([
      ['Re: Reply-all storm', true],
      ['Reply-all storm', false],
    ])

    // An answer to the reply, which names only the reply, is known by the reply's Message-ID, which muting it added.
    await put('Re: Re: Reply-all storm', { id: '<storm-3@test.local>', parents: ['<storm-2@test.local>'] })
    expect(await mute.sweep(account)).toBe(1)
    expect(await subjectsIn('INBOX')).toEqual(['Something else'])
  })

  it('mutes a mailing list: its mail in the inbox goes to Done, and what it sends later goes there read', async () => {
    const list = ['List-Id: Dev talk <dev.lists.example.org>']
    const thread = await put('Release planning', { id: '<release@test.local>', headers: list })
    await put('Build is red', { id: '<red@test.local>', headers: list })
    await put('Lunch?', { id: '<lunch@test.local>' })
    // Another list whose ID has this one's in it is not this list.
    await put('Dev talk digest', { headers: ['List-Id: <digest.dev.lists.example.org>'] })
    expect(thread.list).toBe('dev.lists.example.org')

    const undo = await mute.mute([{ items: [itemOf(thread)], ids: ['<release@test.local>'], threadId: null }], { accountId: account.id, id: 'dev.lists.example.org', name: 'Dev talk' })
    expect(undo).toHaveLength(2)
    expect(await subjectsIn('INBOX')).toEqual(['Dev talk digest', 'Lunch?', 'Something else'])
    expect(mute.list()).toContainEqual({ accountId: account.id, threadId: null, ids: [], list: 'dev.lists.example.org', name: 'Dev talk' })

    const { uid } = await client.append('INBOX', raw({ to: account.email, subject: 'New thread on the list', headers: list }), [])
    const arrived = { uid, messageId: '<new@test.local>', parents: [], threadId: null, list: 'dev.lists.example.org' }
    expect(await mute.muffle(account, [arrived])).toEqual([])
    const done = (await finding.page(account, 'Archive')).messages.filter((m) => m.list === 'dev.lists.example.org')
    expect(done.map((m) => [m.subject, m.seen]).sort()).toEqual([
      ['Build is red', false],
      ['New thread on the list', true],
      ['Release planning', false],
    ])

    // What came while Dispatch was not running.
    await put('Weekly sync', { headers: list })
    expect(await mute.sweep(account)).toBe(1)

    // Unmuting a conversation of it leaves the list muted; unmuting the list doesn't.
    mute.unmute([{ items: [itemOf(thread)], ids: ['<release@test.local>'] }])
    expect(mute.list().some((e) => e.list === 'dev.lists.example.org')).toBe(true)
    mute.unmute([], { accountId: account.id, id: 'dev.lists.example.org' })
    expect(mute.list().some((e) => e.list)).toBe(false)
  })

  it('unmutes, and forgets a conversation moved back to the inbox by hand', async () => {
    const first = await put('Planning', { id: '<plan@test.local>' })
    await mute.mute([{ items: [itemOf(first)], ids: ['<plan@test.local>'], threadId: null, subject: 'Planning' }])
    mute.unmute([{ items: [itemOf(first)], ids: ['<plan@test.local>'] }])
    expect(mute.list().some((e) => e.ids.includes('<plan@test.local>'))).toBe(false)

    const again = await put('Standup', { id: '<standup@test.local>' })
    await mute.mute([{ items: [itemOf(again)], ids: [], threadId: null, subject: 'Standup' }])
    mute.forget([{ accountId: account.id, messageId: '<standup@test.local>' }])
    expect(mute.list().some((e) => e.ids.includes('<standup@test.local>'))).toBe(false)
  })
})
