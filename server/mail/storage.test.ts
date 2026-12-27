import { describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as imap from './imap.ts'
import { storageOf } from './storage.ts'

vi.mock('./imap.ts', { spy: true })

const account = { id: 'a1', email: 'anna@example.com', kind: 'password' } as Parameters<typeof storageOf>[0]
const answering = (quota: unknown) => standIn(imap, { imap: async () => ({ getQuota: async () => quota }) as never })

describe('storageOf', () => {
  it('tells what the server says is used', async () => {
    answering({ path: 'INBOX', storage: { usage: 2048, limit: 10_240 } })
    expect(await storageOf(account)).toEqual({ used: 2048, limit: 10_240 })
  })

  it('is empty where the server tells no limit', async () => {
    answering(false)
    expect(await storageOf(account)).toBeNull()
    answering({ path: 'INBOX', messages: { usage: 3, limit: 100 } })
    expect(await storageOf(account)).toBeNull()
  })
})
