import { once } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as oauth from '../accounts/oauth.ts'
import { setSecret } from '../secrets.ts'
import { refusedForNow } from '../net/reach.ts'
import * as cache from './cache.ts'
import * as changes from './changes.ts'
import { keepFolders } from './folders.ts'
import { disconnect } from './imap.ts'

vi.mock('../accounts/oauth.ts', { spy: true })

let account
let server
let refused
let permanent
let extensions
let asked

const UNTAGGED = {
  SELECT: () => ['FLAGS (\\Seen \\Flagged \\Deleted)', `OK [PERMANENTFLAGS (${permanent})] Kept`, '5 EXISTS', 'OK [UIDVALIDITY 1] Valid', 'OK [UIDNEXT 6] Next'],
  SEARCH: () => ['SEARCH 1 2'],
  LIST: () => ['LIST () "/" INBOX'],
}

function answer(socket, line) {
  const [tag, first, second] = line.split(' ')
  const command = first === 'UID' ? second : first
  asked.push(line.slice(tag.length + 1))
  if (refused[command]) return socket.write(`${tag} NO ${refused[command]}\r\n`)
  const untagged = (UNTAGGED[command]?.() ?? []).map((text) => `* ${text}\r\n`).join('')
  socket.write(`${untagged}${tag} OK Done\r\n`)
}

beforeEach(async () => {
  resetData()
  refused = {}
  permanent = '\\Seen \\Flagged \\Deleted'
  extensions = 'MOVE X-GM-EXT-1 SASL-IR AUTH=XOAUTH2'
  asked = []
  server = createServer((socket) => {
    socket.on('error', () => {})
    socket.write(`* OK [CAPABILITY IMAP4rev1 UIDPLUS ${extensions}] Ready\r\n`)
    let rest = ''
    socket.on('data', (data) => {
      const lines = (rest + data).split('\r\n')
      rest = lines.pop()
      for (const line of lines) answer(socket, line)
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-changes-')))
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: { host: '127.0.0.1', port: server.address().port }, smtp: { host: '127.0.0.1', port: 1 } })
  setSecret(account.id, 'secret')
})

afterEach(async () => {
  await disconnect(account.id)
  server.close()
  cache.close()
})

const commands = (name) => asked.filter((line) => line.includes(name))
const errorOf = (promise) => promise.then(() => null, (error) => error)

describe('a flag', () => {
  it('fails when the server refuses it', async () => {
    refused.STORE = '[NOPERM] No right to set flags'
    const error = await errorOf(changes.setFlag(account, 'INBOX', [1, 2], '\\Seen', true))
    expect(error?.message).toBe('The server refused to change the messages.')
    expect(refusedForNow(error)).toBe(false)
    expect(commands('STORE')).toHaveLength(1)
  })

  it('may be tried again when the server is busy', async () => {
    refused.STORE = '[INUSE] Mailbox is busy'
    expect(refusedForNow(await errorOf(changes.setFlag(account, 'INBOX', [1], '\\Seen', true)))).toBe(true)
  })

  it('fails in a folder that keeps no flags', async () => {
    permanent = ''
    expect((await errorOf(changes.setFlag(account, 'INBOX', [1], '\\Seen', true)))?.message).toBe('The server refused to change the messages.')
  })

  it('passes over a keyword the folder does not accept', async () => {
    await changes.setFlag(account, 'INBOX', [1], '$Forwarded', true)
    expect(commands('STORE')).toEqual([])
  })
})

describe('a move', () => {
  it('may be tried again when the server is busy', async () => {
    refused.MOVE = '[INUSE] Mailbox is busy'
    const error = await errorOf(changes.move(account, 'INBOX', [{ uid: 1 }], { path: 'Projects' }))
    expect(error?.message).toBe('The server refused to move the messages.')
    expect(refusedForNow(error)).toBe(true)
  })

  it('is not tried again once it has copied without MOVE', async () => {
    extensions = ''
    refused.EXPUNGE = '[INUSE] Mailbox is busy'
    const error = await errorOf(changes.move(account, 'INBOX', [{ uid: 1 }], { path: 'Projects' }))
    expect(commands('COPY')).toHaveLength(1)
    expect(error?.message).toBe('The server refused to delete the messages.')
    expect(refusedForNow(error)).toBe(false)
  })

  it('back is not taken for done when the server refuses the search', async () => {
    refused.SEARCH = '[INUSE] Mailbox is busy'
    const error = await errorOf(changes.restore(account, { from: 'Projects', to: 'INBOX', messages: [{ was: 1, uid: null, messageId: '<1@example.com>' }] }))
    expect(refusedForNow(error)).toBe(true)
  })
})

describe('a label', () => {
  let gmail
  beforeEach(() => {
    standIn(oauth, { accessToken: async () => 'token' })
    gmail = { ...account, kind: 'google' }
    keepFolders(gmail, [{ path: 'All Mail', name: 'All Mail', role: 'all', parent: null }])
  })

  it.each(['SEARCH', 'STORE'])('fails when the server refuses its %s', async (command) => {
    refused[command] = '[INUSE] Mailbox is busy'
    const error = await errorOf(changes.label(gmail, [{ threadId: '7', ids: [] }], { add: ['Travel'] }))
    expect(refusedForNow(error)).toBe(true)
  })
})

describe('deleting for good', () => {
  it('names only the messages asked for', async () => {
    await changes.deleteForGood(account, 'Trash', [2, 3])
    expect(commands('STORE').concat(commands('EXPUNGE'))).toEqual(['UID STORE 2:3 +FLAGS (\\Deleted)', 'UID EXPUNGE 2:3'])
    expect(commands('SEARCH')).toEqual([])
  })
})
