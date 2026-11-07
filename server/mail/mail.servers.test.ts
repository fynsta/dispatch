import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ImapFlow } from 'imapflow'
import { raw, seeder, serversReady, testAccount, eventually } from '../../test/mail-servers.ts'
import * as connections from './connections.ts'
import * as finding from './finding.ts'
import * as imap from './imap.ts'
import * as mailFolders from './folders.ts'
import * as mailMessages from './messages.ts'
import * as changes from './changes.ts'
import * as drafts from './drafts.ts'
import * as correspondents from './correspondents.ts'
import * as mailWatch from './watch.ts'

let account
let client

beforeAll(async () => {
  await serversReady()
  account = testAccount()
  client = await seeder(account)
})

afterAll(async () => {
  await connections.forget(account.id)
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
const listed = (folder) => finding.page(account, folder)

describe('mail against Dovecot', () => {
  it('logs in with the password, and refuses a wrong one', async () => {
    await expect(imap.verify(account, 'pass')).resolves.toBeUndefined()
    await expect(imap.verify(account, 'wrong')).rejects.toThrow()
  })

  it('lists the folders with their roles', async () => {
    const folders = await mailFolders.folders(account)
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
    const first = await finding.page(account, 'INBOX')
    expect(first.messages).toHaveLength(50)
    expect(first.next).toBe(5)
    const older = await finding.page(account, 'INBOX', first.next)
    expect(subjects(older.messages)).toEqual(['Update 1', 'Update 2', 'Update 3', 'Update 4', 'Update 5'])
    expect(older.next).toBeNull()
  })

  it('pages through the inbox oldest first, after the last message listed, with how many are left', async () => {
    const first = await finding.page(account, 'INBOX', null, true)
    expect(subjects(first.messages.slice(0, 2))).toEqual(['Update 1', 'Update 2'])
    expect(first.left).toBe(5)
    const newer = await finding.page(account, 'INBOX', first.next, true)
    expect(subjects(newer.messages)).toEqual(['Update 51', 'Update 52', 'Update 53', 'Update 54', 'Update 55'])
    expect(newer).toMatchObject({ next: null, left: 0 })
  })

  it('sees mail that arrived since the inbox was last open', async () => {
    const before = await finding.page(account, 'INBOX')
    await put('INBOX', { subject: 'Just in' })
    const after = await finding.page(account, 'INBOX')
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
    const { messages } = await finding.page(account, 'INBOX')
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
    expect(subjects(await finding.search(account, 'INBOX', 'Helgoland'))).toEqual(['Ferry times'])
    expect(await finding.search(account, 'INBOX', 'zzz-nothing-like-this')).toEqual([])
  })

  it('finds a conversation across the inbox, Sent and Archive, oldest first', async () => {
    await put('INBOX', { subject: 'Lunch?', id: '<lunch-1@test.local>', date: new Date('2026-10-01T09:00:00Z') })
    await put('Sent', { from: `Me <${account.email}>`, to: 'anna@example.com', subject: 'Re: Lunch?', id: '<lunch-2@test.local>', parents: ['<lunch-1@test.local>'], date: new Date('2026-10-01T10:00:00Z') })
    await put('Archive', { subject: 'Re: Lunch?', id: '<lunch-3@test.local>', parents: ['<lunch-1@test.local>', '<lunch-2@test.local>'], date: new Date('2026-10-01T11:00:00Z') })
    await put('INBOX', { subject: 'Something else', id: '<other@test.local>' })
    await listed('INBOX')
    const found = await finding.conversation(account, 'INBOX', { ids: ['<lunch-1@test.local>'] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['INBOX', '<lunch-1@test.local>'],
      ['Sent', '<lunch-2@test.local>'],
      ['Archive', '<lunch-3@test.local>'],
    ])
  })

  it('opens a message, which marks it read, while reading its list headers does not', async () => {
    const uid = await put('INBOX', { subject: 'Newsletter', headers: ['List-Unsubscribe: <https://news.example.com/u/1>, <mailto:leave@news.example.com>'] })
    const headers = await finding.listHeaders(account, 'INBOX', uid)
    expect(headers).toMatch(/^List-Unsubscribe: <https:\/\/news\.example\.com\/u\/1>/im)
    expect((await flagsOf('INBOX', uid)).has('\\Seen')).toBe(false)
    const parsed = await mailMessages.message(account, 'INBOX', uid)
    expect(parsed.subject).toBe('Newsletter')
    expect(parsed.text.trim()).toBe('Hi there.')
    expect((await flagsOf('INBOX', uid)).has('\\Seen')).toBe(true)
  })

  it('says when a message is gone', async () => {
    await expect(mailMessages.message(account, 'INBOX', 999_999)).rejects.toThrow('This message is gone; it may have been moved.')
  })

  it('stars and unstars, and marks read and unread', async () => {
    const uid = await put('INBOX', { subject: 'Flags' })
    await listed('INBOX')
    await changes.setFlag(account, 'INBOX', [uid], '\\Flagged', true)
    expect((await flagsOf('INBOX', uid)).has('\\Flagged')).toBe(true)
    await changes.setFlag(account, 'INBOX', [uid], '\\Flagged', false)
    expect((await flagsOf('INBOX', uid)).has('\\Flagged')).toBe(false)
    await changes.setFlag(account, 'INBOX', [uid], '\\Seen', true)
    expect((await flagsOf('INBOX', uid)).has('\\Seen')).toBe(true)
  })

  it('counts unread mail in the inbox, mail that just arrived while it was open too', async () => {
    await listed('INBOX')
    const before = await changes.unread(account)
    await put('INBOX', { subject: 'Unread one' })
    expect(await changes.unread(account)).toBe(before + 1)
  })

  it('marks done and moves back with the UIDs the server gives', async () => {
    const id = '<done@test.local>'
    const uid = await put('INBOX', { subject: 'Done with this', id })
    await listed('INBOX')
    const undo = await changes.move(account, 'INBOX', [{ uid, messageId: id }], { role: 'archive' })
    expect(undo).toMatchObject({ accountId: account.id, from: 'Archive', to: 'INBOX', messages: [{ was: uid, messageId: id }] })
    expect(undo.messages[0].uid).toEqual(expect.any(Number))
    expect((await finding.search(account, 'Archive', 'Done with this')).map((m) => m.messageId)).toEqual([id])

    const restored = await changes.restore(account, undo)
    expect(restored).toEqual([{ was: uid, uid: expect.any(Number) }])
    expect(restored[0].uid).not.toBe(uid)
    expect(await finding.search(account, 'Archive', 'Done with this in:done')).toEqual([])
    expect((await finding.search(account, 'INBOX', 'Done with this')).map((m) => m.uid)).toEqual([restored[0].uid])
  })

  it('moves back by Message-ID when the UIDs are not known', async () => {
    const id = '<lost-uid@test.local>'
    const uid = await put('INBOX', { subject: 'Where did it go', id })
    await listed('INBOX')
    const undo = await changes.move(account, 'INBOX', [{ uid, messageId: id }], { path: 'Junk' })
    const restored = await changes.restore(account, { ...undo, messages: undo.messages.map((m) => ({ ...m, uid: undefined })) })
    expect(restored).toEqual([{ was: uid, uid: expect.any(Number) }])
    expect((await finding.search(account, 'INBOX', 'Where did it go')).map((m) => m.messageId)).toEqual([id])
  })

  it('deletes for good what is deleted in Trash', async () => {
    const uid = await put('Trash', { subject: 'Rubbish' })
    await listed('Trash')
    expect(await changes.move(account, 'Trash', [{ uid, messageId: null }], { role: 'trash' })).toBeNull()
    expect(await flagsOf('Trash', uid)).toBeNull()
  })

  it('deletes for good what is deleted in Spam', async () => {
    const uid = await put('Junk', { subject: 'You won' })
    await listed('Junk')
    expect(await changes.move(account, 'Junk', [{ uid, messageId: null }], { role: 'trash' })).toBeNull()
    expect(await flagsOf('Junk', uid)).toBeNull()
    expect((await finding.search(account, 'Trash', 'You won')).length).toBe(0)
  })

  it('clears Trash for good, leaving the inbox alone', async () => {
    const kept = await put('INBOX', { subject: 'Keep me' })
    const gone = [await put('Trash', { subject: 'Rubbish' }), await put('Trash', { subject: 'More rubbish' })]
    await listed('Trash')
    await expect(mailFolders.folderSize(account, 'Trash')).rejects.toThrow()
    const { messages } = await mailFolders.folderSize(account, 'Trash', { own: false })
    expect(messages).toBeGreaterThanOrEqual(2)
    expect(await changes.emptyFolder(account, 'Trash')).toBe(messages)
    for (const uid of gone) expect(await flagsOf('Trash', uid)).toBeNull()
    expect(await flagsOf('INBOX', kept)).not.toBeNull()
  })

  it('says when there is no folder for a role', async () => {
    await expect(changes.move(account, 'INBOX', [{ uid: 1, messageId: null }], { role: 'all' })).rejects.toThrow(`${account.email} has no All Mail folder.`)
  })

  it('makes a Snoozed folder the first time, and finds it after', async () => {
    const path = await mailFolders.snoozeFolder(account)
    expect(path).toBe('Snoozed')
    expect((await mailFolders.folders(account)).find((f) => f.path === 'Snoozed')?.role).toBe('snoozed')
    expect(await mailFolders.snoozeFolder(account)).toBe('Snoozed')
  })

  it('saves a draft, replaces it, and discards it', async () => {
    const first = await drafts.saveDraft(account, Buffer.from(raw({ to: 'carla@example.com', subject: 'Packing list', body: 'Sunscreen' })), null)
    expect(first).toEqual({ folder: 'Drafts', uid: expect.any(Number), uidvalidity: expect.any(String) })
    const flags = await flagsOf('Drafts', first.uid)
    expect([...flags].sort()).toEqual(['\\Draft', '\\Seen'])

    const second = await drafts.saveDraft(account, Buffer.from(raw({ to: 'carla@example.com', subject: 'Packing list', body: 'Sunscreen, hat' })), first)
    expect(await flagsOf('Drafts', first.uid)).toBeNull()
    const [summary] = (await finding.page(account, 'Drafts')).messages.filter((m) => m.uid === second.uid)
    expect(summary).toMatchObject({ draft: true, snippet: 'Sunscreen, hat' })

    await drafts.discardDraft(account, second)
    expect(await flagsOf('Drafts', second.uid)).toBeNull()
  })

  it('files a copy of sent mail in Sent, read', async () => {
    await drafts.saveToSent(account, Buffer.from(raw({ from: account.email, to: 'david@example.com', subject: 'Filed copy' })))
    const [copy] = await finding.search(account, 'Sent', 'Filed copy')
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
      const people = await correspondents.contacts(other)
      expect(people.sort((a, b) => b.weight - a.weight)).toEqual([
        { name: 'Carla Gomez', address: 'carla@example.com', weight: 6 },
        { name: 'David Lee', address: 'david@example.com', weight: 4 },
      ])
    } finally {
      await seed.logout()
      await connections.forget(other.id)
    }
  })

  it('hears of new mail as it arrives, read or not', async () => {
    const other = testAccount()
    const seed = await seeder(other)
    const heard = []
    try {
      mailWatch.watch(other, (account, messages) => heard.push(...messages.map((m) => m.subject)))
      // Mail already there when the watcher opens the inbox is not new to it.
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await seed.append('INBOX', raw({ to: other.email, subject: 'Already read' }), ['\\Seen'])
      await seed.append('INBOX', raw({ to: other.email, subject: 'Are you free tomorrow?' }))
      // At once: the watcher idles from the moment it opens the inbox, and the server announces mail during IDLE.
      await eventually(() => heard.length > 1, 3000)
      expect(heard).toEqual(['Already read', 'Are you free tomorrow?'])
      // And again straight after, once it has fetched that.
      await seed.append('INBOX', raw({ to: other.email, subject: 'One more thing' }))
      await eventually(() => heard.length > 2, 3000)
      expect(heard).toEqual(['Already read', 'Are you free tomorrow?', 'One more thing'])
    } finally {
      await seed.logout()
      await connections.forget(other.id)
    }
  })
})

describe('folders against Dovecot', () => {
  const own = async () => (await mailFolders.folders(account)).filter((f) => !f.role).map((f) => ({ path: f.path, name: f.name, parent: f.parent }))

  it('makes, nests, renames, moves and deletes folders with Dovecot’s delimiter', async () => {
    const projects = await mailFolders.makeFolder(account, 'Projects')
    const apollo = await mailFolders.makeFolder(account, 'Apollo', projects)
    const delimiter = apollo.slice(projects.length, -'Apollo'.length)
    expect(delimiter).toMatch(/^[./]$/)
    expect(await own()).toEqual(expect.arrayContaining([{ path: apollo, name: 'Apollo', parent: projects }]))
    await put(apollo, { subject: 'Launch window' })
    const { path: work } = await mailFolders.renameFolder(account, projects, { name: 'Work' })
    const moved = `${work}${delimiter}Apollo`
    expect(subjects(await listed(moved).then((p) => p.messages))).toEqual(['Launch window'])
    // Out of Work to the top, and back in under another name.
    expect((await mailFolders.renameFolder(account, moved, { parent: null })).path).toBe('Apollo')
    expect((await mailFolders.renameFolder(account, 'Apollo', { parent: work, name: 'Gemini' })).path).toBe(`${work}${delimiter}Gemini`)
    expect(await mailFolders.folderSize(account, work)).toEqual({ folders: 2, messages: 1 })
    expect(await mailFolders.deleteFolder(account, work)).toEqual([`${work}${delimiter}Gemini`, work])
    expect((await own()).map((f) => f.path)).not.toContain(work)
  })

  it('leaves the folders mail goes to by itself alone', async () => {
    await expect(mailFolders.renameFolder(account, 'Sent', { name: 'Outbox' })).rejects.toThrow('Sent is one of the folders mail goes to by itself')
    await expect(mailFolders.deleteFolder(account, 'INBOX')).rejects.toThrow('one of the folders mail goes to by itself')
    await expect(mailFolders.makeFolder(account, 'Old', 'Trash')).rejects.toThrow('Folders can’t go in Trash.')
    expect((await mailFolders.folders(account)).map((f) => f.path)).toEqual(expect.arrayContaining(['INBOX', 'Sent', 'Trash']))
  })
})

describe('folders others share, against Dovecot', () => {
  it('lists them as whose they are, with what the user may do in each, and as no folder of the user’s own', async () => {
    const owner = testAccount('Team')
    const theirs = await seeder(owner)
    try {
      await theirs.mailboxCreate('Support')
      await theirs.mailboxCreate('Projects')
      // Dovecot makes no files for the folders it makes by itself until mail goes in, and can't share them until then.
      for (const folder of ['INBOX', 'Sent']) await theirs.append(folder, raw({ to: owner.email, subject: 'Hello' }))
      // As another mail app shares a folder: SETACL (RFC 4314) on the owner's own connection.
      const share = async (path, rights) => (await theirs.exec('SETACL', [{ type: 'STRING', value: path }, { type: 'STRING', value: account.email }, { type: 'STRING', value: rights }])).next()
      await share('Support', 'lrs')
      await share('Projects', 'lrswite')
      await share('Sent', 'lr')
      await share('INBOX', 'lrswite')
      const prefix = `Shared/${owner.email}`
      // Dovecot learns who shares what with a user as a connection begins: a share shows on Dispatch's next one.
      await connections.forget(account.id)
      const shared = (await mailFolders.folders(account)).filter((f) => f.path.startsWith(prefix))
      // Dovecot orders the letters its own way, and adds RFC 2086's d for t and e.
      const letters = (rights) => [...rights].sort().join('')
      expect(shared.map(({ path, role, parent, shared, rights }) => ({ path, role, parent, shared, rights: letters(rights) }))).toEqual(
        expect.arrayContaining([
          { path: prefix, role: null, parent: 'Shared', shared: { owner: owner.email, inbox: true, role: 'inbox' }, rights: 'deilrstw' },
          { path: `${prefix}/Support`, role: null, parent: prefix, shared: { owner: owner.email, inbox: false, role: null }, rights: 'lrs' },
          { path: `${prefix}/Projects`, role: null, parent: prefix, shared: { owner: owner.email, inbox: false, role: null }, rights: 'deilrstw' },
          // Their Sent is theirs: no folder Dispatch sends into.
          { path: `${prefix}/Sent`, role: null, parent: prefix, shared: { owner: owner.email, inbox: false, role: 'sent' }, rights: 'lr' },
        ]),
      )
      expect((await mailFolders.folders(account)).filter((f) => f.role === 'sent').map((f) => f.path)).toEqual(['Sent'])
    } finally {
      await theirs.logout()
    }
  })

  it('marks their mail done into their Done folder, once they share it, and never into the user’s own', async () => {
    const owner = testAccount('Support')
    const theirs = await seeder(owner)
    try {
      for (const folder of ['INBOX', 'Archive']) await theirs.append(folder, raw({ to: owner.email, subject: `Hello ${folder}` }))
      const share = async (path, rights) => (await theirs.exec('SETACL', [{ type: 'STRING', value: path }, { type: 'STRING', value: account.email }, { type: 'STRING', value: rights }])).next()
      await share('INBOX', 'lrswite')
      await connections.forget(account.id)
      const inbox = `Shared/${owner.email}`
      const [message] = (await listed(inbox)).messages
      await expect(changes.move(account, inbox, [message], { role: 'archive' })).rejects.toThrow(`${owner.email} doesn’t share their Done folder with you, so this mail stays where it is.`)
      await share('Archive', 'lrswite')
      await connections.forget(account.id)
      await listed(inbox)
      const { from } = await changes.move(account, inbox, [message], { role: 'archive' })
      expect(from).toBe(`${inbox}/Archive`)
      await theirs.mailboxOpen('Archive')
      expect(subjects(await theirs.fetchAll('1:*', { envelope: true }).then((ms) => ms.map((m) => m.envelope)))).toEqual(['Hello Archive', 'Hello INBOX'])
      expect(subjects((await listed('Archive')).messages)).not.toContain('Hello INBOX')
    } finally {
      await theirs.logout()
    }
  })
})

describe('a host without UIDPLUS or MOVE, against Dovecot', () => {
  // Dovecot has both; Dispatch's connections for this account are made to think it has neither, the test's own keeps them.
  const connect = ImapFlow.prototype.connect
  let bare
  let other

  beforeAll(async () => {
    bare = testAccount()
    other = await seeder(bare)
    // IMAP4rev2, which ImapFlow enables where it can, has both too.
    ImapFlow.prototype.connect = async function () {
      const without = this !== other && this.options.auth?.user === bare.email
      if (without) this.skipRev2 = true
      await connect.call(this)
      if (without) ['UIDPLUS', 'MOVE', 'IMAP4rev2'].forEach((name) => this.capabilities.delete(name))
    }
  })

  afterAll(async () => {
    ImapFlow.prototype.connect = connect
    await connections.forget(bare.id)
    await other.logout()
  })

  // A message another app marked deleted, and has yet to expunge.
  const markedElsewhere = async (folder) => (await other.append(folder, raw({ to: bare.email, subject: 'Marked elsewhere' }), ['\\Deleted'])).uid
  const flagsThere = async (folder, uid) => {
    const lock = await other.getMailboxLock(folder)
    try {
      await other.noop()
      return (await other.fetchOne(String(uid), { flags: true }, { uid: true }))?.flags ?? null
    } finally {
      lock.release()
    }
  }

  it('archives by copying and deleting only what it moves', async () => {
    const marked = await markedElsewhere('INBOX')
    const id = '<archived-bare@test.local>'
    const uid = (await other.append('INBOX', raw({ to: bare.email, subject: 'Archive me', id }))).uid
    await finding.page(bare, 'INBOX')
    const undo = await changes.move(bare, 'INBOX', [{ uid, messageId: id }], { role: 'archive' })
    expect(undo.from).toBe('Archive')
    expect(await flagsThere('INBOX', uid)).toBeNull()
    expect([...(await flagsThere('INBOX', marked))]).toEqual(['\\Deleted'])
    expect((await finding.search(bare, 'Archive', 'Archive me')).map((m) => m.messageId)).toEqual([id])
  })

  it('deletes in Trash only what it is asked to', async () => {
    const marked = await markedElsewhere('Trash')
    const uid = (await other.append('Trash', raw({ to: bare.email, subject: 'Rubbish' }))).uid
    await finding.page(bare, 'Trash')
    await changes.move(bare, 'Trash', [{ uid, messageId: null }], { role: 'trash' })
    expect(await flagsThere('Trash', uid)).toBeNull()
    expect([...(await flagsThere('Trash', marked))]).toEqual(['\\Deleted'])
  })

  it('discards a draft, leaving another app’s marked one', async () => {
    const marked = await markedElsewhere('Drafts')
    const saved = await drafts.saveDraft(bare, Buffer.from(raw({ to: 'carla@example.com', subject: 'Draft' })), null)
    // Without UIDPLUS, Dispatch does not hear the draft's UID.
    const uid = saved.uid ?? (await changes.uidFor(bare, 'Drafts', (await finding.search(bare, 'Drafts', 'Draft')).find((m) => m.subject === 'Draft').messageId))
    await drafts.discardDraft(bare, { folder: 'Drafts', uid })
    expect(await flagsThere('Drafts', uid)).toBeNull()
    expect([...(await flagsThere('Drafts', marked))]).toEqual(['\\Deleted'])
  })
})
