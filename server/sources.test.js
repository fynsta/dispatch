// Opening a message when the server answers but won't send it, as Gmail hangs up on some ("BYE System Error"): from the
// copy where it has the message's text or HTML, else saying why in words.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../test/electron.js'
import { FakeHost } from '../test/fake-imap.js'
import { saveAccount, setSecret } from './accounts.js'
import * as cache from './cache.js'
import * as mail from './mail.js'
import { sourceOf } from './sources.js'

vi.mock('imapflow', () => import('../test/fake-imap.js'))

let host
let account

beforeEach(() => {
  resetData()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-sources-')))
  host = new FakeHost('imap.example.com')
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: { host: 'imap.example.com', port: 993 }, smtp: {} })
  setSecret(account.id, 'secret')
})

afterEach(async () => {
  await mail.forget(account.id)
  cache.close()
})

const kept = (uid, fields) => cache.put(account.id, 'INBOX', [{ uid, subject: 'Hello', date: new Date().toISOString(), seen: true, from: { address: 'anna@example.com' }, to: [], ...fields }])

describe('a message the server won’t send', () => {
  it('opens from the copy when the copy has its text', async () => {
    host.add('INBOX', { subject: 'Hello', body: 'Hi there', unreadable: 'all' })
    kept(1)
    cache.putBodies(account.id, 'INBOX', new Map([[1, 'Hi there']]))
    expect(await sourceOf(account.id).message('INBOX', 1, { peek: true })).toMatchObject({ subject: 'Hello', text: 'Hi there', offline: true })
  })

  it('opens from the copy when the server refuses to connect, as Gmail does past its limit, and the copy has its HTML', async () => {
    host.add('INBOX', { subject: 'Hello' })
    host.refuseLogin = '[ALERT] Too many simultaneous connections. (Failure)'
    kept(1)
    cache.putHtml(account.id, 'INBOX', new Map([[1, '<p>Hi there</p>']]))
    expect(await sourceOf(account.id).message('INBOX', 1, { peek: true })).toMatchObject({ subject: 'Hello', html: expect.stringContaining('Hi there'), offline: true })
  })

  it('says why in words when the copy has only its headers', async () => {
    host.add('INBOX', { subject: 'Hello' })
    host.refuseLogin = '[ALERT] Too many simultaneous connections. (Failure)'
    kept(1)
    await expect(sourceOf(account.id).message('INBOX', 1, { peek: true })).rejects.toThrow(
      'imap.example.com has too many connections open for me@example.com just now, from Dispatch and the other apps and devices that read it. Try again in a few minutes.',
    )
  })
})
