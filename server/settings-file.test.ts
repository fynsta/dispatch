import { afterEach, describe, expect, it } from 'vitest'
import { resetData } from '../test/platform.ts'
import { calendarChoices, saveCalendarChoices } from './calendar/choices.ts'
import { listAccounts, saveAccount, updateAccount } from './accounts/accounts.ts'
import { localRules, saveLocalRules } from './mail/rules.ts'
import { saveTemplates, templates } from './mail/templates.ts'
import { settings, updateSettings } from './settings.ts'
import { exportSettings, importSettings } from './settings-file.ts'

const account = (email) => saveAccount({ kind: 'password', name: 'Me', email, username: email, imap: { host: 'localhost', port: 143 }, smtp: { host: 'localhost', port: 25 } })
const template = (name, accountId) => ({ id: `t-${name}`, name, ...(accountId && { accountId, from: 'me@work.example' }), to: '', cc: '', bcc: '', subject: name, text: 'Hello', attachments: [] })

afterEach(() => resetData())

/** A Mac set up with two accounts and settings of each kind that names them; returns the file it exports. */
function firstMac() {
  const work = account('me@work.example')
  const home = account('me@home.example')
  updateAccount(work.id, { label: 'Work', color: 200 })
  updateSettings({
    snippets: [{ name: 'thanks', text: 'Thank you!' }],
    signatures: { [work.id]: '— Me at work', [`${work.id} sales@work.example`]: '— Sales', [home.id]: '— Me' },
    identities: { [work.id]: [{ name: 'Sales', email: 'sales@work.example' }] },
    searches: [
      { id: 's1', name: 'Invoices', query: 'invoice' },
      { id: 's2', name: 'Boss', query: 'from:boss', account: work.id, folder: 'INBOX', split: true },
      { id: 's3', name: 'Family', query: 'from:mum', account: home.id, folder: 'INBOX' },
    ],
    keys: { archive: ['a'] },
    notifications: { on: true, left: [home.id] },
    appearance: { theme: 'dark' },
    sidebar: { accounts: [home.id, work.id] },
    booking: { bookedIn: `${work.id}:abc123`, busy: { [`${home.id}:def456`]: false } },
    // About this Mac, which stays.
    sizes: { sidebar: 300 },
    keepMail: 30,
    spotlight: true,
    server: { url: 'https://dispatch.example' },
    recentSearches: ['invoice'],
  })
  saveTemplates([template('welcome', work.id), template('plain')])
  saveLocalRules({ [work.id]: [{ id: 'r1', when: { from: 'boss@work.example' }, then: { star: true } }] })
  saveCalendarChoices({ names: { [`${work.id}:abc123`]: 'Meetings' }, hidden: [`${home.id}:def456`], subscriptions: [{ id: 'sub1', url: 'https://example.com/holidays.ics', added: '2026-01-01' }] })
  return { file: exportSettings({ opml: '<opml/>' }), work, home }
}

describe('a settings file', () => {
  it('names accounts by their address, never by this Mac’s IDs, and holds nothing of this Mac', () => {
    const { file, work, home } = firstMac()
    expect(file).not.toContain(work.id)
    expect(file).not.toContain(home.id)
    const parsed = JSON.parse(file)
    expect(parsed.settings.signatures).toEqual({ '[account:me@work.example]': '— Me at work', '[account:me@work.example] sales@work.example': '— Sales', '[account:me@home.example]': '— Me' })
    expect(parsed.settings.booking.bookedIn).toBe('[account:me@work.example]:abc123')
    expect(parsed.accounts).toContainEqual({ email: 'me@work.example', label: 'Work', color: 200, name: 'Me' })
    for (const key of ['sizes', 'keepMail', 'spotlight', 'server', 'recentSearches']) expect(parsed.settings).not.toHaveProperty(key)
    expect(parsed.feeds).toBe('<opml/>')
  })

  it('lands on another Mac’s accounts of the same addresses, which have IDs of their own', () => {
    const { file } = firstMac()
    resetData()
    // The other Mac has added the same accounts, the other way round, and set a size of its own.
    const home = account('Me@Home.example')
    const work = account('me@work.example')
    updateSettings({ sizes: { sidebar: 200 }, snippets: [{ name: 'old', text: 'Gone' }] })
    saveTemplates([template('plain'), template('mine')])

    const result = importSettings(file)

    expect(result.missing).toEqual([])
    expect(result.opml).toBe('<opml/>')
    const now = settings()
    expect(now.signatures).toEqual({ [work.id]: '— Me at work', [`${work.id} sales@work.example`]: '— Sales', [home.id]: '— Me' })
    expect(now.searches.map((s) => s.account)).toEqual([undefined, work.id, home.id])
    expect(now.notifications.left).toEqual([home.id])
    expect(now.sidebar.accounts).toEqual([home.id, work.id])
    expect(now.booking).toEqual({ bookedIn: `${work.id}:abc123`, busy: { [`${home.id}:def456`]: false } })
    expect(now.snippets).toEqual([{ name: 'thanks', text: 'Thank you!' }])
    expect(now.keys).toEqual({ archive: ['a'] })
    // What is this Mac's own stays.
    expect(now.sizes).toEqual({ sidebar: 200 })
    expect(now.keepMail).toBeUndefined()
    expect(listAccounts().find((a) => a.id === work.id)).toMatchObject({ label: 'Work', color: 200 })
    expect(templates().map((t) => [t.name, t.accountId])).toEqual([['mine', undefined], ['welcome', work.id], ['plain', undefined]])
    expect(localRules()).toEqual({ [work.id]: [{ id: 'r1', when: { from: 'boss@work.example' }, then: { star: true } }] })
    expect(calendarChoices()).toMatchObject({ names: { [`${work.id}:abc123`]: 'Meetings' }, hidden: [`${home.id}:def456`] })
  })

  it('leaves out what is of an account this Mac doesn’t have, and says which, to add and import again', () => {
    const { file } = firstMac()
    resetData()
    const work = account('me@work.example')

    const result = importSettings(file)

    expect(result.missing).toEqual(['me@home.example'])
    const now = settings()
    expect(now.signatures).toEqual({ [work.id]: '— Me at work', [`${work.id} sales@work.example`]: '— Sales' })
    expect(now.searches.map((s) => s.name)).toEqual(['Invoices', 'Boss'])
    expect(now.notifications).toEqual({ on: true, left: [] })
    expect(now.sidebar.accounts).toEqual([work.id])
    expect(now.booking).toEqual({ bookedIn: `${work.id}:abc123`, busy: {} })
    expect(JSON.stringify(settings())).not.toContain('[account:')
    expect(calendarChoices().hidden).toEqual([])

    // Once the account is added, importing again brings what is of it.
    const home = account('me@home.example')
    expect(importSettings(file).missing).toEqual([])
    expect(settings().signatures[home.id]).toBe('— Me')
  })

  it('keeps a template of an account that isn’t here, sent from the one the composer starts with', () => {
    const { file } = firstMac()
    resetData()
    importSettings(file)
    expect(templates().find((t) => t.name === 'welcome')).not.toHaveProperty('accountId')
    expect(templates().find((t) => t.name === 'welcome')).not.toHaveProperty('from')
  })

  it('refuses a file that isn’t one, or one from a newer Dispatch', () => {
    expect(() => importSettings('{"accounts": []}')).toThrow('This isn’t a settings file Dispatch exported.')
    expect(() => importSettings('not json')).toThrow('This isn’t a settings file Dispatch exported.')
    expect(() => importSettings(JSON.stringify({ kind: 'dispatch-settings', version: 2 }))).toThrow('newer Dispatch')
  })

  it('leaves out what a hand-made file has of the wrong kind, rather than stopping half way', () => {
    const result = importSettings(
      JSON.stringify({
        kind: 'dispatch-settings',
        version: 1,
        settings: null,
        templates: [{ subject: 'no name' }, null, template('kept')],
        filters: [],
        calendars: { subscriptions: 'x', names: [], hidden: 'abc' },
        accounts: [null, 5],
      }),
    )
    expect(result).toMatchObject({ settings: 0, templates: 1 })
    expect(templates().map((t) => t.name)).toEqual(['kept'])
    expect(calendarChoices().hidden).toEqual([])
  })

  it('keeps this Mac’s booking link, which people were given, and takes the file’s where there is none yet', () => {
    const file = (id) => JSON.stringify({ kind: 'dispatch-settings', version: 1, settings: { booking: { settings: { name: 'From the file' }, personal: { id, open: false } } } })
    updateSettings({ booking: { settings: { name: 'Mine' }, personal: { id: 'mine-aaaaaa', open: true } } })
    importSettings(file('old-bbbbbb'))
    // Its settings come, the link people use stays, and whether it is open stays too.
    expect(settings().booking).toEqual({ settings: { name: 'From the file' }, personal: { id: 'mine-aaaaaa', open: true } })
    resetData()
    importSettings(file('old-bbbbbb'))
    expect(settings().booking.personal).toEqual({ id: 'old-bbbbbb', open: false })
  })

  it('takes only the settings that travel, whatever else a file says', () => {
    importSettings(JSON.stringify({ kind: 'dispatch-settings', version: 1, settings: { server: { url: 'https://evil.example' }, spotlight: true, listOrder: 'oldest' } }))
    expect(settings()).toEqual({ listOrder: 'oldest' })
  })
})
