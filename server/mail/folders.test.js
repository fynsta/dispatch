// An account's folders over IMAP and Graph: their roles, whose they are, Outlook's and Exchange's, and the user's own.
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.js'
import { FakeHost, GMAIL_FOLDERS, IMAP_FOLDERS } from '../../test/fake-imap.js'
import { setSecret } from '../accounts/accounts.js'
import * as cache from './cache.js'
import * as mail from './mail.js'

vi.mock('imapflow', () => import('../../test/fake-imap.js'))

vi.mock('../accounts/oauth.js', () => ({ accessToken: vi.fn(async () => 'access-token') }))

const made = []

function imapAccount(fields = {}) {
  const account = {
    id: randomUUID(),
    kind: 'password',
    name: 'Me',
    email: 'me@example.com',
    username: '',
    imap: { host: 'imap.example.com', port: 993 },
    smtp: { host: 'smtp.example.com', port: 465 },
    ...fields,
  }
  setSecret(account.id, 'secret')
  made.push(account)
  return account
}

function gmailAccount() {
  const account = { id: randomUUID(), kind: 'google', name: 'Me', email: 'me@gmail.com', username: 'me@gmail.com', imap: { host: 'imap.gmail.com', port: 993 } }
  made.push(account)
  return account
}

let host

let gmail

beforeEach(() => {
  host = new FakeHost('imap.example.com')
  gmail = new FakeHost('imap.gmail.com', { folders: GMAIL_FOLDERS })
})

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(made.splice(0).map((a) => mail.forget(a.id)))
  resetData()
})

describe('folders', () => {
  it('names each folder by its role', async () => {
    host = new FakeHost('imap.example.com', {
      folders: [
        { path: 'INBOX' },
        ...IMAP_FOLDERS.slice(1),
        { path: 'Snoozed' },
        { path: 'Projects' },
        { path: 'Starred', specialUse: '\\Flagged' },
        { path: 'All', specialUse: '\\All' },
        { path: 'Parent', flags: ['\\Noselect'] },
        { path: 'Gone', flags: ['\\NonExistent'] },
      ],
    })
    expect(await mail.folders(imapAccount())).toEqual([
      { path: 'INBOX', name: 'INBOX', role: 'inbox', parent: null },
      { path: 'Sent', name: 'Sent', role: 'sent', parent: null },
      { path: 'Drafts', name: 'Drafts', role: 'drafts', parent: null },
      { path: 'Archive', name: 'Archive', role: 'archive', parent: null },
      { path: 'Junk', name: 'Junk', role: 'spam', parent: null },
      { path: 'Trash', name: 'Trash', role: 'trash', parent: null },
      { path: 'Snoozed', name: 'Snoozed', role: 'snoozed', parent: null },
      { path: 'Projects', name: 'Projects', role: null, parent: null },
      { path: 'Starred', name: 'Starred', role: 'starred', parent: null },
      { path: 'All', name: 'All', role: 'all', parent: null },
    ])
  })

  it('counts the drafts an account has, 0 where it has no Drafts', async () => {
    host = new FakeHost('imap.example.com')
    host.add('Drafts', [{ flags: ['\\Draft', '\\Seen'] }, { flags: ['\\Draft', '\\Seen'] }])
    expect(await mail.draftCount(imapAccount())).toBe(2)
    host = new FakeHost('imap.example.com', { folders: [{ path: 'INBOX' }] })
    expect(await mail.draftCount(imapAccount())).toBe(0)
  })

  it('lists the conversations the copy of Drafts answers, leaving out drafts that start one', async () => {
    host = new FakeHost('imap.example.com')
    const account = imapAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      const draft = (uid, fields) => ({ uid, subject: 'Draft', date: new Date(Date.UTC(2026, 0, uid)).toISOString(), draft: true, seen: true, from: { address: 'me@example.com' }, to: [], ...fields })
      cache.put(account.id, 'Drafts', [draft(1, { parents: ['<a@x>', '<b@x>'] }), draft(2, { threadId: '77' })])
      expect(await mail.draftReplies(account)).toEqual([{ threadId: null, ids: ['<a@x>', '<b@x>'] }])
    } finally {
      cache.close()
    }
  })

  it('keeps a Gmail draft in a conversation by its thread ID alone, as Gmail threads by subject too', async () => {
    const account = gmailAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      const draft = { uid: 1, subject: 'Re: Ports', date: new Date(Date.UTC(2026, 0, 1)).toISOString(), draft: true, seen: true, from: { address: 'me@example.com' }, to: [], parents: [], threadId: '77' }
      cache.put(account.id, '[Gmail]/Drafts', [draft])
      expect(await mail.draftReplies(account)).toEqual([{ threadId: '77', ids: [] }])
    } finally {
      cache.close()
    }
  })

  it('says which folder a folder is in', async () => {
    host = new FakeHost('imap.example.com', {
      folders: [{ path: 'INBOX' }, { path: 'Projects' }, { path: 'Projects/Pitch Night' }, { path: 'Clients', flags: ['\\Noselect'] }, { path: 'Clients/Acme' }],
    })
    expect((await mail.folders(imapAccount())).map((f) => [f.path, f.parent])).toEqual([
      ['INBOX', null],
      ['Projects', null],
      ['Projects/Pitch Night', 'Projects'],
      ['Clients/Acme', 'Clients'],
    ])
  })

  it('knows Gmail’s folders by their special use', async () => {
    const folders = await mail.folders(gmailAccount())
    expect(folders.map((f) => [f.name, f.role])).toEqual([
      ['INBOX', 'inbox'],
      ['All Mail', 'all'],
      ['Drafts', 'drafts'],
      ['Sent Mail', 'sent'],
      ['Spam', 'spam'],
      ['Starred', 'starred'],
      ['Trash', 'trash'],
    ])
  })

  it('keeps Gmail’s Important from being changed, and leaves out [Gmail] where Gmail lists it as a folder', async () => {
    // As ImapFlow lists them: it knows no \Important, so that flag gives no special use. Some accounts' [Gmail] isn't \Noselect.
    gmail = new FakeHost('imap.gmail.com', {
      folders: [...GMAIL_FOLDERS.filter((f) => f.path !== '[Gmail]'), { path: '[Gmail]', flags: ['\\HasChildren'] }, { path: '[Gmail]/Wichtig', flags: ['\\HasNoChildren', '\\Important'] }],
    })
    const account = gmailAccount()
    const folders = await mail.folders(account)
    expect(folders.map((f) => f.path)).not.toContain('[Gmail]')
    expect(folders.find((f) => f.path === '[Gmail]/Wichtig').role).toBe('important')
    await expect(mail.deleteFolder(account, '[Gmail]/Wichtig')).rejects.toThrow('stays as it is')
    expect(gmail.called('mailboxDelete')).toHaveLength(0)
  })

  it('finds the folder for a role, listing the folders once', async () => {
    const account = imapAccount()
    expect(await mail.folderFor(account, 'sent')).toBe('Sent')
    expect(await mail.folderFor(account, 'trash')).toBe('Trash')
    expect(await mail.folderFor(account, 'snoozed')).toBeUndefined()
    expect(host.called('list')).toHaveLength(1)
  })

  it('makes a Snoozed folder the first time', async () => {
    const account = imapAccount()
    expect(await mail.snoozeFolder(account)).toBe('Snoozed')
    expect(await mail.folderFor(account, 'snoozed')).toBe('Snoozed')
    expect(await mail.snoozeFolder(account)).toBe('Snoozed')
    expect(host.called('mailboxCreate')).toHaveLength(1)
  })

  it('names it Dispatch Snoozed where the host keeps Snoozed for itself', async () => {
    host.refuseCreate.add('Snoozed')
    const account = imapAccount()
    expect(await mail.snoozeFolder(account)).toBe('Dispatch Snoozed')
    expect(await mail.folderFor(account, 'snoozed')).toBe('Dispatch Snoozed')
  })

  it('says so when the host refuses both names', async () => {
    host.refuseCreate.add('Snoozed').add('Dispatch Snoozed')
    await expect(mail.snoozeFolder(imapAccount())).rejects.toThrow('me@example.com would not let Dispatch make a Snoozed folder.')
  })
})

describe('whose a folder is', () => {
  const client = { namespaces: { personal: [{ prefix: '', delimiter: '/' }], other: [{ prefix: 'Shared/', delimiter: '/' }], shared: [{ prefix: 'Public/', delimiter: '/' }] } }

  it('is another user’s in the namespace of other users’ folders, their inbox at its top', () => {
    expect(mail.sharedOf(client, 'Shared/team@acme.de')).toEqual({ owner: 'team@acme.de', inbox: true })
    expect(mail.sharedOf(client, 'Shared/team@acme.de/Support/2026')).toEqual({ owner: 'team@acme.de', inbox: false })
  })

  it('is no one’s in a namespace of public folders, and the user’s own elsewhere', () => {
    expect(mail.sharedOf(client, 'Public/Announcements')).toEqual({ owner: null, inbox: false })
    expect(mail.sharedOf(client, 'Shared notes')).toBeNull()
    expect(mail.sharedOf(client, 'INBOX')).toBeNull()
    expect(mail.sharedOf({}, 'Shared/team@acme.de')).toBeNull()
  })

  it('asks what the user may do in a shared folder by its name as the host has it, non-ASCII too', async () => {
    host.namespaces = client.namespaces
    host.addFolder({ path: 'Shared/anna/Entwürfe' })
    // An IMAP4rev1 host knows the folder as Shared/anna/Entw&APw-rfe (RFC 3501's modified UTF-7).
    host.rights = { 'Shared/anna/Entw&APw-rfe': 'lrs' }
    const folders = await mail.folders(imapAccount())
    expect(folders.find((f) => f.path === 'Shared/anna/Entwürfe').rights).toBe('lrs')
  })
})

describe('Outlook’s folders', () => {
  // Outlook's IMAP lists the mailbox's calendars, contacts and notes beside its mail; Graph lists only the mail folders.
  const OUTLOOK = [
    ...IMAP_FOLDERS,
    { path: 'INBOX/Newsletters' },
    { path: 'Verlauf der Unterhaltung' },
    { path: 'Postausgang' },
    { path: 'Kalender' },
    { path: 'Kalender/Geburtstage' },
    { path: 'Kontakte' },
    { path: 'Notizen' },
  ]
  const MAIL = { 'me/mailFolders': [{ id: 'in', displayName: 'Posteingang', childFolderCount: 1 }, { id: 'v', displayName: 'Verlauf der Unterhaltung' }, { id: 'o', displayName: 'Postausgang' }], 'me/mailFolders/in/childFolders': [{ id: 'n', displayName: 'Newsletters' }] }
  let graphFolders
  let refuse
  const asked = vi.fn()

  function outlookAccount() {
    const account = { id: randomUUID(), kind: 'microsoft', name: 'Me', email: 'me@northwind.test', username: 'me@northwind.test', imap: { host: 'outlook.office365.com', port: 993 } }
    made.push(account)
    return account
  }

  beforeEach(() => {
    host = new FakeHost('outlook.office365.com', { folders: OUTLOOK })
    graphFolders = structuredClone(MAIL)
    refuse = false
    asked.mockClear()
    vi.stubGlobal('fetch', async (url) => {
      const path = new URL(url).pathname.replace('/v1.0/', '')
      asked(path)
      if (refuse) return new Response(JSON.stringify({ error: { message: 'Access is denied.' } }), { status: 403 })
      const builtIn = { inbox: 'in', conversationhistory: 'v', outbox: 'o' }[path.replace('me/mailFolders/', '')]
      if (builtIn) return Response.json({ id: builtIn })
      if (/^me\/mailFolders\/[a-z]+$/.test(path)) return new Response(JSON.stringify({ error: { message: 'Not found.' } }), { status: 404 })
      return Response.json({ value: graphFolders[path] ?? [] })
    })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('shows only the folders Graph lists as mail, and those with a role', async () => {
    expect((await mail.folders(outlookAccount())).map((f) => f.path)).toEqual(['INBOX', 'Sent', 'Drafts', 'Archive', 'Junk', 'Trash', 'INBOX/Newsletters', 'Verlauf der Unterhaltung'])
  })

  it('gives Outlook’s own folders a role, which keeps them from being changed, and leaves out its Outbox', async () => {
    const account = outlookAccount()
    const folders = await mail.folders(account)
    expect(folders.find((f) => f.path === 'Verlauf der Unterhaltung').role).toBe('history')
    expect(folders.find((f) => f.path === 'INBOX/Newsletters').role).toBeNull()
    await expect(mail.deleteFolder(account, 'Verlauf der Unterhaltung')).rejects.toThrow('stays as it is')
  })

  it('says why the server won’t delete a folder with folders it doesn’t show', async () => {
    const account = outlookAccount()
    host.refuseDelete = 'The mailbox has inferiors.'
    await expect(mail.deleteFolder(account, 'INBOX/Newsletters')).rejects.toThrow('me@northwind.test’s server won’t delete INBOX/Newsletters: it holds folders the server doesn’t show.')
  })

  it('shows them all while Graph refuses, and asks again only later', async () => {
    refuse = true
    const account = outlookAccount()
    expect(await mail.folders(account)).toHaveLength(OUTLOOK.length)
    const times = asked.mock.calls.length
    await mail.folders(account)
    expect(asked.mock.calls.length).toBe(times)
  })

  it('asks Graph again for a folder it hasn’t seen, as one just made', async () => {
    const account = outlookAccount()
    await mail.folders(account)
    await mail.folders(account)
    const times = asked.mock.calls.length
    host.addFolder({ path: 'Projects' })
    graphFolders['me/mailFolders'].push({ id: 'p', displayName: 'Projects' })
    expect((await mail.folders(account)).map((f) => f.path)).toContain('Projects')
    expect(asked.mock.calls.length).toBeGreaterThan(times)
  })
})

describe('Exchange’s own folders', () => {
  const folder = (name, parent = null, role = null) => ({ path: parent ? `${parent}/${name}` : name, name, role, parent })

  it('are marked by Graph’s names for them, in a German mailbox as in an English one', () => {
    const shown = mail.exchangeOwn([
      folder('INBOX', null, 'inbox'),
      folder('Gesendete Elemente', null, 'sent'),
      folder('Gelöschte Elemente', null, 'trash'),
      folder('Archiv'),
      folder('Unterhaltungsverlauf'),
      folder('Synchronisierungsprobleme'),
      folder('Konflikte', 'Synchronisierungsprobleme'),
      folder('Konflikte'),
      folder('Kalender', 'Projekte'),
    ])
    expect(shown.map((f) => [f.name, f.builtIn, f.role])).toEqual([
      ['INBOX', undefined, 'inbox'],
      ['Gesendete Elemente', 'sentitems', 'sent'],
      ['Gelöschte Elemente', 'deleteditems', 'trash'],
      ['Archiv', 'archive', 'archive'],
      ['Unterhaltungsverlauf', 'conversationhistory', 'history'],
      ['Synchronisierungsprobleme', 'syncissues', null],
      ['Konflikte', 'conflicts', null],
      // The user's own, which only share a name.
      ['Konflikte', undefined, null],
      ['Kalender', undefined, null],
    ])
  })

  it('are named so where the server greets as Exchange, and left as they are on other servers', async () => {
    const folders = [{ path: 'INBOX', specialUse: '\\Inbox' }, { path: 'Gesendete Elemente', specialUse: '\\Sent' }, { path: 'Unterhaltungsverlauf' }, { path: 'Archiv' }]
    host = new FakeHost('imap.example.com', { folders, greeting: 'The Microsoft Exchange IMAP4 service is ready. [TQBOADIAUABSADAA]' })
    expect((await mail.folders(imapAccount())).map((f) => [f.path, f.builtIn, f.role])).toEqual([
      ['INBOX', undefined, 'inbox'],
      ['Gesendete Elemente', 'sentitems', 'sent'],
      ['Unterhaltungsverlauf', 'conversationhistory', 'history'],
      ['Archiv', 'archive', 'archive'],
    ])
    host = new FakeHost('imap.example.com', { folders, greeting: 'Dovecot ready.' })
    expect((await mail.folders(imapAccount())).map((f) => [f.path, f.builtIn, f.role])).toEqual([
      ['INBOX', undefined, 'inbox'],
      ['Gesendete Elemente', undefined, 'sent'],
      ['Unterhaltungsverlauf', undefined, null],
      ['Archiv', undefined, null],
    ])
  })

  it('is a Microsoft account’s mailbox whatever its server says', () => {
    expect(mail.isExchange({ kind: 'microsoft' }, { greeting: '' })).toBe(true)
    expect(mail.isExchange({ kind: 'password' }, { greeting: 'The Microsoft Exchange IMAP4 service is ready.' })).toBe(true)
    expect(mail.isExchange({ kind: 'password' }, { greeting: 'Dovecot ready.' })).toBe(false)
  })
})

describe('folders of the user’s own', () => {
  const paths = async (account) => (await mail.folders(account)).map((f) => f.path).filter((p) => !['INBOX', 'Sent', 'Drafts', 'Archive', 'Junk', 'Trash'].includes(p))

  it('makes one at the top, or in another, with the server’s delimiter', async () => {
    const account = imapAccount()
    expect(await mail.makeFolder(account, '  Clients ')).toBe('Clients')
    expect(await mail.makeFolder(account, 'Acme', 'Clients')).toBe('Clients/Acme')
    expect(await mail.makeFolder(account, 'Receipts', 'INBOX')).toBe('INBOX/Receipts')
    expect(await paths(account)).toEqual(['Clients', 'Clients/Acme', 'INBOX/Receipts'])
    expect((await mail.folders(account)).find((f) => f.path === 'Clients/Acme')).toMatchObject({ name: 'Acme', parent: 'Clients', role: null })
  })

  it('refuses a name that is empty, has the delimiter in it or is taken, and a folder in Sent', async () => {
    const account = imapAccount()
    await mail.makeFolder(account, 'Clients')
    await expect(mail.makeFolder(account, ' ')).rejects.toThrow('A folder needs a name.')
    await expect(mail.makeFolder(account, 'a/b')).rejects.toThrow('A folder’s name can’t have “/” in it.')
    await expect(mail.makeFolder(account, 'clients')).rejects.toThrow('There is a folder “clients” already.')
    await expect(mail.makeFolder(account, 'Old', 'Sent')).rejects.toThrow('Folders can’t go in Sent.')
    await expect(mail.makeFolder(account, 'Old', 'Nowhere')).rejects.toThrow('me@example.com has no folder “Nowhere”.')
  })

  it('refuses on Gmail, before the folder shows, the names Gmail would, and makes a tab a space, as Gmail does', () => {
    const gmail = { id: 'g', kind: 'google', email: 'me@gmail.com' }
    const tree = { list: [{ path: 'Work', name: 'Work', role: null, parent: null }], delimiter: '/' }
    expect(mail.newFolder(gmail, tree, 'Two\twords').path).toBe('Two words')
    expect(() => mail.newFolder(gmail, tree, 'Two  words')).toThrow('Gmail takes no two spaces in a row in a label’s name.')
    expect(() => mail.renamedFolder(gmail, tree, 'Work', { name: 'Job  2' })).toThrow('no two spaces')
    expect(mail.newFolder(gmail, tree, 'x'.repeat(225)).path).toHaveLength(225)
    expect(() => mail.newFolder(gmail, tree, 'x'.repeat(226))).toThrow('Gmail takes labels of up to 225 characters.')
    // Nested, the label is its whole path.
    expect(() => mail.newFolder(gmail, tree, 'x'.repeat(221), 'Work')).toThrow('up to 225 characters')
    // Other hosts take what Gmail would not.
    expect(mail.newFolder(imapAccount(), tree, 'Two  words').path).toBe('Two  words')
  })

  it('renames one with the folders in it, and the copy’s messages follow', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    host.addFolder({ path: 'Clients/Acme' })
    host.add('Clients/Acme', { subject: 'Quote' })
    expect(await mail.renameFolder(account, 'Clients', { name: 'Customers' })).toEqual({
      path: 'Customers',
      moved: [
        { from: 'Clients', to: 'Customers' },
        { from: 'Clients/Acme', to: 'Customers/Acme' },
      ],
    })
    expect(await paths(account)).toEqual(['Customers', 'Customers/Acme'])
    expect(host.messages('Customers/Acme')).toHaveLength(1)
  })

  it('moves one into another, or to the top, keeping its name unless given one', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    host.addFolder({ path: 'Acme' })
    expect((await mail.renameFolder(account, 'Acme', { parent: 'Clients' })).path).toBe('Clients/Acme')
    expect((await mail.renameFolder(account, 'Clients/Acme', { parent: null, name: 'Acme Inc' })).path).toBe('Acme Inc')
    expect(await paths(account)).toEqual(['Clients', 'Acme Inc'])
  })

  it('refuses to rename the folders mail goes to by itself, or to put a folder inside itself', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    host.addFolder({ path: 'Clients/Acme' })
    host.addFolder({ path: 'Snoozed' })
    await expect(mail.renameFolder(account, 'Sent', { name: 'Outbox' })).rejects.toThrow('Sent is one of the folders mail goes to by itself')
    await expect(mail.renameFolder(account, 'INBOX', { name: 'In' })).rejects.toThrow('is one of the folders mail goes to by itself')
    await expect(mail.renameFolder(account, 'Snoozed', { name: 'Later' })).rejects.toThrow('Snoozed is one of the folders')
    await expect(mail.renameFolder(account, 'Clients', { parent: 'Clients/Acme' })).rejects.toThrow('A folder can’t go inside itself.')
    expect(host.called('mailboxRename')).toHaveLength(0)
  })

  it('counts what deleting a folder takes, and deletes it with those in it, the deepest first', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    host.addFolder({ path: 'Clients/Acme' })
    host.addFolder({ path: 'Clientele' })
    host.add('Clients', [{ subject: 'One' }, { subject: 'Two' }])
    host.add('Clients/Acme', { subject: 'Three' })
    expect(await mail.folderSize(account, 'Clients')).toEqual({ folders: 2, messages: 3 })
    expect(await mail.deleteFolder(account, 'Clients')).toEqual(['Clients/Acme', 'Clients'])
    expect(await paths(account)).toEqual(['Clientele'])
    await expect(mail.deleteFolder(account, 'Trash')).rejects.toThrow('Trash is one of the folders')
  })

  it('renames and deletes Gmail labels, nested ones too', async () => {
    const account = gmailAccount()
    gmail.addFolder({ path: 'Work' })
    gmail.addFolder({ path: 'Work/Projects' })
    expect((await mail.renameFolder(account, 'Work', { name: 'Job' })).path).toBe('Job')
    expect(gmail.mailboxes.has('Job/Projects')).toBe(true)
    await expect(mail.renameFolder(account, '[Gmail]/All Mail', { name: 'Everything' })).rejects.toThrow('is one of the folders')
    await expect(mail.makeFolder(account, 'Receipts', 'INBOX')).rejects.toThrow('Folders can’t go in the inbox here.')
    expect(await mail.deleteFolder(account, 'Job')).toEqual(['Job/Projects', 'Job'])
  })
})

describe('emptyFolder', () => {
  it('deletes everything in the folder for good and says how much', async () => {
    host.add('Trash', [{}, {}])
    host.add('INBOX', [{}])
    expect(await mail.emptyFolder(imapAccount(), 'Trash')).toBe(2)
    expect(host.messages('Trash')).toHaveLength(0)
    expect(host.messages('INBOX')).toHaveLength(1)
  })

  it('says when the host refuses', async () => {
    host.refuseExpunge = true
    host.add('Trash', [{}])
    await expect(mail.emptyFolder(imapAccount(), 'Trash')).rejects.toThrow('The server would not delete the messages.')
  })
})
