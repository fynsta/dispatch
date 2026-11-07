// What is done offline against Dovecot: kept in the copy while a proxy in front of the server refuses connections, and
// done on the server once the proxy lets them through again.
import { mkdtempSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { saveAccount } from '../accounts/accounts.ts'
import { setSecret } from '../secrets.ts'
import { IMAP, PASSWORD, raw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import * as cache from './cache.ts'
import * as outbox from './outbox.ts'
import * as reach from '../net/reach.ts'
import * as sync from './sync.ts'
import * as cachePages from './cachePages.ts'
import * as connections from './connections.ts'
import * as mailFolders from './folders.ts'

let account
let own
let client
let proxy

/** Passes connections on to Dovecot until `cut`, which drops those open and refuses new ones until `mend`. */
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
/** A new connection of the test's own: Dovecot closes one whose open folder another deleted. */
const fresh = async () => {
  client.close()
  client = await seeder(own)
}
/** What a folder has on the server, as the test's own connection finds it. */
const onServer = async (folder) => {
  const lock = await client.getMailboxLock(folder)
  try {
    // Until NOOP, the connection has not heard of what Dispatch's moved away.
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
  // Dispatch reaches the server through the proxy; the test's own connection goes straight to it.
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
  it('keeps what is done offline in the copy, and does it on the server once it answers', async () => {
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

    // A sync while offline changes nothing, and the server has not been told.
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
    // The stand-in in the copy has the UID the server gave it, so a sync finds nothing to change.
    expect(cachePages.page(account.id, 'Archive', 0, 50).map((m) => m.uid)).toEqual([archived.uid])
    expect(await sync.soon(account, 'INBOX')).toBe(0)
    expect(await sync.soon(account, 'Archive')).toBe(0)
    expect(outbox.list()).toEqual({ offline: [], waiting: [] })
  })

  it('reads a message from the copy while offline, with its HTML', async () => {
    const invoice = inbox().find((m) => m.subject === 'Invoice')
    const newsletter = inbox().find((m) => m.subject === 'Newsletter')
    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    const { sourceOf } = await import('./sources.ts')
    // Recent mail is kept as it came, so it opens in full.
    expect(await sourceOf(account.id).message('INBOX', invoice.uid, { peek: true })).toMatchObject({ subject: 'Invoice', html: null })
    const read = await sourceOf(account.id).message('INBOX', newsletter.uid, { peek: true })
    expect(read).toMatchObject({ subject: 'Newsletter' })
    expect(read.offline).toBeUndefined()
    expect(read.html).toContain('<h1>October news</h1>')
    proxy.mend()
    await connections.reconnect(account)
    expect(reach.isDown(account.id)).toBe(false)
  })

  it('makes, renames and deletes folders offline, and on the server once it answers, with mail moved into them', async () => {
    const folders = async () => (await client.list()).map((f) => f.path).filter((p) => p.startsWith('Clients') || p.startsWith('Customers'))
    const invoice = inbox().find((m) => m.subject === 'Invoice')
    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    const made = await outbox.makeFolder(account, 'Clients')
    const inside = await outbox.makeFolder(account, 'Acme', made)
    await outbox.move(account, 'INBOX', [{ uid: invoice.uid, messageId: invoice.messageId }], { path: inside })
    const renamed = await outbox.renameFolder(account, made, { name: 'Customers' })
    const acme = renamed.moved.find((m) => m.from === inside).to
    expect((await mailFolders.folders(account)).map((f) => f.path)).toEqual(expect.arrayContaining([renamed.path, acme]))
    expect(cachePages.page(account.id, acme, 0, 50).map((m) => m.subject)).toEqual(['Invoice'])
    expect(await folders()).toEqual([])
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Make the folder “Clients”', 'Make the folder “Acme”', 'Move “Invoice” to Acme', 'Rename “Clients” to “Customers”'])

    proxy.mend()
    await expect(outbox.flush(account.id)).resolves.toBe(4)
    expect((await folders()).toSorted()).toEqual([renamed.path, acme].toSorted())
    expect((await onServer(acme)).map((m) => m.subject)).toEqual(['Invoice'])
    // The copy is as the server has it, under the new paths, once the moved message has its UID there.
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

  it('refuses a flag waiting for a folder that was made anew on the server since, rather than flag another message', async () => {
    await fresh()
    await client.mailboxCreate('Batch')
    await client.append('Batch', raw({ to: account.email, subject: 'First of the batch' }), [])
    await sync.soon(account, 'Batch')
    const [first] = cachePages.page(account.id, 'Batch', 0, 50)
    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    await outbox.flag(account, 'Batch', [first.uid], '\\Flagged', true)
    // Meanwhile the folder goes and comes back elsewhere, its first message under the same UID.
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

  it('refuses a move into a folder whose renaming the server refused, rather than into another of that name', async () => {
    const newsletter = inbox().find((m) => m.subject === 'Newsletter')
    await fresh()
    await client.mailboxCreate('Old')
    await mailFolders.folders(account)
    proxy.cut()
    await expect(connections.reconnect(account)).rejects.toThrow()
    await outbox.renameFolder(account, 'Old', { name: 'Taken' })
    await outbox.move(account, 'INBOX', [{ uid: newsletter.uid, messageId: newsletter.messageId }], { path: 'Taken' })
    // Made elsewhere meanwhile, so the rename is refused.
    await client.mailboxCreate('Taken')
    proxy.mend()
    await expect(outbox.flush(account.id)).resolves.toBe(0)
    expect(await onServer('Taken')).toEqual([])
    expect((await onServer('INBOX')).map((m) => m.subject)).toContain('Newsletter')
    expect(outbox.list().waiting).toEqual([])
    await client.mailboxDelete('Old')
    await client.mailboxDelete('Taken')
  })
})
