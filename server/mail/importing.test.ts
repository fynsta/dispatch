import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import { Folders } from '../api/mail.ts'
import * as folders from './folders.ts'
import * as imap from './imap.ts'
import { importInto } from './importing.ts'

vi.mock('./folders.ts', { spy: true })
vi.mock('./imap.ts', { spy: true })

const account = { id: 'a', email: 'mila@example.org' }
const message = { raw: Buffer.from('Subject: Hi\r\n\r\nHi'), messageId: null, seen: false, flagged: false }

async function* messages(n: number) {
  for (let i = 0; i < n; i++) yield message
}

function lostAfter(appended: number) {
  const client = {
    usable: true,
    mailbox: { exists: 0 },
    list: async () => [{ path: 'INBOX', delimiter: '/', flags: new Set() }],
    mailboxOpen: async () => {},
    mailboxClose: async () => {},
    append: async () => {
      if (appended-- > 0) return { uid: 1 }
      client.usable = false
      throw new Error('Connection closed')
    },
  }
  return client
}

describe('importInto', () => {
  let client
  beforeEach(() => {
    standIn(folders, { knownFolders: async () => new Folders([{ path: 'INBOX', name: 'INBOX', role: 'inbox' }]) })
    standIn(imap, { withConnection: async (_account, work) => work(client) })
  })

  it('counts one message imported before the connection was lost as one', async () => {
    client = lostAfter(1)
    await expect(importInto(account, 'INBOX', messages(2))).rejects.toThrow('1 message was imported before mila@example.org could no longer be reached.')
  })
})
