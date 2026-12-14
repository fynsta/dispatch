import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as identities from './identities.ts'
import { GMAIL_SETTINGS_SCOPE } from '../accounts/google.ts'
import * as oauth from '../accounts/oauth.ts'
import * as folders from './folders.ts'
import * as mailbox from './mailbox.ts'
import * as folderPaths from './folderpaths.ts'
import { autoReply, setAutoReply } from './autoreply.ts'
import { localRules } from './rules.ts'
import * as sieve from './sieve.ts'
import * as link from '../link.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { settings, storedSetting, updateSettings } from '../settings.ts'

vi.mock('../accounts/oauth.ts', { spy: true })
vi.mock('./identities.ts', { spy: true })
vi.mock('./folders.ts', { spy: true })
vi.mock('./sieve.ts', { spy: true })
vi.mock('../link.ts', { spy: true })

let routes
let calls
const fetch = vi.fn(async (url, init = {}) => {
  const key = `${init.method ?? 'GET'} ${url.replace(/^https:\/\/[^/]+\/(gmail\/v1\/users\/me|v1\.0)\//, '')}`
  calls.push({ key, body: init.body && JSON.parse(init.body) })
  const answer = routes[key] ?? routes[key.split('?')[0]]
  if (answer === undefined) return new Response(JSON.stringify({ error: { message: `No route for ${key}` } }), { status: 404 })
  if (typeof answer === 'number') return new Response(JSON.stringify({ error: { message: 'Refused.' } }), { status: answer })
  if (answer === null) return new Response(null, { status: 204 })
  return new Response(JSON.stringify(typeof answer === 'function' ? answer(init.body && JSON.parse(init.body)) : answer))
})

const account = (kind, email, fields = {}) => saveAccount({ kind, name: 'Me', email, username: email, imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 }, ...fields })

beforeEach(() => {
  standIn(oauth, { accessToken: async () => 'token', hasScope: async () => true })
  standIn(identities, { identities: async (account) => [{ email: account.email }] })
  standIn(sieve, { available: async () => null, script: async () => null, putActive: async () => {} })
  standIn(link, { serverRuns: () => false })
  standIn(folders, {
    listFolders: async () => [
      { path: 'INBOX', role: 'inbox' },
      { path: 'Archive', role: 'archive' },
      { path: 'Trash', role: 'trash' },
      { path: 'Sent', role: 'sent' },
      { path: 'Receipts', role: null },
      { path: 'Snoozed', role: 'snoozed' },
      { path: 'Work/Projects', role: null },
    ],
    folderFor: async (account, role) => ({ archive: 'Archive', trash: 'Trash' })[role],
  })
  routes = { 'GET settings/forwardingAddresses': { forwardingAddresses: [] } }
  calls = []
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  resetData()
})

describe('capabilities', () => {
  it('keeps filters in Dispatch where the host takes no Sieve', async () => {
    expect(await mailbox.capabilities(account('password', 'me@example.com'))).toEqual({
      autoReply: null,
      filters: { where: 'dispatch', when: ['from', 'to', 'subject', 'search', 'unless', 'attachment'], then: ['folder', 'archive', 'read', 'star', 'trash'] },
    })
  })

  it('uses what the host’s Sieve has', async () => {
    vi.mocked(sieve.available).mockResolvedValueOnce({ extensions: ['fileinto', 'vacation'] })
    expect(await mailbox.capabilities(account('password', 'me@example.com'))).toEqual({
      autoReply: { where: 'sieve', audiences: ['all', 'organisation'], schedule: false },
      filters: { where: 'sieve', when: ['from', 'to', 'subject', 'attachment'], then: ['folder', 'archive', 'trash'] },
    })
  })

  it('filters Gmail by a whole search and adds its labels, and others by words', async () => {
    expect((await mailbox.capabilities(account('google', 'me@gmail.com'))).filters).toEqual({
      where: 'google',
      when: ['from', 'to', 'subject', 'search', 'unless', 'attachment'],
      then: ['folder', 'label', 'archive', 'read', 'star', 'trash', 'forward'],
    })
    expect((await mailbox.capabilities(account('microsoft', 'me@company.com'))).filters.when).toEqual(['from', 'to', 'subject', 'words', 'unless', 'attachment'])
    vi.mocked(sieve.available).mockResolvedValueOnce({ extensions: ['fileinto', 'body'] })
    expect((await mailbox.capabilities(account('password', 'me@example.com'))).filters.when).toEqual(['from', 'to', 'subject', 'words', 'unless', 'attachment'])
  })

  it('forwards where the host does, or a Dispatch server runs the filters', async () => {
    const own = account('password', 'me@example.com')
    vi.mocked(sieve.available).mockResolvedValueOnce({ extensions: ['fileinto', 'copy'] })
    expect((await mailbox.capabilities(own)).filters.then).toEqual(['folder', 'archive', 'trash', 'forward'])
    expect((await mailbox.capabilities(own)).filters.then).not.toContain('forward')
    standIn(link, { serverRuns: () => true })
    expect((await mailbox.capabilities(own)).filters.then).toContain('forward')
  })

  it('offers personal Gmail and Outlook no organisation to reply to alone', async () => {
    const google = await mailbox.capabilities(account('google', 'me@gmail.com'))
    expect(google.autoReply.audiences).toEqual(['all', 'contacts'])
    expect((await mailbox.capabilities(account('google', 'me@company.com'))).autoReply.audiences).toEqual(['all', 'contacts', 'organisation'])
    expect((await mailbox.capabilities(account('microsoft', 'me@outlook.com'))).autoReply.audiences).toEqual(['all', 'contacts'])
    expect((await mailbox.capabilities(account('microsoft', 'me@company.com'))).filters.then).toEqual(['folder', 'archive', 'read', 'trash', 'forward'])
  })
})

describe('auto-reply', () => {
  it('reads Gmail’s, its days in local time', async () => {
    routes['GET settings/vacation'] = {
      enableAutoReply: true,
      responseSubject: 'Away',
      responseBodyPlainText: 'Back on Monday.',
      restrictToContacts: true,
      startTime: String(new Date(2026, 9, 24).getTime()),
      endTime: String(new Date(2026, 10, 2).getTime()),
    }
    expect((await autoReply(account('google', 'me@gmail.com'))).value).toEqual({
      enabled: true,
      subject: 'Away',
      text: 'Back on Monday.',
      start: '2026-10-24',
      end: '2026-11-01',
      audience: 'contacts',
    })
  })

  it('gives Gmail the reply as HTML and text', async () => {
    routes['PUT settings/vacation'] = {}
    routes['GET settings/vacation'] = { enableAutoReply: true }
    await setAutoReply(account('google', 'me@gmail.com'), { enabled: true, subject: 'Away', text: 'Back **Monday**.', start: '2026-10-24', end: '2026-11-01', audience: 'all' })
    expect(calls.find((c) => c.key === 'PUT settings/vacation').body).toEqual({
      enableAutoReply: true,
      responseSubject: 'Away',
      responseBodyHtml: '<p>Back <strong>Monday</strong>.</p>',
      responseBodyPlainText: 'Back Monday.',
      restrictToContacts: false,
      restrictToDomain: false,
      startTime: String(new Date(2026, 9, 24).getTime()),
      endTime: String(new Date(2026, 10, 2).getTime()),
    })
  })

  it('needs access to Gmail’s settings to change them', async () => {
    vi.mocked(oauth.hasScope).mockResolvedValueOnce(false)
    const error = await setAutoReply(account('google', 'me@gmail.com'), { enabled: false, text: '' }).catch((e) => e)
    expect(error).toMatchObject({ access: 'google' })
    expect(oauth.hasScope).toHaveBeenCalledWith(expect.anything(), GMAIL_SETTINGS_SCOPE)
    expect(calls).toEqual([])
  })

  it('refuses an auto-reply that says nothing or ends before it starts', async () => {
    const a = account('google', 'me@gmail.com')
    await expect(setAutoReply(a, { enabled: true, text: ' ' })).rejects.toThrow('Write what the auto-reply says.')
    await expect(setAutoReply(a, { enabled: true, text: 'Hi', start: '2026-10-24', end: '2026-10-20' })).rejects.toThrow('The auto-reply ends before it starts.')
  })

  it('schedules Outlook’s between two times', async () => {
    routes['PATCH me/mailboxSettings'] = {}
    routes['GET me/mailboxSettings/automaticRepliesSetting'] = { status: 'disabled' }
    await setAutoReply(account('microsoft', 'me@company.com'), { enabled: true, text: 'Away', start: '2026-10-24', audience: 'organisation' })
    const sent = calls.find((c) => c.key === 'PATCH me/mailboxSettings').body.automaticRepliesSetting
    const start = new Date(2026, 9, 24)
    expect(sent).toEqual({
      status: 'scheduled',
      externalAudience: 'none',
      internalReplyMessage: '<p>Away</p>',
      externalReplyMessage: '<p>Away</p>',
      scheduledStartDateTime: { dateTime: start.toISOString().replace(/Z$/, ''), timeZone: 'UTC' },
      scheduledEndDateTime: { dateTime: new Date(start.getTime() + 365 * 24 * 3600_000).toISOString().replace(/Z$/, ''), timeZone: 'UTC' },
    })
  })

  it('reads Outlook’s', async () => {
    routes['GET me/mailboxSettings/automaticRepliesSetting'] = {
      status: 'scheduled',
      externalAudience: 'contactsOnly',
      externalReplyMessage: '<html><body><p>I’m away.</p></body></html>',
      scheduledStartDateTime: { dateTime: new Date(2026, 9, 24).toISOString().replace(/Z$/, '') + '0000', timeZone: 'UTC' },
      scheduledEndDateTime: { dateTime: new Date(2026, 9, 31).toISOString().replace(/Z$/, ''), timeZone: 'UTC' },
    }
    expect((await autoReply(account('microsoft', 'me@company.com'))).value).toEqual({ enabled: true, subject: '', text: 'I’m away.', start: '2026-10-24', end: '2026-10-30', audience: 'contacts' })
  })

  it('says a host without Sieve has none', async () => {
    expect(await autoReply(account('password', 'me@example.com'))).toBeNull()
    await expect(setAutoReply(account('password', 'me@example.com'), { enabled: true, text: 'x' })).rejects.toThrow('Set the auto-reply for me@example.com on your mail provider’s website.')
  })

  it('keeps it in the Sieve script', async () => {
    vi.mocked(sieve.available).mockResolvedValue({ extensions: ['fileinto', 'vacation', 'date', 'relational', 'imap4flags', 'include'] })
    const a = account('password', 'me@example.com')
    await setAutoReply(a, { enabled: true, subject: 'Away', text: 'Back "soon".', start: '2026-10-24', end: null, audience: 'organisation' })
    const build = vi.mocked(sieve.putActive).mock.calls[0][2]
    expect(vi.mocked(sieve.putActive).mock.calls[0][1]).toBe('dispatch')
    expect(build('roundcube')).toContain(
      'if allof (currentdate :value "ge" "date" "2026-10-24", address :domain :is "from" "example.com") {\n  vacation :days 4 :subject "Away" :addresses ["me@example.com"] "Back \\"soon\\".";\n}',
    )
    expect(build('roundcube')).toMatch(/include :personal "roundcube";\n$/)
  })
})

describe('sieveScript', () => {
  const options = { extensions: ['fileinto', 'imap4flags', 'body', 'vacation', 'include'], paths: { archive: 'Archive', trash: 'Trash' } }

  it('keeps what it was made from in a line it reads back', () => {
    const state = { rules: [{ id: 'r1', when: { from: 'a@b.c' }, then: { archive: true } }], autoReply: null, include: null }
    const text = mailbox.sieveScript(state, options)
    expect(JSON.parse(text.match(/^# dispatch: (.*)$/m)[1])).toEqual(state)
  })

  it('turns filters into tests and actions', () => {
    const rules = [
      { id: 'r1', when: { from: 'news@', to: 'team', attachment: true }, then: { folder: 'Work/Projects', read: true, star: true } },
      { id: 'r2', when: { subject: 'Invoice', words: 'paid' }, then: { read: true } },
      { id: 'r3', when: { from: 'spam' }, then: { trash: true } },
      { id: 'r4', when: { words: 'paid "in March"' }, then: { star: true } },
    ]
    const text = mailbox.sieveScript({ rules }, options)
    expect(text).toContain('if allof (anyof (header :contains "subject" "paid", body :text :contains "paid"), anyof (header :contains "subject" "in March", body :text :contains "in March")) {')
    expect(text).toContain('require ["imap4flags", "fileinto", "body"];')
    const first = 'allof (header :contains "from" "news@", header :contains ["to", "cc"] "team", header :contains "content-type" "multipart/mixed")'
    expect(text).toContain(`if ${first} {\n  addflag "\\\\Seen \\\\Flagged";\n}`)
    expect(text).toContain(`if ${first} {\n  fileinto "Work/Projects";\n}`)
    expect(text).toContain('if allof (header :contains "subject" "Invoice", anyof (header :contains "subject" "paid", body :text :contains "paid")) {\n  addflag "\\\\Seen";\n}')
    expect(text).toContain('} elsif allof (header :contains "from" "spam") {\n  fileinto "Trash";\n}')
  })

  it('files mail once, where the first filter that moves it says', () => {
    const rules = [
      { id: 'r1', when: { sender: 'a@x.de' }, then: { folder: 'Work' } },
      { id: 'r2', when: { subject: 'invoice' }, then: { folder: 'Money', star: true } },
      { id: 'r3', when: { subject: 'invoice' }, then: { read: true } },
    ]
    const text = mailbox.sieveScript({ rules, include: 'mine' }, options)
    const at = (part) => text.indexOf(part)
    expect(at('addflag "\\\\Flagged"')).toBeLessThan(at('fileinto "Work"'))
    expect(at('addflag "\\\\Seen"')).toBeLessThan(at('fileinto "Work"'))
    expect(text).toContain('fileinto "Work";\n} elsif allof (header :contains "subject" "invoice") {\n  fileinto "Money";\n}')
    expect(text).not.toContain('stop;')
    expect(at('fileinto "Money"')).toBeLessThan(at('include :personal "mine"'))
  })

  it('does not match addresses that have the sender’s in them', () => {
    const text = mailbox.sieveScript({ rules: [{ id: 'r1', when: { sender: 'anne@company.com' }, then: { trash: true } }] }, options)
    expect(text).toContain('if allof (address :all :is "from" "anne@company.com") {\n  fileinto "Trash";\n}')
  })

  it('forwards a copy, keeping the mail', () => {
    const text = mailbox.sieveScript({ rules: [{ id: 'r1', when: { from: 'boss' }, then: { forward: 'phone@example.com', folder: 'Work/Projects' } }] }, { ...options, extensions: [...options.extensions, 'copy'] })
    expect(text).toContain('if allof (header :contains "from" "boss") {\n  redirect :copy "phone@example.com";\n}')
    expect(text).toContain('"copy"')
    expect(text.indexOf('redirect :copy')).toBeLessThan(text.indexOf('fileinto "Work/Projects"'))
  })

  it('leaves out mail with any of the words it must not have', () => {
    const text = mailbox.sieveScript({ rules: [{ id: 'r1', when: { from: 'shop', unless: 'draft "old copy"' }, then: { read: true } }] }, options)
    expect(text).toContain('if allof (header :contains "from" "shop", not anyof (header :contains "subject" "draft", body :text :contains "draft", header :contains "subject" "old copy", body :text :contains "old copy")) {')
    expect(text).toContain('"body"')
  })

  it('needs the extensions it uses', () => {
    expect(() => mailbox.sieveScript({ rules: [{ when: { words: 'x' }, then: { read: true } }] }, { extensions: ['imap4flags'] })).toThrow('lacks body')
  })
})

describe('filters', () => {
  const labels = { labels: [{ id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'Label_1', name: 'Receipts', type: 'user', color: { backgroundColor: '#16a766' } }] }

  it('shows Gmail’s filters as Dispatch’s where they can be', async () => {
    routes['GET labels'] = labels
    routes['GET settings/filters'] = {
      filter: [
        { id: 'f1', criteria: { from: 'shop.com' }, action: { addLabelIds: ['Label_1'], removeLabelIds: ['INBOX', 'UNREAD'] } },
        { id: 'f2', criteria: { from: 'boss' }, action: { addLabelIds: ['STARRED'] } },
        { id: 'f3', criteria: { from: 'x', size: 100 }, action: { forward: 'me@else.com' } },
        { id: 'f4', criteria: { from: 'y' }, action: { addLabelIds: ['Label_1'] } },
        { id: 'f5', criteria: { query: 'from:a OR from:b', negatedQuery: '{draft "old copy"}' }, action: { removeLabelIds: ['UNREAD'] } },
      ],
    }
    const found = await mailbox.filters(account('google', 'me@gmail.com'))
    expect(found.rules).toEqual([
      { id: 'f1', when: { from: 'shop.com' }, then: { folder: 'Receipts', read: true } },
      { id: 'f2', when: { from: 'boss' }, then: { star: true } },
      { id: 'f4', when: { from: 'y' }, then: { label: 'Receipts' } },
      { id: 'f5', when: { search: 'from:a OR from:b', unless: 'draft "old copy"' }, then: { read: true } },
    ])
    expect(found.foreign).toEqual([{ id: 'f3', description: 'from: x, size: 100 → forward to me@else.com' }])
  })

  it('gives Gmail the search as Gmail reads it, what mail must not have, and the label', async () => {
    routes['GET labels'] = labels
    routes['POST settings/filters'] = { id: 'f9' }
    routes['GET settings/filters'] = { filter: [] }
    await mailbox.saveFilter(account('google', 'me@gmail.com'), { when: { search: 'with:anna is:bulk', unless: 'draft "old copy"' }, then: { label: 'Receipts', read: true } })
    expect(calls.find((c) => c.key === 'POST settings/filters').body).toEqual({
      criteria: { query: '{from:anna to:anna cc:anna bcc:anna} {category:promotions category:updates category:forums}', negatedQuery: '{draft "old copy"}' },
      action: { addLabelIds: ['Label_1'], removeLabelIds: ['UNREAD'] },
    })
  })

  it('forwards Gmail mail only to the addresses Gmail has confirmed', async () => {
    routes['GET labels'] = labels
    routes['GET settings/forwardingAddresses'] = {
      forwardingAddresses: [
        { forwardingEmail: 'phone@example.com', verificationStatus: 'accepted' },
        { forwardingEmail: 'new@example.com', verificationStatus: 'pending' },
      ],
    }
    routes['GET settings/filters'] = { filter: [{ id: 'f1', criteria: { from: 'boss' }, action: { forward: 'phone@example.com' } }] }
    routes['POST settings/filters'] = { id: 'f2' }
    const a = account('google', 'me@gmail.com')
    const found = await mailbox.filters(a)
    expect(found.forwardsTo).toEqual(['phone@example.com'])
    expect(found.rules).toEqual([{ id: 'f1', when: { from: 'boss' }, then: { forward: 'phone@example.com' } }])
    await mailbox.saveFilter(a, { when: { from: 'shop' }, then: { forward: ' Phone@Example.com ', read: true } })
    expect(calls.find((c) => c.key === 'POST settings/filters').body.action).toEqual({ addLabelIds: [], removeLabelIds: ['UNREAD'], forward: 'phone@example.com' })
    await expect(mailbox.saveFilter(a, { when: { from: 'x' }, then: { forward: 'new@example.com' } })).rejects.toThrow('Gmail forwards only to addresses confirmed under Forwarding in its settings.')
    await expect(mailbox.saveFilter(a, { when: { from: 'x' }, then: { forward: 'phone' } })).rejects.toThrow('“phone” is no address.')
  })

  it('moves mail labelled and archived to the label', async () => {
    routes['GET labels'] = labels
    routes['POST settings/filters'] = { id: 'f9' }
    routes['GET settings/filters'] = { filter: [] }
    const a = account('google', 'me@gmail.com')
    await mailbox.saveFilter(a, { when: { from: 'shop' }, then: { label: 'Receipts', archive: true } })
    expect(calls.find((c) => c.key === 'POST settings/filters').body.action).toEqual({ addLabelIds: ['Label_1'], removeLabelIds: ['INBOX'] })
    await expect(mailbox.saveFilter(a, { when: { from: 'x' }, then: { label: 'Sent' } })).rejects.toThrow('A filter labels mail with a label of your own.')
  })

  it('changes a Gmail filter by making a new one', async () => {
    routes['GET labels'] = labels
    routes['POST settings/filters'] = { id: 'f9' }
    routes['DELETE settings/filters/f1'] = null
    routes['GET settings/filters'] = { filter: [] }
    await mailbox.saveFilter(account('google', 'me@gmail.com'), { when: { from: ' shop.com ', to: '' }, then: { folder: 'Receipts', archive: true } }, 'f1')
    expect(calls.map((c) => c.key)).toEqual(['GET labels', 'GET settings/filters', 'POST settings/filters', 'DELETE settings/filters/f1', 'GET settings/filters', 'GET settings/forwardingAddresses'])
    expect(calls[2].body).toEqual({ criteria: { from: 'shop.com' }, action: { addLabelIds: ['Label_1'], removeLabelIds: ['INBOX'] } })
  })

  it('keeps a Gmail filter saved unchanged', async () => {
    routes['GET labels'] = labels
    routes['GET settings/filters'] = {
      filter: [
        { id: 'f1', criteria: { from: 'shop.com' }, action: { addLabelIds: ['Label_1'], removeLabelIds: ['UNREAD', 'INBOX'] } },
        { id: 'f2', criteria: { from: 'spam.com' }, action: { addLabelIds: ['TRASH'] } },
      ],
    }
    routes['POST settings/filters'] = 400
    const a = account('google', 'me@gmail.com')
    await mailbox.saveFilter(a, { when: { from: 'shop.com' }, then: { folder: 'Receipts', read: true } }, 'f1')
    await mailbox.saveFilter(a, { when: { from: 'spam.com' }, then: { trash: true } }, 'f2')
    expect(calls.filter((c) => !c.key.startsWith('GET'))).toEqual([])
  })

  it('changes a Gmail filter into one the same as another by deleting it only', async () => {
    routes['GET labels'] = labels
    routes['GET settings/filters'] = { filter: [{ id: 'f2', criteria: { from: 'shop.com' }, action: { addLabelIds: ['STARRED'] } }] }
    routes['POST settings/filters'] = 400
    routes['DELETE settings/filters/f1'] = null
    await mailbox.saveFilter(account('google', 'me@gmail.com'), { when: { from: 'shop.com' }, then: { star: true } }, 'f1')
    expect(calls.filter((c) => !c.key.startsWith('GET')).map((c) => c.key)).toEqual(['DELETE settings/filters/f1'])
  })

  it('refuses a filter for no mail', async () => {
    const a = account('google', 'me@gmail.com')
    await expect(mailbox.saveFilter(a, { when: {}, then: { read: true } })).rejects.toThrow('Say which mail')
    await expect(mailbox.saveFilter(a, { when: { from: 'x' }, then: {} })).rejects.toThrow('Say what the filter does')
    await expect(mailbox.saveFilter(a, { when: { from: 'x' }, then: { folder: 'Sent' } })).rejects.toThrow('A filter moves mail to a folder of your own')
    await expect(mailbox.saveFilter(a, { when: { from: 'x' }, then: { folder: 'Snoozed' } })).rejects.toThrow('A filter moves mail to a folder of your own')
    await expect(mailbox.saveFilter(a, { when: { from: 'x' }, then: { folder: 'Archive' } })).rejects.toThrow('A filter moves mail to a folder of your own')
    await expect(mailbox.saveFilter(a, { when: { from: 'x' }, then: { folder: 'Nowhere' } })).rejects.toThrow('has no folder “Nowhere”')
  })

  it('reads Outlook’s rules', async () => {
    routes['GET me/mailFolders/inbox'] = { id: 'in' }
    routes['GET me/mailFolders/archive'] = { id: 'ar' }
    routes['GET me/mailFolders'] = { value: [{ id: 'in', displayName: 'Posteingang', childFolderCount: 1 }, { id: 'w', displayName: 'Work', childFolderCount: 0 }] }
    routes['GET me/mailFolders/in/childFolders'] = { value: [{ id: 'sub', displayName: 'Newsletters', childFolderCount: 0 }] }
    routes['GET me/mailFolders/inbox/messageRules'] = {
      value: [
        { id: 'r1', displayName: 'x', conditions: { senderContains: ['news'] }, actions: { moveToFolder: 'sub', stopProcessingRules: true } },
        { id: 'r2', displayName: 'y', conditions: { subjectContains: ['Invoice'], hasAttachments: true }, actions: { moveToFolder: 'ar', markAsRead: true } },
        { id: 'r3', displayName: 'Forward to my phone', conditions: { senderContains: ['boss'] }, actions: { forwardTo: [{ emailAddress: { address: 'p@x' } }] } },
        { id: 'r4', displayName: 'z', conditions: { senderContains: ['shop'] }, exceptions: { bodyOrSubjectContains: ['draft', 'old copy'] }, actions: { markAsRead: true } },
        { id: 'r5', displayName: 'Not from the boss', conditions: { senderContains: ['shop'] }, exceptions: { senderContains: ['boss'] }, actions: { markAsRead: true } },
        { id: 'r6', displayName: 'To both', conditions: { senderContains: ['boss'] }, actions: { redirectTo: [{ emailAddress: { address: 'a@x' } }, { emailAddress: { address: 'b@x' } }] } },
      ],
    }
    const found = await mailbox.filters(account('microsoft', 'me@company.com'))
    expect(found.rules).toEqual([
      { id: 'r1', when: { from: 'news' }, then: { folder: 'INBOX/Newsletters' } },
      { id: 'r2', when: { subject: 'Invoice', attachment: true }, then: { archive: true, read: true } },
      { id: 'r3', when: { from: 'boss' }, then: { forward: 'p@x' } },
      { id: 'r4', when: { from: 'shop', unless: 'draft "old copy"' }, then: { read: true } },
    ])
    expect(found.foreign).toEqual([
      { id: 'r5', description: 'Not from the boss' },
      { id: 'r6', description: 'To both' },
    ])
  })

  it('redirects with an Outlook rule, so mail keeps its sender', async () => {
    routes['GET me/mailFolders/inbox'] = { id: 'in' }
    routes['GET me/mailFolders/archive'] = { id: 'ar' }
    routes['GET me/mailFolders'] = { value: [] }
    routes['GET me/mailFolders/inbox/messageRules'] = { value: [] }
    routes['POST me/mailFolders/inbox/messageRules'] = {}
    await mailbox.saveFilter(account('microsoft', 'me@company.com'), { when: { from: 'boss' }, then: { forward: 'phone@example.com' } })
    expect(calls.find((c) => c.key === 'POST me/mailFolders/inbox/messageRules').body.actions).toEqual({ redirectTo: [{ emailAddress: { address: 'phone@example.com' } }] })
  })

  it('adds an Outlook rule after the others', async () => {
    vi.mocked(folders.listFolders).mockResolvedValueOnce([{ path: 'Work', role: null }])
    routes['GET me/mailFolders/inbox'] = { id: 'in' }
    routes['GET me/mailFolders/archive'] = { id: 'ar' }
    routes['GET me/mailFolders'] = { value: [{ id: 'w', displayName: 'Work', childFolderCount: 0 }] }
    routes['GET me/mailFolders/inbox/messageRules'] = { value: [{ id: 'r1', sequence: 3 }] }
    routes['POST me/mailFolders/inbox/messageRules'] = {}
    await mailbox.saveFilter(account('microsoft', 'me@company.com'), { when: { to: 'team', unless: 'draft "old copy"' }, then: { folder: 'Work', star: true } })
    expect(calls.find((c) => c.key === 'POST me/mailFolders/inbox/messageRules').body).toEqual({
      displayName: 'Mail to team, without “draft "old copy"” → move to Work',
      isEnabled: true,
      sequence: 4,
      conditions: { recipientContains: ['team'] },
      exceptions: { bodyOrSubjectContains: ['draft', 'old copy'] },
      actions: { moveToFolder: 'w' },
    })
  })

  it('asks for access when Microsoft has none for the mailbox’s settings', async () => {
    vi.mocked(oauth.accessToken).mockRejectedValueOnce(new Error('AADSTS65001: The user or administrator has not consented.'))
    await expect(mailbox.filters(account('microsoft', 'me@company.com'))).rejects.toMatchObject({ access: 'microsoft' })
  })

  it('blocks one sender exactly', async () => {
    routes['GET labels'] = labels
    routes['POST settings/filters'] = { id: 'f9' }
    routes['GET settings/filters'] = { filter: [] }
    await mailbox.saveFilter(account('google', 'me@gmail.com'), { when: { sender: ' Anne@Company.com ' }, then: { trash: true } })
    expect(calls.find((c) => c.key === 'POST settings/filters').body.criteria).toEqual({ from: 'anne@company.com' })

    const sent = []
    routes['GET me/mailFolders/inbox'] = { id: 'in' }
    routes['GET me/mailFolders/archive'] = { id: 'ar' }
    routes['GET me/mailFolders'] = { value: [] }
    routes['GET me/mailFolders/inbox/messageRules'] = () => ({ value: sent })
    routes['POST me/mailFolders/inbox/messageRules'] = (body) => (sent.push({ ...body, id: 'r1' }), {})
    const { rules } = await mailbox.saveFilter(account('microsoft', 'me@company.com'), { when: { sender: 'anne@company.com' }, then: { trash: true } })
    expect(sent[0].conditions).toEqual({ fromAddresses: [{ emailAddress: { address: 'anne@company.com' } }] })
    expect(sent[0].displayName).toBe('Mail from anne@company.com only → delete')
    expect(rules).toEqual([{ id: 'r1', when: { sender: 'anne@company.com' }, then: { trash: true } }])
  })

  it('refuses a sender that is no address', async () => {
    await expect(mailbox.saveFilter(account('password', 'me@example.com'), { when: { sender: 'company.com' }, then: { trash: true } })).rejects.toThrow('“company.com” is no address.')
  })

  it('keeps filters in Dispatch for hosts without Sieve', async () => {
    const a = account('password', 'me@example.com')
    const { rules } = await mailbox.saveFilter(a, { when: { from: 'news' }, then: { folder: 'Receipts' } })
    expect(rules).toEqual([{ id: expect.any(String), when: { from: 'news' }, then: { folder: 'Receipts' } }])
    expect(localRules()[a.id]).toEqual(rules)
    await mailbox.saveFilter(a, { when: { from: 'news' }, then: { trash: true, folder: 'Receipts' } }, rules[0].id)
    expect(localRules()[a.id]).toEqual([{ id: rules[0].id, when: { from: 'news' }, then: { trash: true } }])
    expect((await mailbox.deleteFilter(a, rules[0].id)).rules).toEqual([])
  })
})

describe('the filters blocked senders share', () => {
  function outlook(rules = []) {
    routes['GET me/mailFolders/inbox'] = { id: 'in' }
    routes['GET me/mailFolders/junkemail'] = { id: 'junk' }
    routes['GET me/mailFolders/archive'] = { id: 'ar' }
    routes['GET me/mailFolders'] = { value: [] }
    routes['GET me/mailFolders/inbox/messageRules'] = () => ({ value: rules })
    routes['POST me/mailFolders/inbox/messageRules'] = (body) => {
      const made = { ...body, id: `r${rules.length + 1}` }
      rules.push(made)
      return made
    }
    for (const id of ['r1', 'r2']) {
      routes[`PATCH me/mailFolders/inbox/messageRules/${id}`] = (body) => (Object.assign(rules.find((r) => r.id === id), body), {})
      routes[`DELETE me/mailFolders/inbox/messageRules/${id}`] = () => (rules.splice(rules.findIndex((r) => r.id === id), 1), null)
    }
    return rules
  }
  const writes = () => calls.filter((c) => !c.key.startsWith('GET')).map((c) => c.key)

  it('are one Outlook rule, “Blocked in Dispatch”', async () => {
    const a = account('microsoft', 'me@company.com')
    const rules = outlook([{ id: 'r1', displayName: 'Mine', conditions: { senderContains: ['news'] }, actions: { markAsRead: true } }])
    const made = await mailbox.setBlocked(a, ['spam@b.example', 'spam@a.example'])
    expect(made).toEqual([{ id: 'r2', senders: ['spam@a.example', 'spam@b.example'] }])
    expect(rules[1]).toMatchObject({
      displayName: 'Blocked in Dispatch',
      conditions: { fromAddresses: [{ emailAddress: { address: 'spam@a.example' } }, { emailAddress: { address: 'spam@b.example' } }] },
      actions: { moveToFolder: 'junk', markAsRead: true },
    })
    updateSettings({ blockFilters: { [a.id]: made } })
    expect((await mailbox.filters(a)).rules).toEqual([{ id: 'r1', when: { from: 'news' }, then: { read: true } }])
    expect((await mailbox.filters(a)).foreign).toEqual([])

    calls = []
    expect(await mailbox.setBlocked(a, ['spam@a.example', 'spam@b.example'], made)).toEqual(made)
    expect(writes()).toEqual([])
    expect(await mailbox.setBlocked(a, ['spam@a.example'], made)).toEqual([{ id: 'r2', senders: ['spam@a.example'] }])
    expect(writes()).toEqual(['PATCH me/mailFolders/inbox/messageRules/r2'])
    expect(await mailbox.setBlocked(a, [], [{ id: 'r2', senders: ['spam@a.example'] }])).toEqual([])
    expect(rules.map((r) => r.id)).toEqual(['r1'])
  })

  it('make one deleted in Outlook again', async () => {
    const a = account('microsoft', 'me@company.com')
    const rules = outlook()
    expect(await mailbox.setBlocked(a, ['spam@a.example'], [{ id: 'gone', senders: ['spam@a.example'] }])).toEqual([{ id: 'r1', senders: ['spam@a.example'] }])
    expect(rules).toHaveLength(1)
  })

  it('send blocked mail to Deleted Items in a mailbox without Junk', async () => {
    const a = account('microsoft', 'me@company.com')
    const rules = outlook()
    delete routes['GET me/mailFolders/junkemail']
    await mailbox.setBlocked(a, ['spam@a.example'])
    expect(rules[0].actions).toEqual({ markAsRead: true, delete: true })
  })

  it('are Gmail filters for one sender OR another', async () => {
    const a = account('google', 'me@gmail.com')
    const made = []
    let n = 0
    routes['GET labels'] = { labels: [] }
    routes['GET settings/filters'] = () => ({ filter: made })
    routes['POST settings/filters'] = (body) => {
      const filter = { ...body, id: `f${++n}` }
      made.push(filter)
      return filter
    }
    for (const id of ['f1', 'f2']) routes[`DELETE settings/filters/${id}`] = () => (made.splice(made.findIndex((f) => f.id === id), 1), null)
    const many = Array.from({ length: 51 }, (_, i) => `s${String(i).padStart(2, '0')}@spam.example`)
    const kept = await mailbox.setBlocked(a, many)
    expect(kept.map((f) => [f.id, f.senders.length])).toEqual([['f1', 50], ['f2', 1]])
    expect(made[0].criteria.from).toBe(many.slice(0, 50).join(' OR '))
    expect(made[0].action).toEqual({ addLabelIds: ['TRASH'], removeLabelIds: ['INBOX', 'UNREAD'] })
    const fewer = await mailbox.setBlocked(a, many.slice(1), kept)
    expect(fewer.map((f) => [f.id, f.senders.length])).toEqual([['f3', 50]])
    expect(made.map((f) => f.id)).toEqual(['f3'])
  })

  it('come first among Dispatch’s own filters and Sieve’s', async () => {
    const a = account('password', 'me@example.com')
    await mailbox.saveFilter(a, { when: { from: 'spam' }, then: { folder: 'Receipts' } })
    const [{ id }] = await mailbox.setBlocked(a, ['spam@a.example', 'spam@b.example'])
    expect(localRules()[a.id].map((r) => r.id)[0]).toBe(id)
    expect(localRules()[a.id][0]).toEqual({ id, when: { senders: ['spam@a.example', 'spam@b.example'] }, then: { spam: true, read: true } })
    const { matches } = await import('./rules.ts')
    expect(matches(localRules()[a.id][0], { from: { address: 'Spam@B.example' } })).toBe(true)
    expect(matches(localRules()[a.id][0], { from: { address: 'other@b.example' } })).toBe(false)
    const script = (paths) => mailbox.sieveScript({ rules: localRules()[a.id] }, { extensions: ['fileinto', 'imap4flags'], paths })
    expect(script({ trash: 'Trash', spam: 'Junk' })).toContain('if allof (address :all :is "from" ["spam@a.example", "spam@b.example"]) {\n  fileinto "Junk";\n}')
    expect(script({ trash: 'Trash' })).toContain('fileinto "Trash";')
  })
})

describe('folder colors', () => {
  it('are Gmail’s label colors, set in Gmail', async () => {
    routes['GET labels'] = { labels: [{ id: 'Label_1', name: 'Receipts', type: 'user', color: { backgroundColor: '#16a766' } }, { id: 'INBOX', name: 'INBOX', type: 'system' }] }
    routes['PATCH labels/Label_1'] = {}
    const a = account('google', 'me@gmail.com')
    expect(await folderPaths.folderColors(a)).toEqual({ Receipts: '#16a766' })
    await folderPaths.setFolderColor(a, 'Receipts', '#fad165')
    expect(calls.find((c) => c.key === 'PATCH labels/Label_1').body).toEqual({ color: { backgroundColor: '#fad165', textColor: '#000000' } })
    await expect(folderPaths.setFolderColor(a, 'INBOX', '#fad165')).rejects.toThrow('Only labels of your own')
  })

  it('are taken off a Gmail label with no color at all', async () => {
    routes['GET labels'] = { labels: [{ id: 'Label_1', name: 'Receipts', type: 'user', color: { backgroundColor: '#16a766', textColor: '#ffffff' } }] }
    routes['PATCH labels/Label_1'] = {}
    await folderPaths.setFolderColor(account('google', 'me@gmail.com'), 'Receipts', null)
    expect(calls.find((c) => c.key === 'PATCH labels/Label_1').body).toEqual({ color: null })
  })

  it('are kept in Dispatch for other hosts', async () => {
    const a = account('password', 'me@example.com')
    await folderPaths.setFolderColor(a, 'Receipts', '#4a86e8')
    expect(await folderPaths.folderColors(a)).toEqual({ Receipts: '#4a86e8' })
    await folderPaths.setFolderColor(a, 'Receipts', null)
    expect(storedSetting('folderColors')).toEqual({ [a.id]: {} })
    await expect(folderPaths.setFolderColor(a, 'Receipts', '#123456')).rejects.toThrow('not one of the colors')
  })
})

describe('folders renamed or deleted', () => {
  it('keep their colors, place, folding, favorites and filters until deleted', async () => {
    const a = account('password', 'me@example.com')
    const other = account('password', 'you@example.com')
    await folderPaths.setFolderColor(a, 'Work/Projects', '#4a86e8')
    await folderPaths.setFolderColor(a, 'Receipts', '#16a766')
    await folderPaths.setFolderColor(other, 'Work/Projects', '#fad165')
    const folded = [other.id, `${a.id}:Work`, `${a.id}:Receipts`, `${other.id}:Work`, 'feeds:folder:Work']
    const favorites = [{ account: a.id, folder: 'Work/Projects' }, { account: a.id, folder: 'Receipts' }, { account: other.id, folder: 'Work' }, { search: 'x' }, { role: 'sent' }]
    updateSettings({ sidebar: { hidden: false, collapsed: folded, folders: { [a.id]: ['Receipts', 'Work', 'Work/Projects'] }, favorites } })
    const { rules } = await mailbox.saveFilter(a, { when: { from: 'boss' }, then: { folder: 'Work/Projects' } })
    vi.mocked(folders.listFolders).mockResolvedValueOnce([{ path: 'Job/Projects', role: null }])
    await folderPaths.foldersChanged(a, [
      { from: 'Work', to: 'Job' },
      { from: 'Work/Projects', to: 'Job/Projects' },
    ])
    expect(await folderPaths.folderColors(a)).toEqual({ 'Job/Projects': '#4a86e8', Receipts: '#16a766' })
    expect(await folderPaths.folderColors(other)).toEqual({ 'Work/Projects': '#fad165' })
    expect(settings().sidebar).toEqual({
      hidden: false,
      collapsed: [other.id, `${a.id}:Job`, `${a.id}:Receipts`, `${other.id}:Work`, 'feeds:folder:Work'],
      folders: { [a.id]: ['Receipts', 'Job', 'Job/Projects'] },
      favorites: [{ account: a.id, folder: 'Job/Projects' }, ...favorites.slice(1)],
      order: {},
    })
    expect(localRules()[a.id]).toEqual([{ id: rules[0].id, when: { from: 'boss' }, then: { folder: 'Job/Projects' } }])
    await folderPaths.foldersChanged(a, [{ from: 'Receipts', to: null }])
    expect(await folderPaths.folderColors(a)).toEqual({ 'Job/Projects': '#4a86e8' })
    expect(settings().sidebar.folders[a.id]).toEqual(['Job', 'Job/Projects'])
    expect(settings().sidebar.collapsed).toEqual([other.id, `${a.id}:Job`, `${other.id}:Work`, 'feeds:folder:Work'])
    expect(settings().sidebar.favorites).toEqual([{ account: a.id, folder: 'Job/Projects' }, ...favorites.slice(2)])
  })

  it('keep the filters Dispatch runs for a Microsoft shared mailbox', async () => {
    const shared = account('microsoft', 'team@company.com', { via: 'me@company.com' })
    const { rules } = await mailbox.saveFilter(shared, { when: { from: 'boss' }, then: { folder: 'Receipts' } })
    vi.mocked(folders.listFolders).mockResolvedValueOnce([{ path: 'Bills', role: null }])
    await folderPaths.foldersChanged(shared, [{ from: 'Receipts', to: 'Bills' }])
    expect(localRules()[shared.id]).toEqual([{ id: rules[0].id, when: { from: 'boss' }, then: { folder: 'Bills' } }])
  })

  it('leave Gmail’s label colors to Gmail', async () => {
    const a = account('google', 'me@gmail.com')
    routes['GET labels'] = { labels: [{ id: 'Label_1', name: 'Job', type: 'user', color: { backgroundColor: '#16a766' } }] }
    await folderPaths.foldersChanged(a, [{ from: 'Work', to: 'Job' }])
    expect(await folderPaths.folderColors(a)).toEqual({ Job: '#16a766' })
    expect(storedSetting('folderColors')).toBeUndefined()
  })
})
