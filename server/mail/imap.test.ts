import * as imapflow from 'imapflow'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as reach from '../net/reach.ts'
import { verify } from './imap.ts'

vi.mock('imapflow', { spy: true })

let reachable
const unlisten = []

beforeEach(() => {
  reachable = false
  standIn(imapflow, {
    ImapFlow: function () {
      return {
        on() {},
        connect: async () => {
          if (!reachable) throw Object.assign(new Error('getaddrinfo ENOTFOUND imap.test.local'), { code: 'ENOTFOUND' })
        },
        logout: async () => {},
      }
    },
  })
})

afterEach(() => {
  unlisten.splice(0).forEach((stop) => stop())
  reach.reset()
})

it('checks a new account without marking any account offline', async () => {
  const changes = []
  unlisten.push(reach.onChange((accountId, up) => changes.push({ accountId, up })))
  const account = { kind: 'password', email: 'nora@test.local', imap: { host: 'imap.test.local', port: 993 } }

  await expect(verify(account, 'pass')).rejects.toThrow('ENOTFOUND')
  reachable = true
  await verify({ ...account, imap: { host: 'localhost', port: 993 } }, 'pass')

  expect(changes).toEqual([])
  expect(reach.downList()).toEqual([])
})
