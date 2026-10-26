// The backend's mail: folders and messages, folders of the user's own, a message, and drafts.
import { mail, smtp, schedule, token, base, port, move, close, api, events, account, summary, mocks, settled, draftAt } from '../test/backend.js'
import { join } from 'node:path'
import { simpleParser } from 'mailparser'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settings } from './accounts/accounts.js'
import * as tasks from './tasks/tasks.js'

describe('folders and messages', () => {
  it('lists each account’s folders, and the error of one that fails beside the others', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.folders.mockImplementation(async (a) => {
      if (a.id === two.id) throw new Error('Login failed')
      return [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }]
    })
    expect((await api('folders')).body).toEqual([
      { accountId: one.id, folders: [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }] },
      { accountId: two.id, email: 'two@example.com', error: 'Login failed' },
    ])
  })

  it('merges every inbox, newest first, woken mail by when it woke', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.page.mockImplementation(async (a) =>
      a.id === one.id
        ? { messages: [summary(one.id, 5, '2026-10-02T10:00:00.000Z'), summary(one.id, 6, '2026-10-04T10:00:00.000Z')], next: 3 }
        : { messages: [summary(two.id, 1, '2026-09-01T10:00:00.000Z', '2026-10-05T10:00:00.000Z'), summary(two.id, 9, '2026-10-02T10:00:00.000Z')], next: null },
    )
    const { body } = await api('messages')
    expect(body.messages.map((m) => m.id)).toEqual([`${two.id}:INBOX:1`, `${one.id}:INBOX:6`, `${two.id}:INBOX:9`, `${one.id}:INBOX:5`])
    expect(body.cursor).toEqual({ [one.id]: 3 })
    expect(body.errors).toEqual([])
    expect(mail.page.mock.calls.map(([a, path, end]) => [a.id, path, end])).toEqual([
      [one.id, 'INBOX', undefined],
      [two.id, 'INBOX', undefined],
    ])
  })

  it('leaves out what the user snoozed for themselves alone until it wakes, but a search finds it, and undoing calls it off', async () => {
    const one = account('one@example.com')
    mail.page.mockImplementation(async () => ({ messages: [summary(one.id, 5, '2026-10-02T10:00:00.000Z'), summary(one.id, 6, '2026-10-04T10:00:00.000Z')], next: null }))
    mocks.schedule.snoozedHere.mockReturnValue((m) => m.uid === 6)
    expect((await api('messages')).body.messages.map((m) => m.uid)).toEqual([5])
    mail.search.mockResolvedValue([summary(one.id, 6, '2026-10-04T10:00:00.000Z')])
    expect((await api('messages?q=lunch')).body.messages.map((m) => m.uid)).toEqual([6])
    const { body } = await api('restore', { moves: [{ accountId: one.id, from: 'INBOX', to: 'INBOX', messages: [{ was: 6, uid: 6, messageId: null }], here: 'here-1' }] })
    expect(mocks.schedule.unsnoozeHere).toHaveBeenCalledWith('here-1')
    expect(body.restored).toEqual([{ accountId: one.id, folder: 'INBOX', was: 6, uid: 6 }])
    expect(mail.restore).not.toHaveBeenCalled()
  })

  it('leaves out what the user snoozed for themselves alone from all a view has, as the list does, but not from all a search finds', async () => {
    const one = account('one@example.com')
    mail.page.mockImplementation(async () => ({ messages: [summary(one.id, 5, '2026-10-02T10:00:00.000Z'), summary(one.id, 6, '2026-10-04T10:00:00.000Z')], next: null }))
    mocks.schedule.snoozedHere.mockReturnValue((m) => m.uid === 6)
    expect((await api('every')).body.messages.map((m) => m.uid)).toEqual([5])
    mail.search.mockResolvedValue([summary(one.id, 6, '2026-10-04T10:00:00.000Z')])
    expect((await api('every?q=lunch')).body.messages.map((m) => m.uid)).toEqual([6])
  })

  it('shows one account’s folder', async () => {
    const one = account('one@example.com')
    account('two@example.com')
    await api(`messages?account=${one.id}&folder=Archive`)
    expect(mail.page.mock.calls.map(([a, path]) => [a.id, path])).toEqual([[one.id, 'Archive']])
  })

  it('shows one account’s Starred and Snoozed, where it has no such folder: its starred mail, and nothing', async () => {
    const one = account('one@example.com')
    account('two@example.com')
    mail.search.mockResolvedValue([summary(one.id, 4, '2026-10-01T00:00:00.000Z')])
    const starred = await api(`messages?account=${one.id}&role=starred`)
    expect(starred.status).toBe(200)
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([[one.id, 'INBOX', 'is:starred']])
    expect(starred.body.messages.map((m) => m.id)).toEqual([`${one.id}:INBOX:4`])
    // Searched in it, the words go with is:starred.
    await api(`messages?account=${one.id}&role=starred&q=lunch`)
    expect(mail.search.mock.calls.at(-1)[2]).toBe('lunch is:starred')
    // Snoozed is made by the first snooze: until then it is empty, not the inbox.
    const snoozed = await api(`messages?account=${one.id}&role=snoozed`)
    expect(snoozed.status).toBe(200)
    expect(snoozed.body.messages).toEqual([])
    expect(mail.page).not.toHaveBeenCalled()
  })

  it('shows one account’s folder with a role, where it has one', async () => {
    const one = account('one@example.com')
    mail.folderFor.mockImplementation(async (a, role) => ({ starred: '[Gmail]/Starred', trash: 'Trash' })[role] ?? null)
    await api(`messages?account=${one.id}&role=starred`)
    expect(mail.page.mock.calls.map(([a, path]) => [a.id, path])).toEqual([[one.id, '[Gmail]/Starred']])
    expect(mail.search).not.toHaveBeenCalled()
  })

  it('shows every account’s Starred together: Gmail’s folder, and the others’ starred mail', async () => {
    const gmail = account('me@gmail.com', { kind: 'google' })
    const other = account('two@example.com')
    mail.folderFor.mockImplementation(async (a, role) => (a.id === gmail.id && role === 'starred' ? '[Gmail]/Starred' : null))
    mail.search.mockResolvedValue([summary(other.id, 4, '2026-10-01T00:00:00.000Z')])
    const starred = await api('messages?role=starred')
    expect(mail.page.mock.calls.map(([a, path]) => [a.id, path])).toEqual([[gmail.id, '[Gmail]/Starred']])
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([[other.id, 'INBOX', 'is:starred']])
    expect(starred.body.messages.map((m) => m.id)).toContain(`${other.id}:INBOX:4`)
  })

  it('loads the next page only for the accounts the cursor names', async () => {
    account('one@example.com')
    const two = account('two@example.com')
    mail.page.mockResolvedValue({ messages: [], next: null })
    const { body } = await api(`messages?cursor=${encodeURIComponent(JSON.stringify({ [two.id]: 40 }))}`)
    expect(mail.page.mock.calls.map(([a, path, end]) => [a.id, path, end])).toEqual([[two.id, 'INBOX', 40]])
    expect(body.cursor).toBeNull()
  })

  it('searches every account, with no further pages', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.search.mockImplementation(async (a) => [summary(a.id, 1, a.id === one.id ? '2026-10-01T00:00:00.000Z' : '2026-10-02T00:00:00.000Z')])
    const { body } = await api('messages?q=lunch')
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([
      [one.id, 'INBOX', 'lunch'],
      [two.id, 'INBOX', 'lunch'],
    ])
    expect(mail.page).not.toHaveBeenCalled()
    expect(body.messages.map((m) => m.accountId)).toEqual([two.id, one.id])
    expect(body.cursor).toBeNull()
  })

  it('hands over every message of a view, page after page, not the first page alone', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.page.mockImplementation(async (a, path, end) =>
      a.id === two.id
        ? { messages: [summary(two.id, 1, '2026-10-03T10:00:00.000Z')], next: null }
        : end == null
          ? { messages: [summary(one.id, 6, '2026-10-04T10:00:00.000Z')], next: 5 }
          : { messages: [summary(one.id, 5, '2026-10-02T10:00:00.000Z')], next: null },
    )
    const { body } = await api('every')
    expect(body.messages.map((m) => m.id)).toEqual([`${one.id}:INBOX:6`, `${two.id}:INBOX:1`, `${one.id}:INBOX:5`])
    expect(body.more).toBeUndefined()
    expect(mail.page.mock.calls.map(([a, path, end, , size]) => [a.id, path, end, size])).toEqual([
      [one.id, 'INBOX', undefined, 10000],
      [two.id, 'INBOX', undefined, 10000],
      [one.id, 'INBOX', 5, 10000],
    ])
  })

  it('hands over all a search finds, not the first fifty', async () => {
    const one = account('one@example.com')
    mail.search.mockImplementation(async (a, path, q, own, most) => Array.from({ length: Math.min(most ?? 50, 120) }, (_, i) => summary(a.id, i + 1, '2026-10-01T00:00:00.000Z')))
    expect((await api('messages?q=lunch')).body.messages).toHaveLength(50)
    const { body } = await api(`every?account=${one.id}&q=lunch`)
    expect(body.messages).toHaveLength(120)
    expect(mail.search.mock.calls.at(-1).slice(2)).toEqual(['lunch', [], 10000])
  })

  it('lists a split of the inbox as its search there, until the inbox is all in the copy', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    await api('settings', { searches: [{ id: 's1', name: 'Team', query: 'from:team.example', split: true, account: one.id }] })
    mail.search.mockResolvedValue([])
    mail.page.mockResolvedValue({ messages: [], next: null })
    await api('messages?split=s1')
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([[one.id, 'INBOX', 'from:team.example in:inbox']])
    // The other account has no such split, and the inbox's own list is all of the inbox.
    await api('messages')
    expect(mail.page.mock.calls.map(([a]) => a.id)).toEqual([one.id, two.id])
  })

  it('lists a split by has:task as search finds it, by the mail tasks were made from', async () => {
    const one = account('one@example.com')
    tasks.close()
    await api('tasks', { list: 'local', title: 'Reply', mail: { messageId: '<q4@acme.de>', accountId: one.id, subject: 'Q4', from: 'Anna', date: '2026-10-20T14:42:00.000Z' } })
    await api('settings', { searches: [{ id: 's1', name: 'Tasks', query: 'has:task', split: true }] })
    mail.search.mockResolvedValue([])
    await api('messages?split=s1')
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([[one.id, 'INBOX', 'rfc822msgid:q4@acme.de in:inbox']])
  })

  it('lists an account’s error and still shows the others’ mail', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.page.mockImplementation(async (a) => {
      if (a.id === one.id) throw new Error('Connection lost')
      return { messages: [summary(two.id, 1, '2026-10-01T00:00:00.000Z')], next: null }
    })
    const { body } = await api('messages')
    expect(body.messages).toHaveLength(1)
    expect(body.errors).toEqual([{ accountId: one.id, email: 'one@example.com', error: 'Connection lost' }])
  })

  it('says when the account asked for is gone', async () => {
    const { status, body } = await api('messages?account=missing')
    expect(status).toBe(500)
    expect(body.error).toBe('That account no longer exists.')
  })

  it('says no conversation’s size without the copy on this Mac, rather than ask the server for each', async () => {
    const one = account('one@example.com')
    expect((await api('sizes', { conversations: [{ key: 'k', accountId: one.id, folder: 'INBOX', ids: ['<1@x>'] }] })).body).toEqual({ sizes: {} })
    expect(mail.conversation).not.toHaveBeenCalled()
  })

  it('looks up a conversation by its IDs or thread', async () => {
    const one = account('one@example.com')
    mail.conversation.mockResolvedValue([summary(one.id, 1, '2026-10-01T00:00:00.000Z')])
    const { body } = await api('conversation', { accountId: one.id, folder: 'INBOX', threadId: 'T1' })
    expect(body).toHaveLength(1)
    expect(mail.conversation).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', { threadId: 'T1', ids: [] })
    await api('conversation', { accountId: one.id, folder: 'INBOX', ids: ['<1@x>'] })
    expect(mail.conversation).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', { threadId: undefined, ids: ['<1@x>'] })
  })
})

describe('folders of the user’s own', () => {
  const gmailOf = (email) => account(email, { kind: 'google', imap: { host: 'imap.gmail.com', port: 993 } })

  const folder = (path) => ({ path, name: path.split('/').at(-1), role: null, parent: path.split('/').slice(0, -1).join('/') || null })

  it('makes one in a folder, at once, and at the server behind', async () => {
    const one = account('one@example.com')
    mail.folders.mockResolvedValue([folder('Clients')])
    const stream = await events()
    expect((await api('folders', { accountId: one.id, name: 'Acme', parent: 'Clients' })).body).toEqual({ path: 'Clients/Acme' })
    let event
    do event = await stream.next()
    while (event.type !== 'folders')
    expect(event).toEqual({ type: 'folders', accountId: one.id })
    stream.close()
    await settled()
    expect(mail.makeFolderOnServer).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Clients/Acme')
  })

  it('renames one, and the sidebar keeps its place', async () => {
    const one = gmailOf('one@gmail.com')
    await api('settings', { sidebar: { folders: { [one.id]: ['Work', 'Work/Projects', 'Receipts'] } } })
    mail.renamedFolder.mockReturnValue({ path: 'Job', name: 'Job', parent: null, moved: [{ from: 'Work', to: 'Job' }, { from: 'Work/Projects', to: 'Job/Projects' }] })
    expect((await api('folders/rename', { accountId: one.id, path: 'Work', name: 'Job' })).body).toMatchObject({ path: 'Job' })
    expect(mail.renamedFolder).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), expect.anything(), 'Work', { name: 'Job', parent: undefined })
    expect(settings().sidebar.folders[one.id]).toEqual(['Job', 'Job/Projects', 'Receipts'])
    await settled()
    expect(mail.renameFolderOnServer).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Work', 'Job')
  })

  it('clears Trash, counting it first, and nothing but Trash', async () => {
    const one = gmailOf('one@gmail.com')
    mail.folderSize.mockResolvedValue({ folders: 1, messages: 3 })
    expect((await api(`folders/size?account=${one.id}&path=Trash`)).body).toEqual({ folders: 1, messages: 3 })
    expect(mail.folderSize).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'Trash', { own: false })
    expect((await api('folders/empty', { accountId: one.id, path: 'Trash' })).status).toBe(200)
    const refused = await api('folders/empty', { accountId: one.id, path: 'INBOX' })
    expect(refused.body.error).toBe('Only Trash can be cleared.')
    await settled()
    expect(mail.emptyFolder).toHaveBeenCalledTimes(1)
    expect(mail.emptyFolder).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Trash')
  })

  it('clears Trash after what waits for the account before it, so that nothing on its way out goes with it', async () => {
    const one = gmailOf('one@gmail.com')
    const { saveOutbox } = await import('./accounts/accounts.js')
    saveOutbox([{ id: 'w1', at: new Date().toISOString(), kind: 'flag', accountId: one.id, folder: 'Trash', uids: [5], flag: '\\Seen', value: true }])
    expect((await api('folders/empty', { accountId: one.id, path: 'Trash' })).status).toBe(200)
    await settled()
    expect(mail.setFlag).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Trash', [5], '\\Seen', true)
    expect(mail.setFlag.mock.invocationCallOrder[0]).toBeLessThan(mail.emptyFolder.mock.invocationCallOrder[0])
  })

  it('says what deleting one takes, deletes it, and says why it would not', async () => {
    const one = gmailOf('one@gmail.com')
    mail.folderSize.mockResolvedValue({ folders: 2, messages: 12 })
    expect((await api(`folders/size?account=${one.id}&path=Work`)).body).toEqual({ folders: 2, messages: 12 })
    expect(mail.folderSize).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'Work', { own: true })
    mail.doomedFolders.mockReturnValue(['Work/Projects', 'Work'])
    expect((await api('folders/delete', { accountId: one.id, path: 'Work' })).body).toEqual({ deleted: ['Work/Projects', 'Work'] })
    mail.doomedFolders.mockImplementation(() => {
      throw new Error('Trash is one of the folders mail goes to by itself, so it stays as it is.')
    })
    const refused = await api('folders/delete', { accountId: one.id, path: 'Trash' })
    expect(refused.status).toBe(500)
    expect(refused.body.error).toMatch('Trash is one of the folders')
    await settled()
    expect(mail.deleteFoldersOnServer).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), ['Work/Projects', 'Work'])
  })

  it('sets a Gmail label’s color at once, and in Gmail behind', async () => {
    const one = gmailOf('one@gmail.com')
    mail.folders.mockResolvedValue([folder('Work')])
    let answer
    mail.reconnect.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    expect((await api('folders/color', { accountId: one.id, path: 'Work', color: '#fb4c2f' })).status).toBe(200)
    const listed = (await api('folders')).body.find((a) => a.accountId === one.id)
    expect(listed.folders).toEqual([{ ...folder('Work'), color: '#fb4c2f' }])
    expect((await api('folders/color', { accountId: one.id, path: 'Work', color: '#123456' })).status).toBe(500)
    answer()
  })
})

describe('a message', () => {
  const report = [
    'From: Anna Schmidt <anna@example.com>',
    'Reply-To: The List <list@example.com>',
    'To: Me <me@example.com>, Ben <ben@example.com>',
    'Cc: Carla <carla@example.com>',
    'Subject: Report',
    'Date: Thu, 01 Oct 2026 10:00:00 +0000',
    'Message-ID: <3@x>',
    'References: <1@x> <2@x>',
    'List-Unsubscribe: <https://example.com/unsubscribe>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mixed"',
    '',
    '--mixed',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'The report.',
    '--mixed',
    'Content-Type: application/pdf',
    'Content-Disposition: attachment; filename="report.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from('%PDF-1.4').toString('base64'),
    '--mixed',
    'Content-Type: application/octet-stream',
    'Content-Disposition: attachment',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from([0, 1, 2]).toString('base64'),
    '--mixed--',
    '',
  ].join('\r\n')

  const newsletter = [
    'From: news@shop.example',
    'To: me@example.com',
    'Subject: News',
    'Message-ID: <n@x>',
    'References: <only@x>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mixed"',
    '',
    '--mixed',
    'Content-Type: multipart/related; boundary="related"',
    '',
    '--related',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Hello <img src="cid:logo@x"></p>',
    '--related',
    'Content-Type: image/png',
    'Content-ID: <logo@x>',
    'Content-Disposition: inline; filename="logo.png"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from('png').toString('base64'),
    '--related--',
    '--mixed',
    'Content-Type: text/csv; name="prices.csv"',
    'Content-Disposition: attachment; filename="prices.csv"',
    '',
    'item,price',
    '--mixed--',
    '',
  ].join('\r\n')

  let one
  beforeEach(() => {
    one = account('me@example.com')
  })

  it('reads a message for the reader', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const { body } = await api(`message?account=${one.id}&folder=INBOX&uid=7`)
    expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', '7', { peek: false })
    expect(body).toEqual({
      subject: 'Report',
      from: { address: 'anna@example.com', name: 'Anna Schmidt' },
      replyTo: [{ address: 'list@example.com', name: 'The List' }],
      to: [
        { address: 'me@example.com', name: 'Me' },
        { address: 'ben@example.com', name: 'Ben' },
      ],
      cc: [{ address: 'carla@example.com', name: 'Carla' }],
      bcc: [],
      date: '2026-10-01T10:00:00.000Z',
      messageId: '<3@x>',
      references: ['<1@x>', '<2@x>'],
      html: null,
      text: 'The report.',
      unsubscribe: true,
      attachments: [
        { index: 0, filename: 'report.pdf', contentType: 'application/pdf', size: 8 },
        { index: 1, filename: 'attachment-2', contentType: 'application/octet-stream', size: 3 },
      ],
    })
  })

  it('says why a message may not be from whom it says', async () => {
    const phish = ['From: "PayPal Support" <x@random.ru>', 'To: me@example.com', 'Reply-To: help@paypal-help.example', 'Subject: Your account', '', 'Log in.'].join('\r\n')
    mail.message.mockResolvedValue(await simpleParser(phish))
    const { body } = await api(`message?account=${one.id}&folder=INBOX&uid=8`)
    expect(body.hints).toEqual(["This says it's from PayPal, but it was sent from random.ru.", 'Replies would go to help@paypal-help.example, not to random.ru.'])
  })

  it('reads a message ahead of its opening without marking it read', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const { body } = await api(`message?account=${one.id}&folder=INBOX&uid=7&peek=1`)
    expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', '7', { peek: true })
    expect(body.subject).toBe('Report')
  })

  it('leaves out the images HTML shows inline, keeping the other attachments’ places', async () => {
    mail.message.mockResolvedValue(await simpleParser(newsletter))
    const { body } = await api(`message?account=${one.id}&folder=INBOX&uid=1`)
    expect(body.html).toContain('data:image/png;base64,')
    expect(body.attachments).toEqual([{ index: 1, filename: 'prices.csv', contentType: 'text/csv', size: 10 }])
    expect(body.references).toEqual(['<only@x>'])
    expect(body.unsubscribe).toBe(false)
    expect(body.replyTo).toEqual([])
    expect(body.cc).toEqual([])
  })

  it('downloads an attachment by its place, the token in the address', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const response = await fetch(`${base}/api/attachment?account=${one.id}&folder=INBOX&uid=7&index=0&token=${token}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="?report\.pdf"?$/)
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('%PDF-1.4')
  })

  it('names an attachment without a name as the reader lists it', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const response = await fetch(`${base}/api/attachment?account=${one.id}&folder=INBOX&uid=7&index=1&token=${token}`)
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="?attachment-2"?$/)
    expect([...Buffer.from(await response.arrayBuffer())]).toEqual([0, 1, 2])
  })

  it('says when there is no such attachment', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const { status, body } = await api(`attachment?account=${one.id}&folder=INBOX&uid=7&index=5`)
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'No such attachment.' })
  })

  it('gives a forward the files the reader lists, with their content', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const { body } = await api(`attachments?account=${one.id}&folder=INBOX&uid=7`)
    expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', '7')
    expect(body).toEqual([
      { filename: 'report.pdf', contentType: 'application/pdf', size: 8, content: Buffer.from('%PDF-1.4').toString('base64') },
      { filename: 'attachment-2', contentType: 'application/octet-stream', size: 3, content: Buffer.from([0, 1, 2]).toString('base64') },
    ])
  })

  it('leaves the images HTML shows inline out of a forward', async () => {
    mail.message.mockResolvedValue(await simpleParser(newsletter))
    const { body } = await api(`attachments?account=${one.id}&folder=INBOX&uid=1`)
    expect(body).toEqual([{ filename: 'prices.csv', contentType: 'text/csv', size: 10, content: Buffer.from('item,price').toString('base64') }])
  })

  it('unsubscribes with the message’s list headers', async () => {
    mail.listHeaders.mockResolvedValue('List-Unsubscribe: <https://example.com/u>')
    mocks.unsubscribe.unsubscribe.mockResolvedValue({ how: 'one-click' })
    const { body } = await api('unsubscribe', { accountId: one.id, folder: 'INBOX', uid: 7 })
    expect(body).toEqual({ how: 'one-click' })
    expect(mail.listHeaders).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', 7)
    expect(mocks.unsubscribe.unsubscribe).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'List-Unsubscribe: <https://example.com/u>')
  })
})

describe('drafts', () => {
  let one
  let two
  beforeEach(() => {
    one = account('one@example.com')
    two = account('two@example.com')
  })

  // 40 MB of files, which a server that takes 50 MiB messages sends, come as 53 MB of JSON.
  const recording = { filename: 'workshop.mov', contentType: 'video/quicktime', size: 40_000_000, content: Buffer.alloc(40_000_000).toString('base64') }

  it('saves a draft whose files come to more than 50 MB of JSON', async () => {
    const { status } = await api('drafts', { accountId: one.id, to: '', text: 'The recording', attachments: [recording] })
    expect(status).toBe(200)
    expect(smtp.compose.mock.calls[0][1].attachments[0].size).toBe(40_000_000)
  })

  it('sends a message with them', async () => {
    const { status } = await api('send', { accountId: one.id, to: 'anna@example.com', text: 'The recording', attachments: [recording] })
    expect(status).toBe(200)
    expect(smtp.send).toHaveBeenCalledTimes(1)
  })

  it('opens a saved draft to write on', async () => {
    const raw = [
      'From: one@example.com',
      'To: Carla <carla@example.com>, "Weber, Jonas" <jonas@example.com>, david@example.com',
      'Cc: Ben <ben@example.com>',
      'Bcc: boss@example.com',
      'Subject: Re: Plans',
      'In-Reply-To: <1@x>',
      'References: <1@x>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Draft text',
      '',
      '--b',
      'Content-Type: text/plain',
      'Content-Disposition: attachment; filename="notes.txt"',
      '',
      'notes',
      '--b--',
      '',
    ].join('\r\n')
    mail.message.mockResolvedValue(await simpleParser(raw))
    const { body } = await api(`draft?account=${one.id}&folder=Drafts&uid=12`)
    expect(body).toEqual({
      accountId: one.id,
      to: 'Carla <carla@example.com>, "Weber, Jonas" <jonas@example.com>, david@example.com',
      cc: 'Ben <ben@example.com>',
      bcc: 'boss@example.com',
      subject: 'Re: Plans',
      text: 'Draft text',
      inReplyTo: '<1@x>',
      references: ['<1@x>'],
      attachments: [{ filename: 'notes.txt', contentType: 'text/plain', size: 5, content: Buffer.from('notes').toString('base64') }],
      saved: { accountId: one.id, folder: 'Drafts', uid: 12 },
    })
  })

  it('opens a saved draft with its Markdown, its images and the original it quotes', async () => {
    const { compose } = await vi.importActual('./mail/send.js')
    const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')
    const image = { filename: 'photo.png', contentType: 'image/png', size: 8, content: png, cid: 'photo@dispatch' }
    const quote = `<p>Anna wrote:</p><blockquote><p>Hi <b>there</b></p><img alt="logo" src="data:image/png;base64,${png}"></blockquote>`
    const draft = { accountId: one.id, to: 'anna@example.com', subject: 'Re: Hi', text: 'Look: ![photo.png](cid:photo@dispatch)', quote, attachments: [image] }
    mail.message.mockResolvedValue(await simpleParser(await compose(one, draft, { forDrafts: true })))
    const { body } = await api(`draft?account=${one.id}&folder=Drafts&uid=12`)
    expect(body.text).toBe(draft.text)
    expect(body.attachments).toEqual([image])
    // mailparser gives the quote's image back as the data: URI it was.
    expect(body.quote).toBe(quote)
  })

  it('opens a saved draft with the blank lines at the end of its text, as many as it was saved with', async () => {
    const { compose } = await vi.importActual('./mail/send.js')
    for (const text of ['Hi', 'Hi\n', 'Hi\n\n', '\n\n-- \nMe\n\n\n', '']) {
      mail.message.mockResolvedValue(await simpleParser(await compose(one, { accountId: one.id, to: 'anna@example.com', subject: 'Re: Hi', text, attachments: [] }, { forDrafts: true })))
      expect((await api(`draft?account=${one.id}&folder=Drafts&uid=12`)).body.text).toBe(text)
    }
  })

  it('opens a draft with the reminder and the choice of signing it was saved with', async () => {
    const { compose } = await vi.importActual('./mail/send.js')
    const draft = { accountId: one.id, to: 'anna@example.com', subject: 'Hi', text: 'Hello', remind: '2026-11-02T09:00:00.000Z', sign: false }
    mail.message.mockResolvedValue(await simpleParser(await compose(one, draft, { forDrafts: true })))
    expect((await api(`draft?account=${one.id}&folder=Drafts&uid=12`)).body).toMatchObject({ remind: draft.remind, sign: false })
    mail.message.mockResolvedValue(await simpleParser(await compose(one, { ...draft, remind: undefined, sign: undefined }, { forDrafts: true })))
    expect((await api(`draft?account=${one.id}&folder=Drafts&uid=12`)).body).not.toHaveProperty('sign')
  })

  it('opens a draft written from another identity as from that one', async () => {
    mail.message.mockResolvedValue(await simpleParser('From: Team <Team@example.com>\r\nTo: a@example.com\r\nSubject: Hi\r\n\r\nHello\r\n'))
    expect((await api(`draft?account=${one.id}&folder=Drafts&uid=12`)).body.from).toBe('team@example.com')
  })

  it('opens a draft written in Gmail with what was written as Markdown and the original it quotes apart', async () => {
    // As Gmail saves a reply begun in Dispatch and written on there: its plain text starts with two blank lines, is
    // wrapped, and runs the original into it unmarked; only its HTML says where the quote begins.
    const raw = [
      'From: Me <me@example.com>',
      'To: Anna <anna@example.com>',
      'Subject: Re: The flat',
      'In-Reply-To: <1@x>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/alternative; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain; charset=utf-8',
      '',
      '',
      '',
      'Good day,',
      '',
      'Thanks for handling it. As my notice said, my flatmate would like to ',
      'apply for the flat.',
      '',
      'On Oct 26, 2026, 11:03 AM, Anna <anna@example.com> wrote:',
      '',
      'We have your notice.',
      '',
      '--b',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<div dir="ltr"><div dir="auto" style="font-family:-apple-system,&#39;Helvetica Neue&#39;,Arial,sans-serif"><p>Good day,</p>',
      '<p>Thanks for <b>handling</b> it. As my notice said, my flatmate would like to apply for the flat.</p></div>',
      '<div><p>On Oct 26, 2026, 11:03 AM, Anna &lt;<a href="mailto:anna@example.com">anna@example.com</a>&gt; wrote:</p>',
      '<blockquote type="cite" style="margin:0 0 0 .8ex"><p>We have your notice.</p></blockquote></div></div>',
      '--b--',
      '',
    ].join('\r\n')
    mail.message.mockResolvedValue(await simpleParser(raw))
    const { body } = await api(`draft?account=${one.id}&folder=Drafts&uid=12`)
    expect(body.text).toBe('Good day,\n\nThanks for **handling** it. As my notice said, my flatmate would like to apply for the flat.')
    expect(body.quote).toBe(
      '<p>On Oct 26, 2026, 11:03 AM, Anna &lt;<a href="mailto:anna@example.com">anna@example.com</a>&gt; wrote:</p>\n<blockquote type="cite" style="margin:0 0 0 .8ex"><p>We have your notice.</p></blockquote>',
    )
  })

  it('opens a draft written in Gmail without a quote from its HTML, unwrapped', async () => {
    const raw = 'From: Me <me@example.com>\r\nTo: a@example.com\r\nSubject: Hi\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nA long line that Gmail\r\nwrapped.\r\n--b\r\nContent-Type: text/html\r\n\r\n<div dir="ltr">A long line that Gmail wrapped.</div>\r\n--b--\r\n'
    mail.message.mockResolvedValue(await simpleParser(raw))
    const { body } = await api(`draft?account=${one.id}&folder=Drafts&uid=12`)
    expect(body.text).toBe('A long line that Gmail wrapped.')
    expect(body).not.toHaveProperty('quote')
  })

  it('saves a draft with its Bcc, in place of the version before', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 13 })
    const draft = { accountId: one.id, to: 'a@example.com', bcc: 'b@example.com', subject: 'Hi', text: 'Hello', attachments: [] }
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const { body } = await api('drafts', { ...draft, saved })
    expect(body).toEqual({ accountId: one.id, folder: 'Drafts', uid: 13 })
    expect(smtp.compose).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draft, { forDrafts: true })
    expect(mail.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), Buffer.from('raw message'), saved)
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('saves a first draft as new', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 1 })
    await api('drafts', { accountId: one.id, to: '', text: 'Hello', attachments: [] })
    expect(mail.saveDraft.mock.calls[0][2]).toBeNull()
  })

  it('saves each version of a draft with the same Message-ID, for a save to find the copies earlier ones left', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 1 })
    const draft = { accountId: one.id, kept: 'k9', to: '', text: 'Hello', attachments: [] }
    await api('drafts', draft)
    await api('drafts', { ...draft, text: 'Hello again' })
    const ids = smtp.compose.mock.calls.map((call) => call[1].messageId)
    expect(ids).toEqual(['<draft.k9@example.com>', '<draft.k9@example.com>'])
  })

  it('tells the windows a draft was saved, for Drafts to count it at once', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 1 })
    const stream = await events()
    await api('drafts', { accountId: one.id, to: '', text: 'Hello', attachments: [] })
    let event
    do event = await stream.next()
    while (event.type !== 'mail')
    expect(event).toEqual({ type: 'mail', accountId: one.id })
    stream.close()
  })

  it('moves a draft to the account its From line now names', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 1 })
    mail.discardDraft.mockRejectedValue(new Error('gone already'))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const { status, body } = await api('drafts', { accountId: two.id, text: 'Hello', attachments: [], saved })
    expect(status).toBe(200)
    expect(body).toEqual({ accountId: two.id, folder: 'Drafts', uid: 1 })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
    expect(mail.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ id: two.id }), expect.any(Buffer), null)
  })

  it('keeps the old account’s copy of a moved draft when the new account would not save it', async () => {
    mail.saveDraft.mockRejectedValue(new Error('two@example.com has no Drafts folder.'))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const { status } = await api('drafts', { accountId: two.id, text: 'Hello', attachments: [], saved })
    expect(status).toBe(500)
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('deletes drafts for good, not to Trash, and Undo saves them to Drafts again as they were', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    // A draft from another app may have 8-bit text in a charset of its own, which must come back byte for byte.
    const original = Buffer.from('Subject: Hi\r\nContent-Type: text/plain; charset=iso-8859-1\r\n\r\nGr\xfc\xdfe\r\n', 'latin1')
    mail.original.mockResolvedValue(original)
    const { body } = await api('drafts/delete', { items: [saved] })
    // The copy kept it not as it came, so it is read at the server just before it goes.
    await settled()
    expect(mail.original).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Drafts', 12)
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
    expect(mail.original.mock.invocationCallOrder[0]).toBeLessThan(mail.discardDraft.mock.invocationCallOrder[0])
    expect(mail.move).not.toHaveBeenCalled()
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 30 })
    expect((await api('drafts/undelete', { undo: body.undo })).body).toEqual({ restored: [{ accountId: one.id, folder: 'Drafts', uid: 30 }] })
    expect(mail.saveDraft.mock.calls.at(-1)[1].equals(original)).toBe(true)
    // Once.
    expect((await api('drafts/undelete', { undo: body.undo })).status).toBe(404)
  })

  it('tells the windows a draft was deleted, for Drafts to count it gone', async () => {
    const stream = await events()
    await api('drafts/delete', { items: [{ accountId: one.id, folder: 'Drafts', uid: 12 }] })
    let event
    do event = await stream.next()
    while (event.type !== 'mail')
    expect(event).toEqual({ type: 'mail', accountId: one.id })
    stream.close()
  })

  it('undoes deleting a draft that waits for its server by calling it off', async () => {
    let answer
    mail.reconnect.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { body } = await api('drafts/delete', { items: [{ accountId: one.id, folder: 'Drafts', uid: 12 }] })
    expect((await api('drafts/undelete', { undo: body.undo })).body).toEqual({ restored: [] })
    answer()
    await settled()
    expect(mail.discardDraft).not.toHaveBeenCalled()
    expect(mail.saveDraft).not.toHaveBeenCalled()
  })

  it('deletes a draft it can’t read first all the same, which Undo can’t bring back', async () => {
    mail.original.mockRejectedValueOnce(new Error('No such message'))
    const { body } = await api('drafts/delete', { items: [{ accountId: one.id, folder: 'Drafts', uid: 12 }] })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalled()
    expect((await api('drafts/undelete', { undo: body.undo })).body).toEqual({ restored: [] })
    expect(mail.saveDraft).not.toHaveBeenCalled()
  })

  it('discards a draft', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    expect((await api('drafts/discard', saved)).body).toEqual({})
    await vi.waitFor(() => expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved)))
  })

  // A draft's window closes at once, and leaves what it was saving to finish here: each save of a draft, known by the ID
  // it is kept by, goes in place of the copy the one before made, and what is done with it last takes the newest copy.
  const saving = () => {
    let finish = () => {}
    mail.saveDraft.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    return (uid) => finish({ folder: 'Drafts', uid })
  }

  it('saves a draft in place of the copy the save before it is still making', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const draft = { accountId: one.id, kept: 'k1', to: '', text: 'Hello', attachments: [] }
    const finish = saving()
    const first = api('drafts', { ...draft, saved })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    mail.saveDraft.mockResolvedValueOnce({ folder: 'Drafts', uid: 14 })
    const second = api('drafts', { ...draft, text: 'Hello again', saved })
    await new Promise((r) => setTimeout(r, 50))
    expect(mail.saveDraft).toHaveBeenCalledTimes(1)
    finish(13)
    expect((await first).body).toEqual({ accountId: one.id, folder: 'Drafts', uid: 13 })
    expect((await second).body).toEqual({ accountId: one.id, folder: 'Drafts', uid: 14 })
    expect(mail.saveDraft.mock.calls[1][2]).toEqual({ accountId: one.id, folder: 'Drafts', uid: 13 })
  })

  it('discards the copy a save under way makes', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const finish = saving()
    api('drafts', { accountId: one.id, kept: 'k2', to: '', text: 'Hello', attachments: [], saved })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    expect((await api('drafts/discard', { ...saved, kept: 'k2' })).body).toEqual({})
    expect(mail.discardDraft).not.toHaveBeenCalled()
    finish(13)
    await vi.waitFor(() => expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt({ folder: 'Drafts', uid: 13 })))
  })

  it('saves a draft handed over to keep in place of the copy a save under way makes', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const draft = { accountId: one.id, kept: 'k3', to: '', text: 'Hello', attachments: [] }
    const finish = saving()
    api('drafts', { ...draft, saved })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    mail.saveDraft.mockResolvedValueOnce({ folder: 'Drafts', uid: 14 })
    await api('kept', { id: 'k3', draft: { ...draft, text: 'Hello again', saved }, open: false })
    finish(13)
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(2))
    expect(mail.saveDraft.mock.calls[1][2]).toEqual({ accountId: one.id, folder: 'Drafts', uid: 13 })
    // Gone from this Mac once in Drafts, which the main window is told.
    const stream = await events()
    let event
    do event = await stream.next()
    while (event.type !== 'notice')
    expect(event).toEqual({ type: 'notice', text: 'A message without a subject is in Drafts now.' })
    stream.close()
    expect((await api('kept')).body).toEqual([])
  })
})
