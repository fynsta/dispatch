import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { FakeHost } from '../../test/fake-imap.ts'
import { standInImapFlow } from '../../test/fake-imapflow.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { setSecret } from '../secrets.ts'
import * as cache from './cache.ts'
import * as mailConnections from './connections.ts'
import { moveToNamed } from './moving.ts'
import * as outbox from './outbox.ts'

vi.mock('imapflow', { spy: true })
vi.mock('./outbox.ts', { spy: true })

let host
let account

beforeEach(() => {
  vi.clearAllMocks()
  standInImapFlow()
  resetData()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-moving-')))
  host = new FakeHost('imap.example.com')
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: { host: 'imap.example.com', port: 993 }, smtp: {} })
  setSecret(account.id, 'secret')
})

afterEach(async () => {
  await mailConnections.forget(account.id)
  cache.close()
})

const item = (folder) => ({ accountId: account.id, folder, uid: 1 })

it('makes a missing folder once for mail from several folders', async () => {
  host.add('INBOX', { subject: 'Your receipt' })
  host.add('Sent', { subject: 'Re: Your receipt' })
  await moveToNamed([item('INBOX'), item('Sent')], 'Receipts')
  expect(outbox.makeFolder).toHaveBeenCalledTimes(1)
  await vi.waitFor(() => expect(host.messages('Receipts')).toHaveLength(2))
})

it('takes a role’s name as the folder with that role', async () => {
  host.add('INBOX', { subject: 'Your receipt' })
  await moveToNamed([item('INBOX')], 'trash')
  expect(outbox.makeFolder).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(host.messages('Trash')).toHaveLength(1))
})
