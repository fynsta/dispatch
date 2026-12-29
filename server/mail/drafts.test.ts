import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { FakeHost } from '../../test/fake-imap.ts'
import { standInImapFlow } from '../../test/fake-imapflow.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { setSecret } from '../secrets.ts'
import * as cache from './cache.ts'
import * as connections from './connections.ts'
import { draftAt } from './drafts.ts'
import { compose } from './send.ts'

vi.mock('imapflow', { spy: true })

let host
let account

beforeEach(() => {
  standInImapFlow()
  resetData()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-drafts-')))
  host = new FakeHost('imap.example.com')
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: { host: 'imap.example.com', port: 993 }, smtp: {} })
  setSecret(account.id, 'secret')
})

afterEach(async () => {
  await connections.forget(account.id)
  cache.close()
})

const reopened = (source) => draftAt(account, { folder: 'Drafts', uid: host.add('Drafts', { source }).uid })

describe('a draft reopened from Drafts', () => {
  it('is still a forward', async () => {
    const draft = { to: '', cc: '', bcc: '', subject: 'Fwd: Agenda', text: 'See below', quote: '<p>Agenda</p>', forwarding: '<1@x>', forward: true, attachments: [] }
    expect(await reopened(await compose(account, draft, { forDrafts: true }))).toMatchObject({ forwarding: '<1@x>', forward: true, quote: '<p>Agenda</p>' })
  })

  it('is still a forward of mail without a Message-ID', async () => {
    const draft = { to: '', cc: '', bcc: '', subject: 'Fwd: Agenda', text: 'See below', quote: '<p>Agenda</p>', forward: true, attachments: [] }
    const again = await reopened(await compose(account, draft, { forDrafts: true }))
    expect(again).toMatchObject({ forward: true, quote: '<p>Agenda</p>' })
    expect(again).not.toHaveProperty('forwarding')
  })

  it('knows whom the message it answers was between', async () => {
    const answering = { sender: 'Jörg Müller <joerg@example.com>', people: Array.from({ length: 40 }, (_, i) => `person${i}@example.com`), list: { name: 'Team ☂', addresses: ['team@example.com'] } }
    const raw = await compose(account, { to: '', cc: '', bcc: '', subject: 'Re: Agenda', text: 'Hi', inReplyTo: '<1@x>', answering, attachments: [] }, { forDrafts: true })
    expect(Math.max(...raw.toString().split('\r\n').map((line) => line.length))).toBeLessThan(998)
    expect((await reopened(raw)).answering).toEqual(answering)
  })

  it('opens where what it answers can’t be read', async () => {
    const draft = await reopened('From: me@example.com\r\nSubject: Re: Agenda\r\nX-Dispatch-Answering: e30=\r\n\r\nHi')
    expect(draft).toMatchObject({ subject: 'Re: Agenda', text: 'Hi' })
    expect(draft).not.toHaveProperty('answering')
  })
})
