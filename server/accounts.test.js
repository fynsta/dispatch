import { statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dataFile, resetData, userData } from '../test/electron.js'
import * as accounts from './accounts.js'

const account = (fields = {}) => ({
  kind: 'password',
  name: 'Me',
  email: 'me@example.com',
  username: 'me@example.com',
  imap: { host: 'imap.example.com', port: 993 },
  smtp: { host: 'smtp.example.com', port: 465 },
  ...fields,
})

afterEach(() => {
  resetData()
  vi.useRealTimers()
})

describe('accounts', () => {
  it('starts with none', () => {
    expect(accounts.listAccounts()).toEqual([])
  })

  it('saves an account with a new ID and finds it by that ID', () => {
    const saved = accounts.saveAccount(account())
    expect(saved.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(accounts.listAccounts()).toEqual([saved])
    expect(accounts.getAccount(saved.id)).toEqual(saved)
  })

  it('replaces the account with the same address, keeping its ID', () => {
    const first = accounts.saveAccount(account())
    const second = accounts.saveAccount(account({ name: 'Renamed' }))
    expect(second.id).toBe(first.id)
    expect(accounts.listAccounts()).toEqual([second])
  })

  it('replaces the account with the same ID', () => {
    const first = accounts.saveAccount(account())
    accounts.saveAccount({ ...first, email: 'new@example.com' })
    expect(accounts.listAccounts().map((a) => a.email)).toEqual(['new@example.com'])
  })

  it('keeps accounts with other addresses', () => {
    accounts.saveAccount(account())
    accounts.saveAccount(account({ email: 'two@example.com' }))
    expect(accounts.listAccounts().map((a) => a.email)).toEqual(['me@example.com', 'two@example.com'])
  })

  it('says when an account is gone', () => {
    expect(() => accounts.getAccount('missing')).toThrow('That account no longer exists.')
  })

  it('writes files only the user can read', () => {
    accounts.saveAccount(account())
    expect(statSync(join(userData, 'accounts.json')).mode & 0o777).toBe(0o600)
  })

  it('reads a damaged file as empty', async () => {
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(userData, 'accounts.json'), '{not json')
    expect(accounts.listAccounts()).toEqual([])
  })
})

describe('secrets', () => {
  it('stores a secret sealed and reads it back', () => {
    const { id } = accounts.saveAccount(account())
    accounts.setSecret(id, 'hunter2')
    expect(JSON.stringify(dataFile('secrets.json'))).not.toContain('hunter2')
    expect(accounts.getSecret(id)).toBe('hunter2')
  })

  it('says when no secret is saved', () => {
    expect(() => accounts.getSecret('nobody')).toThrow('No password or sign-in is saved for this account.')
  })

  it('removes the secret with its account, and leaves the others', () => {
    const one = accounts.saveAccount(account())
    const two = accounts.saveAccount(account({ email: 'two@example.com' }))
    accounts.setSecret(one.id, 'one')
    accounts.setSecret(two.id, 'two')
    accounts.removeAccount(one.id)
    expect(accounts.listAccounts()).toEqual([two])
    expect(() => accounts.getSecret(one.id)).toThrow()
    expect(accounts.getSecret(two.id)).toBe('two')
  })
})

describe('settings', () => {
  it('reads OAuth clients from oauth.json', async () => {
    expect(accounts.oauthClients()).toEqual({})
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(userData, 'oauth.json'), JSON.stringify({ google: { clientId: 'g' } }))
    expect(accounts.oauthClients()).toEqual({ google: { clientId: 'g' } })
  })

  it('merges changes into the settings', () => {
    accounts.updateSettings({ imagesFrom: ['a@example.com'] })
    accounts.updateSettings({ snippets: [{ name: 'hi', text: 'Hello' }] })
    expect(accounts.settings()).toEqual({ imagesFrom: ['a@example.com'], snippets: [{ name: 'hi', text: 'Hello' }] })
  })
})

describe('schedule and woken', () => {
  it('keeps the schedule', () => {
    expect(accounts.jobs()).toEqual([])
    accounts.saveJobs([{ id: '1', kind: 'send' }])
    expect(accounts.jobs()).toEqual([{ id: '1', kind: 'send' }])
  })

  it('remembers woken messages for two weeks', () => {
    vi.useFakeTimers({ now: new Date('2026-10-01T10:00:00Z') })
    accounts.addWoken({ accountId: 'a', folder: 'INBOX', messageId: '<old>', at: new Date().toISOString() })
    vi.setSystemTime(new Date('2026-10-10T10:00:00Z'))
    accounts.addWoken({ accountId: 'a', folder: 'INBOX', messageId: '<mid>', at: new Date().toISOString() })
    vi.setSystemTime(new Date('2026-10-16T10:00:00Z'))
    accounts.addWoken({ accountId: 'a', folder: 'INBOX', messageId: '<new>', at: new Date().toISOString() })
    expect(accounts.woken().map((w) => w.messageId)).toEqual(['<mid>', '<new>'])
  })
})
