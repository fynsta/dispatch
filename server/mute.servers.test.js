import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { raw, seeder, serversReady, testAccount } from '../test/mail-servers.js'
import * as mail from './mail.js'
import * as mute from './mute.js'

let account
let client

beforeAll(async () => {
  await serversReady()
  account = testAccount()
  client = await seeder(account)
})

afterAll(async () => {
  await mail.forget(account.id)
  await client.logout()
})

const put = async (subject, fields = {}, flags = []) => {
  await client.append('INBOX', raw({ to: account.email, subject, ...fields }), flags)
  return (await mail.page(account, 'INBOX')).messages.find((m) => m.subject === subject)
}
const subjectsIn = async (folder) => (await mail.page(account, folder)).messages.map((m) => m.subject).sort()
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
    const done = (await mail.page(account, 'Archive')).messages
    expect(done.map((m) => [m.subject, m.seen]).sort()).toEqual([
      ['Re: Reply-all storm', true],
      ['Reply-all storm', false],
    ])

    // An answer to the reply, which names only the reply, is known by the reply's Message-ID, which muting it added.
    await put('Re: Re: Reply-all storm', { id: '<storm-3@test.local>', parents: ['<storm-2@test.local>'] })
    expect(await mute.sweep(account)).toBe(1)
    expect(await subjectsIn('INBOX')).toEqual(['Something else'])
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
