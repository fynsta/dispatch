import { mkdtempSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { saveAccount } from '../accounts/accounts.ts'
import { setSecret } from '../secrets.ts'
import { IMAP, PASSWORD, raw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import * as cache from './cache.ts'
import * as changes from './changes.ts'
import * as outbox from './outbox.ts'
import * as reach from '../net/reach.ts'
import * as sync from './sync.ts'
import * as cachePages from './cachePages.ts'
import * as connections from './connections.ts'
import * as mailFolders from './folders.ts'
import * as moving from './moving.ts'
import * as schedule from './schedule.ts'

let account
let own
let client
let proxy

function startProxy() {
  const sockets = new Set()
  let open = true
  const server = createServer((socket) => {
    if (!open) return socket.destroy()
    const upstream = connect(IMAP.port, IMAP.host)
    for (const s of [socket, upstream]) (sockets.add(s), s.on('error', () => {}), s.on('close', () => sockets.delete(s)))
    socket.pipe(upstream).pipe(socket)
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: server.address().port,
        cut: () => ((open = false), sockets.forEach((s) => s.destroy())),
        mend: () => (open = true),
        close: () => new Promise((done) => (sockets.forEach((s) => s.destroy()), server.close(done))),
      }),
    ),
  )
}

const inbox = () => cachePages.page(account.id, 'INBOX', 0, 50)
const fresh = async () => {
  client.close()
  client = await seeder(own)
}
const onServer = async (folder) => {
  const lock = await client.getMailboxLock(folder)
  try {
    await client.noop()
    if (!client.mailbox.exists) return []
    return (await client.fetchAll('1:*', { envelope: true, flags: true, uid: true })).map((m) => ({ uid: m.uid, subject: m.envelope.subject, starred: m.flags.has('\\Flagged') }))
  } finally {
    lock.release()
  }
}

beforeAll(async () => {
  await serversReady()
  proxy = await startProxy()
  own = testAccount()
  account = saveAccount({ ...own, imap: { host: '127.0.0.1', port: proxy.port } })
  setSecret(account.id, PASSWORD)
  client = await seeder(own)
  await client.append('INBOX', raw({ to: account.email, subject: 'Lunch on Friday' }), [])
  await client.append('INBOX', raw({ to: account.email, subject: 'Invoice' }), [])
  await client.append('INBOX', raw({ to: account.email, subject: 'Newsletter', contentType: 'text/html; charset=utf-8', body: '<h1>October news</h1>' }), ['\\Seen'])
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-outbox-servers-')))
  sync.start(() => {})
  outbox.start(() => {})
  await sync.soon(account, 'INBOX')
})

afterAll(async () => {
  await sync.stopAll()
  await connections.forget(account.id)
  if (client.usable) await client.logout()
  await proxy.close()
  cache.close()
})

describe('the outbox against Dovecot', () => {
  it('does offline work in the copy and on the server once it answers', async () => {
    const lunch = inbox().find((m) => m.subject === 'Lunch on Friday')
    const invoice = inbox().find((m) => m.subject === 'Invoice')
    await mailFolders.folderFor(account, 'archive')

    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    const undo = await outbox.move(account, 'INBOX', [{ uid: lunch.uid, messageId: lunch.messageId }], { role: 'archive' })
    await outbox.flag(account, 'INBOX', [invoice.uid], '\\Flagged', true)
    expect(reach.isDown(account.id)).toBe(true)
    expect(undo.queued).toEqual(expect.any(String))
    expect(inbox().map((m) => [m.subject, m.starred])).toEqual([['Newsletter', false], ['Invoice', true]])
    expect(cachePages.page(account.id, 'Archive', 0, 50).map((m) => m.subject)).toEqual(['Lunch on Friday'])
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Archive “Lunch on Friday”', 'Star “Invoice”'])

    await sync.soon(account, 'INBOX')
    expect(inbox().map((m) => m.subject)).toEqual(['Newsletter', 'Invoice'])
    expect((await onServer('INBOX')).slice(0, 2)).toEqual([
      { uid: lunch.uid, subject: 'Lunch on Friday', starred: false },
      { uid: invoice.uid, subject: 'Invoice', starred: false },
    ])

    proxy.mend()
    await expect(outbox.flush(account.id)).resolves.toBe(2)
    expect(reach.isDown(account.id)).toBe(false)
    expect((await onServer('INBOX')).slice(0, 1)).toEqual([{ uid: invoice.uid, subject: 'Invoice', starred: true }])
    const [archived] = await onServer('Archive')
    expect(archived).toMatchObject({ subject: 'Lunch on Friday' })
    expect(cachePages.page(account.id, 'Archive', 0, 50).map((m) => m.uid)).toEqual([archived.uid])
    expect(await sync.soon(account, 'INBOX')).toBe(0)
    expect(await sync.soon(account, 'Archive')).toBe(0)
    expect(outbox.list()).toEqual({ offline: [], cutOff: false, waiting: [] })
  })

  it('reads a message from the copy while offline, with its HTML', async () => {
    const invoice = inbox().find((m) => m.subject === 'Invoice')
    const newsletter = inbox().find((m) => m.subject === 'Newsletter')
    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    const { sourceOf } = await import('./sources.ts')
    expect(await sourceOf(account.id).message('INBOX', invoice.uid)).toMatchObject({ subject: 'Invoice', html: null })
    const read = await sourceOf(account.id).message('INBOX', newsletter.uid)
    expect(read).toMatchObject({ subject: 'Newsletter' })
    expect(read.offline).toBeUndefined()
    expect(read.html).toContain('<h1>October news</h1>')
    proxy.mend()
    await connections.reconnect(account)
    expect(reach.isDown(account.id)).toBe(false)
  })

  it('makes, renames and deletes folders offline, and on the server once it answers', async () => {
    const folders = async () => (await client.list()).map((f) => f.path).filter((p) => p.startsWith('Clients') || p.startsWith('Customers'))
    const invoice = inbox().find((m) => m.subject === 'Invoice')
    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    const made = await outbox.makeFolder(account, 'Clients')
    const inside = await outbox.makeFolder(account, 'Acme', made)
    await outbox.move(account, 'INBOX', [{ uid: invoice.uid, messageId: invoice.messageId }], { path: inside })
    const renamed = await outbox.renameFolder(account, made, { name: 'Customers' })
    const acme = renamed.moved.find((m) => m.from === inside).to
    expect((await mailFolders.listFolders(account)).map((f) => f.path)).toEqual(expect.arrayContaining([renamed.path, acme]))
    expect(cachePages.page(account.id, acme, 0, 50).map((m) => m.subject)).toEqual(['Invoice'])
    expect(await folders()).toEqual([])
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Make the folder “Clients”', 'Make the folder “Acme”', 'Move “Invoice” to Acme', 'Rename “Clients” to “Customers”'])

    proxy.mend()
    await expect(outbox.flush(account.id)).resolves.toBe(4)
    expect((await folders()).toSorted()).toEqual([renamed.path, acme].toSorted())
    expect((await onServer(acme)).map((m) => m.subject)).toEqual(['Invoice'])
    await sync.soon(account, acme)
    expect(cachePages.page(account.id, acme, 0, 50).map((m) => [m.uid > 0, m.subject])).toEqual([[true, 'Invoice']])

    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    expect(await outbox.deleteFolder(account, renamed.path)).toEqual([acme, renamed.path])
    expect(cachePages.page(account.id, acme, 0, 50)).toEqual([])
    proxy.mend()
    await outbox.flush(account.id)
    expect(await folders()).toEqual([])
  })

  it('refuses a flag for a folder made anew on the server, not flag another message', async () => {
    await fresh()
    await client.mailboxCreate('Batch')
    await client.append('Batch', raw({ to: account.email, subject: 'First of the batch' }), [])
    await sync.soon(account, 'Batch')
    const [first] = cachePages.page(account.id, 'Batch', 0, 50)
    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    await outbox.flag(account, 'Batch', [first.uid], '\\Flagged', true)
    await client.mailboxDelete('Batch')
    await client.mailboxCreate('Batch')
    await client.append('Batch', raw({ to: account.email, subject: 'Someone else' }), [])
    expect((await onServer('Batch')).map((m) => m.uid)).toEqual([first.uid])
    proxy.mend()
    await expect(outbox.flush(account.id)).resolves.toBe(0)
    expect(await onServer('Batch')).toEqual([{ uid: first.uid, subject: 'Someone else', starred: false }])
    expect(outbox.list().waiting).toEqual([])
    await client.mailboxOpen('INBOX')
    await client.mailboxDelete('Batch')
  })

  it('refuses a move into a folder whose renaming the server refused, not into another of that name', async () => {
    const newsletter = inbox().find((m) => m.subject === 'Newsletter')
    await fresh()
    await client.mailboxCreate('Old')
    await mailFolders.listFolders(account)
    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    await outbox.renameFolder(account, 'Old', { name: 'Taken' })
    await outbox.move(account, 'INBOX', [{ uid: newsletter.uid, messageId: newsletter.messageId }], { path: 'Taken' })
    await client.mailboxCreate('Taken')
    proxy.mend()
    await expect(outbox.flush(account.id)).resolves.toBe(0)
    expect(await onServer('Taken')).toEqual([])
    expect((await onServer('INBOX')).map((m) => m.subject)).toContain('Newsletter')
    expect(outbox.list().waiting).toEqual([])
    await client.mailboxDelete('Old')
    await client.mailboxDelete('Taken')
  })

  it('moves mail that arrived since its connection last looked', async () => {
    await fresh()
    const arrives = async (subject) => {
      await client.append('INBOX', raw({ to: account.email, subject }), [])
      return vi.waitFor(async () => {
        await sync.soon(account, 'INBOX')
        return inbox().find((m) => m.subject === subject) ?? Promise.reject(new Error('Not synced yet'))
      }, 10_000)
    }
    await changes.setFlag(account, 'INBOX', [(await arrives('Already there')).uid], '\\Seen', true)
    const arrived = await arrives('Just in')
    await outbox.move(account, 'INBOX', [{ uid: arrived.uid, messageId: arrived.messageId }], { role: 'archive' })
    await outbox.flush(account.id)
    expect((await onServer('INBOX')).map((m) => m.subject)).not.toContain('Just in')
    expect((await onServer('Archive')).map((m) => m.subject)).toContain('Just in')
  })

  it('moves mail to another account and back', async () => {
    const other = saveAccount(testAccount())
    setSecret(other.id, PASSWORD)
    const theirs = await seeder(other)
    const allDone = () => vi.waitFor(() => expect(outbox.list().waiting).toEqual([]), 20_000)
    const subjectsAt = async (server, folder) => {
      const lock = await server.getMailboxLock(folder)
      try {
        await server.noop()
        return server.mailbox.exists ? (await server.fetchAll('1:*', { envelope: true, flags: true })).map((m) => [m.envelope.subject, m.flags.has('\\Seen'), m.flags.has('\\Flagged')]) : []
      } finally {
        lock.release()
      }
    }
    await client.append('INBOX', raw({ to: account.email, subject: 'Lease' }), ['\\Seen', '\\Flagged'])
    await sync.soon(account, 'INBOX')
    await sync.soon(other, 'INBOX')
    const lease = inbox().find((m) => m.subject === 'Lease')
    const undo = await moving.moveMail([{ accountId: account.id, folder: 'INBOX', uid: lease.uid, messageId: lease.messageId }], { accountId: other.id, path: 'INBOX' })
    await allDone()
    expect(await subjectsAt(theirs, 'INBOX')).toEqual([['Lease', true, true]])
    expect((await subjectsAt(client, 'INBOX')).map(([subject]) => subject)).not.toContain('Lease')
    expect((await subjectsAt(client, 'Trash')).map(([subject]) => subject)).toContain('Lease')
    expect(cachePages.page(other.id, 'INBOX', 0, 50).map((m) => m.subject)).toEqual(['Lease'])
    expect(await sync.soon(other, 'INBOX')).toBe(0)

    await schedule.undoMoves(undo)
    await allDone()
    expect((await subjectsAt(client, 'INBOX')).map(([subject]) => subject)).toContain('Lease')
    expect(await subjectsAt(theirs, 'INBOX')).toEqual([])
    expect((await subjectsAt(theirs, 'Trash')).map(([subject]) => subject)).toEqual(['Lease'])
    await connections.forget(other.id)
    await theirs.logout()
  })
})
