// What is done offline against Dovecot: kept in the copy while a proxy in front of the server refuses connections, and
// done on the server once the proxy lets them through again.
import { mkdtempSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { saveAccount, setSecret } from './accounts.js'
import { IMAP, PASSWORD, raw, seeder, serversReady, testAccount } from '../test/mail-servers.js'
import * as cache from './cache.js'
import * as mail from './mail.js'
import * as outbox from './outbox.js'
import * as reach from './reach.js'
import * as sync from './sync.js'

let account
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

const inbox = () => cache.page(account.id, 'INBOX', 0, 50)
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
  const own = testAccount()
  // Dispatch reaches the server through the proxy; the test's own connection goes straight to it.
  account = saveAccount({ ...own, imap: { host: '127.0.0.1', port: proxy.port } })
  setSecret(account.id, PASSWORD)
  client = await seeder(own)
  await client.append('INBOX', raw({ to: account.email, subject: 'Lunch on Friday' }), [])
  await client.append('INBOX', raw({ to: account.email, subject: 'Invoice' }), [])
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-outbox-servers-')))
  sync.start(() => {})
  outbox.start(() => {})
  await sync.soon(account, 'INBOX')
})

afterAll(async () => {
  await sync.stopAll()
  await mail.forget(account.id)
  await client.logout()
  await proxy.close()
  cache.close()
})

describe('the outbox against Dovecot', () => {
  it('keeps what is done offline in the copy, and does it on the server once it answers', async () => {
    const lunch = inbox().find((m) => m.subject === 'Lunch on Friday')
    const invoice = inbox().find((m) => m.subject === 'Invoice')
    await mail.folderFor(account, 'archive')

    proxy.cut()
    const undo = await outbox.move(account, 'INBOX', [{ uid: lunch.uid, messageId: lunch.messageId }], { role: 'archive' })
    await outbox.flag(account, 'INBOX', [invoice.uid], '\\Flagged', true)
    expect(reach.isDown(account.id)).toBe(true)
    expect(undo.queued).toEqual(expect.any(String))
    expect(inbox().map((m) => [m.subject, m.starred])).toEqual([['Invoice', true]])
    expect(cache.page(account.id, 'Archive', 0, 50).map((m) => m.subject)).toEqual(['Lunch on Friday'])
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Archive “Lunch on Friday”', 'Star “Invoice”'])

    // A sync while offline changes nothing, and the server has not been told.
    await sync.soon(account, 'INBOX')
    expect(inbox().map((m) => m.subject)).toEqual(['Invoice'])
    expect(await onServer('INBOX')).toEqual([
      { uid: lunch.uid, subject: 'Lunch on Friday', starred: false },
      { uid: invoice.uid, subject: 'Invoice', starred: false },
    ])

    proxy.mend()
    await expect(outbox.flush(account.id)).resolves.toBe(2)
    expect(reach.isDown(account.id)).toBe(false)
    expect(await onServer('INBOX')).toEqual([{ uid: invoice.uid, subject: 'Invoice', starred: true }])
    const [archived] = await onServer('Archive')
    expect(archived).toMatchObject({ subject: 'Lunch on Friday' })
    // The stand-in in the copy has the UID the server gave it, so a sync finds nothing to change.
    expect(cache.page(account.id, 'Archive', 0, 50).map((m) => m.uid)).toEqual([archived.uid])
    expect(await sync.soon(account, 'INBOX')).toBe(0)
    expect(await sync.soon(account, 'Archive')).toBe(0)
    expect(outbox.list()).toEqual({ offline: [], waiting: [] })
  })

  it('reads a message from the copy while offline', async () => {
    const [invoice] = inbox()
    proxy.cut()
    await expect(mail.reconnect(account)).rejects.toThrow()
    const { sourceOf } = await import('./sources.js')
    const message = await sourceOf(account.id).message('INBOX', invoice.uid, { peek: true })
    expect(message).toMatchObject({ subject: 'Invoice', html: null, offline: true })
    proxy.mend()
    await mail.reconnect(account)
    expect(reach.isDown(account.id)).toBe(false)
  })
})
