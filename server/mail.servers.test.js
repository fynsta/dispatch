import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { raw, seeder, serversReady, testAccount, eventually } from '../test/mail-servers.js'
import * as mail from './mail.js'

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

// A message with a date arrives at that date, as Dispatch orders mail by arrival.
const put = async (folder, message, flags = []) => (await client.append(folder, raw({ to: account.email, ...message }), flags, message.date)).uid
// A connection with a folder open learns of changes another one made at its next command; NOOP is that command.
const flagsOf = async (folder, uid) => {
  const lock = await client.getMailboxLock(folder)
  try {
    await client.noop()
    return (await client.fetchOne(String(uid), { flags: true }, { uid: true }))?.flags ?? null
  } finally {
    lock.release()
  }
}
const subjects = (messages) => messages.map((m) => m.subject)
// What the app does before it acts on mail: it loads the folder's list, whose first page brings Dispatch's connection up to date.
const listed = (folder) => mail.page(account, folder)

describe('mail against Dovecot', () => {
  it('logs in with the password, and refuses a wrong one', async () => {
    await expect(mail.verify(account, 'pass')).resolves.toBeUndefined()
    await expect(mail.verify(account, 'wrong')).rejects.toThrow()
  })

  it('lists the folders with their roles', async () => {
    const folders = await mail.folders(account)
    expect(Object.fromEntries(folders.map((f) => [f.path, f.role]))).toEqual({
      INBOX: 'inbox',
      Sent: 'sent',
      Drafts: 'drafts',
      Archive: 'archive',
      Junk: 'spam',
      Trash: 'trash',
    })
  })

  it('pages through the inbox, newest first in fifty', async () => {
    for (let i = 1; i <= 55; i++) await put('INBOX', { subject: `Update ${i}`, date: new Date(Date.UTC(2026, 8, 1, 0, i)) }, ['\\Seen'])
    const first = await mail.page(account, 'INBOX')
    expect(first.messages).toHaveLength(50)
    expect(first.next).toBe(5)
    const older = await mail.page(account, 'INBOX', first.next)
    expect(subjects(older.messages)).toEqual(['Update 1', 'Update 2', 'Update 3', 'Update 4', 'Update 5'])
    expect(older.next).toBeNull()
  })

  it('sees mail that arrived since the inbox was last open', async () => {
    const before = await mail.page(account, 'INBOX')
    await put('INBOX', { subject: 'Just in' })
    const after = await mail.page(account, 'INBOX')
    expect(after.messages.length).toBe(Math.min(before.messages.length + 1, 50))
    expect(after.messages.some((m) => m.subject === 'Just in')).toBe(true)
  })

  it('sums up a message for the list', async () => {
    const uid = await put('INBOX', {
      from: 'Ben Okafor <ben@example.com>',
      subject: 'Quarterly numbers',
      id: '<numbers@test.local>',
      parents: ['<q2@test.local>'],
      body: 'Here are   the numbers\r\nfor Q3.',
    })
    const { messages } = await mail.page(account, 'INBOX')
    const summary = messages.find((m) => m.uid === uid)
    expect(summary).toMatchObject({
      id: `${account.id}:INBOX:${uid}`,
      accountId: account.id,
      folder: 'INBOX',
      messageId: '<numbers@test.local>',
      parents: ['<q2@test.local>'],
      threadId: null,
      from: { name: 'Ben Okafor', address: 'ben@example.com' },
      subject: 'Quarterly numbers',
      seen: false,
      starred: false,
      draft: false,
      snippet: 'Here are the numbers for Q3.',
    })
  })

  it('searches the text of a folder', async () => {
    await put('INBOX', { subject: 'Ferry times', body: 'The ferry to Helgoland leaves at nine.' })
    await listed('INBOX')
    expect(subjects(await mail.search(account, 'INBOX', 'Helgoland'))).toEqual(['Ferry times'])
    expect(await mail.search(account, 'INBOX', 'zzz-nothing-like-this')).toEqual([])
  })

  it('finds a conversation across the inbox, Sent and Archive, oldest first', async () => {
    await put('INBOX', { subject: 'Lunch?', id: '<lunch-1@test.local>', date: new Date('2026-10-01T09:00:00Z') })
    await put('Sent', { from: `Me <${account.email}>`, to: 'anna@example.com', subject: 'Re: Lunch?', id: '<lunch-2@test.local>', parents: ['<lunch-1@test.local>'], date: new Date('2026-10-01T10:00:00Z') })
    await put('Archive', { subject: 'Re: Lunch?', id: '<lunch-3@test.local>', parents: ['<lunch-1@test.local>', '<lunch-2@test.local>'], date: new Date('2026-10-01T11:00:00Z') })
    await put('INBOX', { subject: 'Something else', id: '<other@test.local>' })
    await listed('INBOX')
    const found = await mail.conversation(account, 'INBOX', { ids: ['<lunch-1@test.local>'] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['INBOX', '<lunch-1@test.local>'],
      ['Sent', '<lunch-2@test.local>'],
      ['Archive', '<lunch-3@test.local>'],
    ])
  })

  it('opens a message, which marks it read, while reading its list headers does not', async () => {
    const uid = await put('INBOX', { subject: 'Newsletter', headers: ['List-Unsubscribe: <https://news.example.com/u/1>, <mailto:leave@news.example.com>'] })
    const headers = await mail.listHeaders(account, 'INBOX', uid)
    expect(headers).toMatch(/^List-Unsubscribe: <https:\/\/news\.example\.com\/u\/1>/im)
    expect((await flagsOf('INBOX', uid)).has('\\Seen')).toBe(false)
    const parsed = await mail.message(account, 'INBOX', uid)
    expect(parsed.subject).toBe('Newsletter')
    expect(parsed.text.trim()).toBe('Hi there.')
    expect((await flagsOf('INBOX', uid)).has('\\Seen')).toBe(true)
  })

  it('says when a message is gone', async () => {
    await expect(mail.message(account, 'INBOX', 999_999)).rejects.toThrow('This message is gone; it may have been moved.')
  })

  it('stars and unstars, and marks read and unread', async () => {
    const uid = await put('INBOX', { subject: 'Flags' })
    await listed('INBOX')
    await mail.setFlag(account, 'INBOX', [uid], '\\Flagged', true)
    expect((await flagsOf('INBOX', uid)).has('\\Flagged')).toBe(true)
    await mail.setFlag(account, 'INBOX', [uid], '\\Flagged', false)
    expect((await flagsOf('INBOX', uid)).has('\\Flagged')).toBe(false)
    await mail.setFlag(account, 'INBOX', [uid], '\\Seen', true)
    expect((await flagsOf('INBOX', uid)).has('\\Seen')).toBe(true)
  })

  it('counts unread mail in the inbox, mail that just arrived while it was open too', async () => {
    await listed('INBOX')
    const before = await mail.unread(account)
    await put('INBOX', { subject: 'Unread one' })
    expect(await mail.unread(account)).toBe(before + 1)
  })

  it('marks done and moves back with the UIDs the server gives', async () => {
    const id = '<done@test.local>'
    const uid = await put('INBOX', { subject: 'Done with this', id })
    await listed('INBOX')
    const undo = await mail.move(account, 'INBOX', [{ uid, messageId: id }], { role: 'archive' })
    expect(undo).toMatchObject({ accountId: account.id, from: 'Archive', to: 'INBOX', messages: [{ was: uid, messageId: id }] })
    expect(undo.messages[0].uid).toEqual(expect.any(Number))
    expect((await mail.search(account, 'Archive', 'Done with this')).map((m) => m.messageId)).toEqual([id])

    const restored = await mail.restore(account, undo)
    expect(restored).toEqual([{ was: uid, uid: expect.any(Number) }])
    expect(restored[0].uid).not.toBe(uid)
    expect(await mail.search(account, 'Archive', 'Done with this in:done')).toEqual([])
    expect((await mail.search(account, 'INBOX', 'Done with this')).map((m) => m.uid)).toEqual([restored[0].uid])
  })

  it('moves back by Message-ID when the UIDs are not known', async () => {
    const id = '<lost-uid@test.local>'
    const uid = await put('INBOX', { subject: 'Where did it go', id })
    await listed('INBOX')
    const undo = await mail.move(account, 'INBOX', [{ uid, messageId: id }], { path: 'Junk' })
    const restored = await mail.restore(account, { ...undo, messages: undo.messages.map((m) => ({ ...m, uid: undefined })) })
    expect(restored).toEqual([{ was: uid, uid: expect.any(Number) }])
    expect((await mail.search(account, 'INBOX', 'Where did it go')).map((m) => m.messageId)).toEqual([id])
  })

  it('deletes for good what is deleted in Trash', async () => {
    const uid = await put('Trash', { subject: 'Rubbish' })
    await listed('Trash')
    expect(await mail.move(account, 'Trash', [{ uid, messageId: null }], { role: 'trash' })).toBeNull()
    expect(await flagsOf('Trash', uid)).toBeNull()
  })

  it('clears Trash for good, leaving the inbox alone', async () => {
    const kept = await put('INBOX', { subject: 'Keep me' })
    const gone = [await put('Trash', { subject: 'Rubbish' }), await put('Trash', { subject: 'More rubbish' })]
    await listed('Trash')
    await expect(mail.folderSize(account, 'Trash')).rejects.toThrow()
    const { messages } = await mail.folderSize(account, 'Trash', { own: false })
    expect(messages).toBeGreaterThanOrEqual(2)
    expect(await mail.emptyFolder(account, 'Trash')).toBe(messages)
    for (const uid of gone) expect(await flagsOf('Trash', uid)).toBeNull()
    expect(await flagsOf('INBOX', kept)).not.toBeNull()
  })

  it('says when there is no folder for a role', async () => {
    await expect(mail.move(account, 'INBOX', [{ uid: 1, messageId: null }], { role: 'all' })).rejects.toThrow(`${account.email} has no all folder.`)
  })

  it('makes a Snoozed folder the first time, and finds it after', async () => {
    const path = await mail.snoozeFolder(account)
    expect(path).toBe('Snoozed')
    expect((await mail.folders(account)).find((f) => f.path === 'Snoozed')?.role).toBe('snoozed')
    expect(await mail.snoozeFolder(account)).toBe('Snoozed')
  })

  it('saves a draft, replaces it, and discards it', async () => {
    const first = await mail.saveDraft(account, Buffer.from(raw({ to: 'carla@example.com', subject: 'Packing list', body: 'Sunscreen' })), null)
    expect(first).toEqual({ folder: 'Drafts', uid: expect.any(Number) })
    const flags = await flagsOf('Drafts', first.uid)
    expect([...flags].sort()).toEqual(['\\Draft', '\\Seen'])

    const second = await mail.saveDraft(account, Buffer.from(raw({ to: 'carla@example.com', subject: 'Packing list', body: 'Sunscreen, hat' })), first)
    expect(await flagsOf('Drafts', first.uid)).toBeNull()
    const [summary] = (await mail.page(account, 'Drafts')).messages.filter((m) => m.uid === second.uid)
    expect(summary).toMatchObject({ draft: true, snippet: 'Sunscreen, hat' })

    await mail.discardDraft(account, second)
    expect(await flagsOf('Drafts', second.uid)).toBeNull()
  })

  it('files a copy of sent mail in Sent, read', async () => {
    await mail.saveToSent(account, Buffer.from(raw({ from: account.email, to: 'david@example.com', subject: 'Filed copy' })))
    const [copy] = await mail.search(account, 'Sent', 'Filed copy')
    expect(copy).toMatchObject({ subject: 'Filed copy', seen: true })
  })

  it('suggests the people written to and heard from, leaving out robots and the account itself', async () => {
    const other = testAccount()
    const seed = await seeder(other)
    try {
      for (const to of ['Carla Gomez <carla@example.com>', 'carla@example.com, David Lee <david@example.com>']) {
        await seed.append('Sent', raw({ from: other.email, to, subject: 'Plans' }), ['\\Seen'])
      }
      for (const from of ['David Lee <david@example.com>', 'noreply@shop.example', `Me <${other.email}>`]) {
        await seed.append('INBOX', raw({ from, to: other.email }))
      }
      const people = await mail.contacts(other)
      expect(people.sort((a, b) => b.weight - a.weight)).toEqual([
        { name: 'Carla Gomez', address: 'carla@example.com', weight: 6 },
        { name: 'David Lee', address: 'david@example.com', weight: 4 },
      ])
    } finally {
      await seed.logout()
      await mail.forget(other.id)
    }
  })

  it('hears of new mail as it arrives, unread only', async () => {
    const other = testAccount()
    const seed = await seeder(other)
    const heard = []
    try {
      mail.watch(other, (account, messages) => heard.push(...messages.map((m) => m.subject)))
      // Mail already there when the watcher opens the inbox is not new to it.
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await seed.append('INBOX', raw({ to: other.email, subject: 'Already read' }), ['\\Seen'])
      await seed.append('INBOX', raw({ to: other.email, subject: 'Are you free tomorrow?' }))
      // At once: the watcher idles from the moment it opens the inbox, and the server announces mail during IDLE.
      await eventually(() => heard.length > 0, 3000)
      expect(heard).toEqual(['Are you free tomorrow?'])
      // And again straight after, once it has fetched that.
      await seed.append('INBOX', raw({ to: other.email, subject: 'One more thing' }))
      await eventually(() => heard.length > 1, 3000)
      expect(heard).toEqual(['Are you free tomorrow?', 'One more thing'])
    } finally {
      await seed.logout()
      await mail.forget(other.id)
    }
  })
})

describe('folders against Dovecot', () => {
  const own = async () => (await mail.folders(account)).filter((f) => !f.role).map((f) => ({ path: f.path, name: f.name, parent: f.parent }))

  it('makes, nests, renames, moves and deletes folders with Dovecot’s delimiter', async () => {
    const projects = await mail.makeFolder(account, 'Projects')
    const apollo = await mail.makeFolder(account, 'Apollo', projects)
    const delimiter = apollo.slice(projects.length, -'Apollo'.length)
    expect(delimiter).toMatch(/^[./]$/)
    expect(await own()).toEqual(expect.arrayContaining([{ path: apollo, name: 'Apollo', parent: projects }]))
    await put(apollo, { subject: 'Launch window' })
    const { path: work } = await mail.renameFolder(account, projects, { name: 'Work' })
    const moved = `${work}${delimiter}Apollo`
    expect(subjects(await listed(moved).then((p) => p.messages))).toEqual(['Launch window'])
    // Out of Work to the top, and back in under another name.
    expect((await mail.renameFolder(account, moved, { parent: null })).path).toBe('Apollo')
    expect((await mail.renameFolder(account, 'Apollo', { parent: work, name: 'Gemini' })).path).toBe(`${work}${delimiter}Gemini`)
    expect(await mail.folderSize(account, work)).toEqual({ folders: 2, messages: 1 })
    expect(await mail.deleteFolder(account, work)).toEqual([`${work}${delimiter}Gemini`, work])
    expect((await own()).map((f) => f.path)).not.toContain(work)
  })

  it('leaves the folders mail goes to by itself alone', async () => {
    await expect(mail.renameFolder(account, 'Sent', { name: 'Outbox' })).rejects.toThrow('Sent is one of the folders mail goes to by itself')
    await expect(mail.deleteFolder(account, 'INBOX')).rejects.toThrow('one of the folders mail goes to by itself')
    await expect(mail.makeFolder(account, 'Old', 'Trash')).rejects.toThrow('Folders can’t go in Trash.')
    expect((await mail.folders(account)).map((f) => f.path)).toEqual(expect.arrayContaining(['INBOX', 'Sent', 'Trash']))
  })
})
