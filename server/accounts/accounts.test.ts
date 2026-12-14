import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dataFile, platform, resetData, userData } from '../../test/platform.ts'
import { jobs, saveJobs } from '../mail/schedule.ts'
import { addWoken, woken } from '../mail/woken.ts'
import { getSecret, setSecret } from '../secrets.ts'
import { settings, updateSettings } from '../settings.ts'
import * as accounts from './accounts.ts'
import { oauthClients } from './oauth.ts'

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

  it('replaces the account with the same address', () => {
    const first = accounts.saveAccount(account())
    const second = accounts.saveAccount(account({ name: 'Renamed' }))
    expect(second.id).toBe(first.id)
    expect(accounts.listAccounts()).toEqual([second])
  })

  it('replaces an account in its place', () => {
    const first = accounts.saveAccount(account())
    accounts.saveAccount(account({ email: 'two@example.com' }))
    accounts.updateAccount(first.id, { label: 'Work', color: 35 })
    accounts.saveAccount(account({ name: 'Signed in again' }))
    expect(accounts.listAccounts()).toEqual([
      expect.objectContaining({ id: first.id, name: 'Signed in again', label: 'Work', color: 35 }),
      expect.objectContaining({ email: 'two@example.com' }),
    ])
  })

  it('changes the label, color, pictogram and name and nothing else', () => {
    const saved = accounts.saveAccount(account())
    const changed = accounts.updateAccount(saved.id, { label: ' Work ', name: ' Me Myself ', color: 215, pictogram: 'rocket', email: 'other@example.com', kind: 'google' })
    expect(changed).toEqual({ ...saved, label: 'Work', name: 'Me Myself', color: 215, pictogram: 'rocket' })
    expect(accounts.listAccounts()).toEqual([changed])
  })

  it('ignores pictograms it does not draw', () => {
    const saved = accounts.saveAccount(account())
    expect(accounts.updateAccount(saved.id, { pictogram: 'skull' }).pictogram).toBeUndefined()
    expect(accounts.updateAccount(saved.id, { pictogram: 'leaf' }).pictogram).toBe('leaf')
    expect(accounts.updateAccount(saved.id, { pictogram: null }).pictogram).toBeNull()
  })

  it('ignores colors that are not hues, and takes null as the default', () => {
    const saved = accounts.saveAccount(account())
    accounts.updateAccount(saved.id, { color: 120 })
    expect(accounts.updateAccount(saved.id, { color: 400 }).color).toBe(120)
    expect(accounts.updateAccount(saved.id, { color: 'red' }).color).toBe(120)
    expect(accounts.updateAccount(saved.id, { color: null }).color).toBeNull()
  })

  it('cannot change an account that is gone', () => {
    expect(() => accounts.updateAccount('missing', { label: 'Work' })).toThrow('That account no longer exists.')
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
    if (process.platform !== 'win32') expect(statSync(join(userData, 'accounts.json')).mode & 0o777).toBe(0o600)
  })

  it('reads a damaged file as empty and keeps it aside', () => {
    writeFileSync(join(userData, 'accounts.json'), '{not json')
    expect(accounts.listAccounts()).toEqual([])
    const kept = readdirSync(userData).filter((n) => n.startsWith('accounts.json.broken-'))
    expect(kept).toHaveLength(1)
    expect(readFileSync(join(userData, kept[0]), 'utf8')).toBe('{not json')
    accounts.saveAccount(account())
    expect(readFileSync(join(userData, kept[0]), 'utf8')).toBe('{not json')
    expect(accounts.listAccounts()).toHaveLength(1)
  })

  it('throws when a file is there but cannot be read', () => {
    mkdirSync(join(userData, 'accounts.json'))
    expect(() => accounts.listAccounts()).toThrow()
    expect(() => accounts.saveAccount(account())).toThrow()
  })

  it('writes whole files, leaving nothing beside them', () => {
    accounts.saveAccount(account())
    accounts.saveAccount(account({ email: 'two@example.com' }))
    expect(readdirSync(userData)).toEqual(['accounts.json'])
    expect(JSON.parse(readFileSync(join(userData, 'accounts.json'), 'utf8'))).toHaveLength(2)
  })

  it('says with a code when an account is gone', () => {
    expect(() => accounts.getAccount('missing')).toThrow(expect.objectContaining({ code: 'NO_ACCOUNT' }))
  })
})

describe('secrets', () => {
  it('stores a secret sealed and reads it back', () => {
    const { id } = accounts.saveAccount(account())
    setSecret(id, 'hunter2')
    expect(JSON.stringify(dataFile('secrets.json'))).not.toContain('hunter2')
    expect(getSecret(id)).toBe('hunter2')
  })

  it('saves no account whose secret could not be sealed', () => {
    const refused = vi.spyOn(platform.secrets, 'encryptString').mockImplementation(() => {
      throw new Error('Encryption is not available.')
    })
    expect(() => accounts.saveAccountWithSecret(account(), 'hunter2')).toThrow('Encryption is not available.')
    expect(accounts.listAccounts()).toEqual([])
    refused.mockRestore()
  })

  it('says when no secret is saved', () => {
    expect(() => getSecret('nobody')).toThrow('No password or sign-in is saved for this account.')
  })

  it('removes the secret with its account', () => {
    const one = accounts.saveAccount(account())
    const two = accounts.saveAccount(account({ email: 'two@example.com' }))
    setSecret(one.id, 'one')
    setSecret(two.id, 'two')
    accounts.removeAccount(one.id)
    expect(accounts.listAccounts()).toEqual([two])
    expect(() => getSecret(one.id)).toThrow()
    expect(getSecret(two.id)).toBe('two')
  })
})

describe('settings', () => {
  it('reads OAuth clients from oauth.json', async () => {
    expect(oauthClients()).toEqual({})
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(userData, 'oauth.json'), JSON.stringify({ google: { clientId: 'g' } }))
    expect(oauthClients()).toEqual({ google: { clientId: 'g' } })
  })

  it("reads OAuth clients from the app's Resources", async () => {
    const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const resources = mkdtempSync(join(tmpdir(), 'dispatch-resources-'))
    writeFileSync(join(resources, 'oauth.json'), JSON.stringify({ microsoft: { clientId: 'm' } }))
    process.resourcesPath = resources
    try {
      rmSync(join(userData, 'oauth.json'), { force: true })
      expect(oauthClients()).toEqual({ microsoft: { clientId: 'm' } })
      writeFileSync(join(userData, 'oauth.json'), JSON.stringify({ google: { clientId: 'g' } }))
      expect(oauthClients()).toEqual({ google: { clientId: 'g' } })
    } finally {
      delete process.resourcesPath
      rmSync(resources, { recursive: true })
    }
  })

  it('merges changes into the settings', () => {
    updateSettings({ imagesFrom: ['a@example.com'] })
    updateSettings({ snippets: [{ name: 'hi', text: 'Hello' }] })
    expect(settings()).toMatchObject({ imagesFrom: ['a@example.com'], snippets: [{ name: 'hi', text: 'Hello' }] })
  })
})

describe('schedule and woken', () => {
  it('keeps the schedule', () => {
    expect(jobs()).toEqual([])
    saveJobs([{ id: '1', kind: 'send' }])
    expect(jobs()).toEqual([{ id: '1', kind: 'send' }])
  })

  it('remembers woken messages for two weeks', () => {
    vi.useFakeTimers({ now: new Date('2026-10-01T10:00:00Z') })
    addWoken({ accountId: 'a', folder: 'INBOX', messageId: '<old>', at: new Date().toISOString() })
    vi.setSystemTime(new Date('2026-10-10T10:00:00Z'))
    addWoken({ accountId: 'a', folder: 'INBOX', messageId: '<mid>', at: new Date().toISOString() })
    vi.setSystemTime(new Date('2026-10-16T10:00:00Z'))
    addWoken({ accountId: 'a', folder: 'INBOX', messageId: '<new>', at: new Date().toISOString() })
    expect(woken().map((w) => w.messageId)).toEqual(['<mid>', '<new>'])
  })
})
