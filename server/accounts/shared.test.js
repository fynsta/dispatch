import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.js'
import { listAccounts, saveAccount } from './accounts.js'
import { settings } from '../settings.js'
import { graph } from './apis.js'
import { capabilities } from '../mail/mailbox.js'
import { addShared, sharedOf } from './shared.js'

// Whether the account may open shared mailboxes, and how the IMAP login of one goes: by its address, opening or refused.
const oauth = vi.hoisted(() => ({ mayUse: vi.fn(), accessToken: vi.fn(async () => 'token') }))
vi.mock('./oauth.js', async (importOriginal) => ({ ...(await importOriginal()), ...oauth }))
const mail = vi.hoisted(() => ({ connection: vi.fn() }))
vi.mock('../mail/mail.js', async (importOriginal) => ({ ...(await importOriginal()), ...mail }))

const microsoft = () =>
  saveAccount({ kind: 'microsoft', name: 'Fynn', email: 'fynn@company.com', username: 'fynn@company.com', imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
const refused = () => Object.assign(new Error('Command failed'), { authenticationFailed: true })

beforeEach(() => {
  oauth.mayUse.mockResolvedValue(true)
  mail.connection.mockResolvedValue({ logout: vi.fn(async () => {}) })
})

afterEach(() => {
  resetData()
  vi.unstubAllGlobals()
})

describe('addShared', () => {
  it('adds a shared mailbox as an account through the Microsoft account, logging in as its address, its notifications off', async () => {
    const parent = microsoft()
    const shared = await addShared(parent.id, ' Info@Company.com ', 'Info')
    expect(shared).toMatchObject({ kind: 'microsoft', via: parent.id, name: 'Info', email: 'info@company.com', username: 'info@company.com', imap: parent.imap })
    expect(mail.connection.mock.calls[0][0]).toMatchObject({ via: parent.id, email: 'info@company.com' })
    expect(oauth.mayUse).toHaveBeenCalledWith(parent, ['https://graph.microsoft.com/Mail.Read.Shared', 'https://graph.microsoft.com/Mail.Send.Shared'])
    expect(listAccounts().map((a) => a.email)).toEqual(['fynn@company.com', 'info@company.com'])
    expect(settings().notifications.left).toEqual([shared.id])
    expect(sharedOf(parent.id)).toEqual([shared])
  })

  it('asks to sign in again when Microsoft hasn’t allowed shared mailboxes, and adds nothing', async () => {
    const parent = microsoft()
    oauth.mayUse.mockResolvedValue(false)
    await expect(addShared(parent.id, 'info@company.com')).rejects.toMatchObject({ access: 'microsoft', permission: 'shared' })
    expect(mail.connection).not.toHaveBeenCalled()
    expect(listAccounts()).toHaveLength(1)
  })

  it('says in words when Exchange won’t open the mailbox, and adds nothing', async () => {
    const parent = microsoft()
    mail.connection.mockRejectedValue(refused())
    await expect(addShared(parent.id, 'info@company.com')).rejects.toThrow('Your organisation hasn’t given you access to info@company.com')
    expect(listAccounts()).toHaveLength(1)
  })

  it('refuses what isn’t a shared mailbox of a Microsoft account', async () => {
    const parent = microsoft()
    const password = saveAccount({ kind: 'password', name: '', email: 'me@example.com', username: 'me@example.com', imap: {}, smtp: {} })
    await expect(addShared(password.id, 'info@example.com')).rejects.toThrow('added through a Microsoft account')
    await expect(addShared(parent.id, 'not an address')).rejects.toThrow('That is no address.')
    await expect(addShared(parent.id, 'fynn@company.com')).rejects.toThrow('this account’s own mailbox')
    await expect(addShared(parent.id, 'me@example.com')).rejects.toThrow('in Dispatch already')
    const shared = await addShared(parent.id, 'info@company.com')
    await expect(addShared(shared.id, 'other@company.com')).rejects.toThrow('added through a Microsoft account')
  })

  it('adds the same mailbox again in its place, keeping its notifications as they were set', async () => {
    const parent = microsoft()
    const first = await addShared(parent.id, 'info@company.com', 'Info')
    const { updateSettings } = await import('../settings.js')
    updateSettings({ notifications: { left: [] } })
    const again = await addShared(parent.id, 'info@company.com')
    expect(again.id).toBe(first.id)
    expect(again.name).toBe('Info')
    expect(settings().notifications.left).toEqual([])
  })
})

describe('a shared mailbox', () => {
  it('asks Graph for its own folders with a token for shared mail', async () => {
    const parent = microsoft()
    const shared = await addShared(parent.id, 'info@company.com')
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: 'inbox-id' }) }))
    vi.stubGlobal('fetch', fetch)
    await graph(shared, 'me/mailFolders/inbox?$select=id')
    expect(fetch.mock.calls[0][0]).toBe('https://graph.microsoft.com/v1.0/users/info@company.com/mailFolders/inbox?$select=id')
    expect(oauth.accessToken).toHaveBeenCalledWith(shared, 'https://graph.microsoft.com/Mail.Read.Shared')
  })

  it('says in words when Exchange refuses it to Graph', async () => {
    const shared = await addShared(microsoft().id, 'info@company.com')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }) })))
    await expect(graph(shared, 'me/mailFolders')).rejects.toThrow('Your organisation hasn’t given you access to info@company.com.')
  })

  it('has Dispatch’s filters and no auto-reply', async () => {
    const shared = await addShared(microsoft().id, 'info@company.com')
    expect(await capabilities(shared)).toMatchObject({ autoReply: null, filters: { where: 'dispatch' } })
  })
})
