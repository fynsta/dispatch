import { api, base, token, account, summary } from '../test/backend.ts'
import { mocks } from '../test/backend-mocks.ts'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { simpleParser } from 'mailparser'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { dueOf, parse, run } from './cli.ts'
import * as copy from './calendar/copy.ts'

const { mail, smtp } = mocks
const folder = mkdtempSync(join(tmpdir(), 'dispatch-cli-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

async function dispatch(args: string[], { stdin = '', columns = undefined as number | undefined, env = { DISPATCH_URL: base, DISPATCH_TOKEN: token } as Record<string, string | undefined> } = {}) {
  let out = ''
  let err = ''
  const code = await run(args, { out: (t) => (out += t), err: (t) => (err += t), stdin: async () => stdin, env, columns, now: () => new Date('2026-10-22T09:00:00') })
  return { code, out, err }
}

const found = (uid: number, date: string, fields = {}) => ({
  ...summary('me@example.com', uid, date),
  messageId: `<m${uid}@example.com>`,
  from: { name: 'Anna', address: 'anna@example.com' },
  to: [{ name: '', address: 'me@example.com' }],
  subject: `Message ${uid}`,
  snippet: 'Hello',
  seen: false,
  starred: false,
  ...fields,
})

describe('reading', () => {
  it('counts what is unread and lists the newest', async () => {
    account('me@example.com')
    mail.search.mockResolvedValue([found(1, '2026-10-21T10:00:00.000Z')])
    const { code, out } = await dispatch(['unread'])
    expect(code).toBe(0)
    expect(out.split('\n')[0]).toMatch(/^\d+ unread$/)
    expect(out).toContain('Message 1')
    expect(out).toContain('me@example.com:INBOX:1')
    expect(mail.search).toHaveBeenCalledWith(expect.anything(), 'INBOX', 'is:unread in:inbox', [], 10)
  })

  it('searches, for people and for scripts', async () => {
    account('me@example.com')
    mail.search.mockResolvedValue([found(2, '2026-10-22T08:00:00.000Z', { seen: true })])
    const plain = await dispatch(['search', 'from:anna', 'budget'])
    expect(mail.search).toHaveBeenCalledWith(expect.anything(), 'INBOX', 'from:anna budget', [], 20)
    expect(plain).toMatchObject({ code: 0, out: '  10:00   Anna                    Message 2  me@example.com:INBOX:2\n' })
    mail.search.mockResolvedValue([found(2, '2026-10-22T08:00:00.000Z', { subject: 'A subject far too long for a narrow terminal' })])
    expect((await dispatch(['search', 'anna'], { columns: 80 })).out).toHaveLength(81)
    expect((await dispatch(['search', 'anna'], { columns: 80 })).out).toBe('● 10:00   Anna                    A subject far too lon…  me@example.com:INBOX:2\n')
    mail.search.mockResolvedValue([found(2, '2026-10-22T08:00:00.000Z', { seen: true })])
    const json = JSON.parse((await dispatch(['search', 'anna', '--json'])).out)
    expect(json).toEqual([expect.objectContaining({ id: 'me@example.com:INBOX:2', subject: 'Message 2', unread: false })])
  })

  it('searches through every page with --all', async () => {
    account('me@example.com')
    mail.searchPage
      .mockResolvedValueOnce({ messages: [found(2, '2026-10-22T08:00:00.000Z')], next: 'imap:{"Archive":2}', left: 1 })
      .mockResolvedValueOnce({ messages: [found(1, '2026-10-21T08:00:00.000Z')], next: null, left: 0 })
    const { code, out } = await dispatch(['search', 'in:archive', '--all', '--json'])
    expect(code).toBe(0)
    expect(JSON.parse(out).map((m: { subject: string }) => m.subject)).toEqual(['Message 2', 'Message 1'])
    expect(mail.searchPage).toHaveBeenLastCalledWith(expect.anything(), 'INBOX', 'in:archive', 'imap:{"Archive":2}', [], 100)
  })

  it('shows a message as plain text without marking it read', async () => {
    const one = account('me@example.com')
    mail.message.mockResolvedValue(await simpleParser(['From: Anna <anna@example.com>', 'To: me@example.com', 'Subject: Plan', 'Date: Thu, 22 Oct 2026 08:00:00 +0000', 'Message-ID: <p@x>', '', 'See you at ten.', ''].join('\r\n')))
    const { code, out } = await dispatch(['show', `${one.id}:INBOX:7`])
    expect(code).toBe(0)
    expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', 7)
    expect(out).toContain('From: Anna <anna@example.com>')
    expect(out).toContain('Subject: Plan')
    expect(out).toMatch(/\n\nSee you at ten\.\n$/)
  })

  describe('the agenda', () => {
    const site = createServer((req, res) =>
      res.writeHead(200, { 'content-type': 'text/calendar' }).end(
        ['BEGIN:VCALENDAR', 'X-WR-CALNAME:Team', 'BEGIN:VEVENT', 'UID:planning', 'DTSTART:20261022T080000Z', 'DTEND:20261022T090000Z', 'SUMMARY:Planning', 'LOCATION:Room 4', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:offsite', 'DTSTART;VALUE=DATE:20261023', 'DTEND;VALUE=DATE:20261024', 'SUMMARY:Offsite', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:late', 'DTSTART:20261022T223000Z', 'DTEND:20261022T233000Z', 'SUMMARY:Late', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:party', 'DTSTART:20261023T200000Z', 'DTEND:20261024T000000Z', 'SUMMARY:Party', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'),
      ),
    )
    beforeAll(() => new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve)))
    afterAll(() => void site.close())
    beforeEach(() => copy.close())

    it('lists the events of the days asked for in the order they start', async () => {
      await api('calendars', { url: `http://127.0.0.1:${(site.address() as { port: number }).port}/team.ics` })
      expect((await dispatch(['agenda'])).out).toBe('  10:00–11:00  Planning  · Room 4\n')
      expect((await dispatch(['agenda', '--days', '3'])).out).toBe('Thu 22 Oct\n  10:00–11:00  Planning  · Room 4\n\nFri 23 Oct\n  all day      Offsite\n  00:30–01:30  Late\n  22:00–02:00  Party\n\nSat 24 Oct\n  22:00–02:00  Party\n')
      expect(JSON.parse((await dispatch(['agenda', '--days', '2', '--json'])).out).map((e) => e.summary)).toEqual(['Planning', 'Offsite', 'Late', 'Party'])
    })
  })
})

describe('changing', () => {
  it('adds a task', async () => {
    const { code, out } = await dispatch(['task', 'add', 'Call', 'Anna', '--due', 'tomorrow'])
    expect(code).toBe(0)
    expect(out).toBe('Added: Call Anna (due 2026-10-23)\n')
  })

  it('says the day of a task due just after midnight', async () => {
    expect((await dispatch(['task', 'add', 'Call', 'Anna', '--due', '2026-10-24T00:30'])).out).toBe('Added: Call Anna (due 2026-10-24)\n')
  })

  it('sends at once with --now', async () => {
    const one = account('one@example.com', { label: 'Work' })
    account('two@example.com')
    const file = join(folder, 'notes.txt')
    writeFileSync(file, 'hello')
    const { code, out } = await dispatch(['send', '--to', 'a@example.com,b@example.com', '--subject', 'Hi', '--account', 'work', '--attach', file, '--now'], { stdin: 'From the terminal' })
    expect(code).toBe(0)
    expect(out).toBe('Sent.\n')
    expect(smtp.send).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), expect.objectContaining({ to: 'a@example.com, b@example.com', subject: 'Hi', text: 'From the terminal', attachments: [expect.objectContaining({ filename: 'notes.txt', contentType: 'text/plain', size: 5 })] }))
  })

  it('sends from a send-as address, as a link names it', async () => {
    const one = account('one@example.com')
    mocks.identities.identities.mockImplementation(async (a) => (a.id === one.id ? [{ name: 'Help', email: 'help@example.com', source: 'manual' }] : []))
    mocks.identities.sender.mockImplementation(async (a, address) => ({ name: 'Help', address: address ?? a.email }))
    const { code, err } = await dispatch(['send', '--to', 'a@example.com', '--subject', 'Hi', '--account', 'Help@example.com', '--now'], { stdin: 'Hello' })
    expect({ code, err }).toEqual({ code: 0, err: '' })
    expect(smtp.send).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), expect.objectContaining({ from: 'help@example.com' }))
  })

  it('sends from the default sending account when none is named', async () => {
    account('one@example.com')
    const two = account('two@example.com')
    await api('settings', { defaultSendingAccount: two.id })
    expect(await dispatch(['send', '--to', 'a@example.com', '--subject', 'Hi', '--now'], { stdin: 'Hello' })).toMatchObject({ code: 0 })
    expect(smtp.send).toHaveBeenCalledWith(expect.objectContaining({ id: two.id }), expect.anything())
  })

  it('refuses to send from an account or address it lacks', async () => {
    account('one@example.com')
    const { code, err } = await dispatch(['send', '--to', 'a@example.com', '--subject', 'Hi', '--account', 'nobody@example.com', '--now'], { stdin: 'Hello' })
    expect({ code, err }).toEqual({ code: 1, err: 'dispatch: Dispatch has no account or address nobody@example.com to send from.\n' })
    expect(smtp.send).not.toHaveBeenCalled()
  })

  it('moves messages to a folder by its role or its path', async () => {
    const me = account('me@example.com')
    const { code, out } = await dispatch(['move', `${me.id}:Archive:4`, `${me.id}:Archive:5`, '--to', 'To delete'])
    expect(code).toBe(0)
    expect(out).toBe('Moved 2 messages.\n')
    expect(mail.move).toHaveBeenCalledWith(expect.objectContaining({ id: me.id }), 'Archive', [expect.objectContaining({ uid: 4 }), expect.objectContaining({ uid: 5 })], { path: 'To delete' })
    await dispatch(['move', `${me.id}:To delete:9`, '--to', 'trash'])
    expect(mail.move).toHaveBeenLastCalledWith(expect.anything(), 'To delete', [expect.objectContaining({ uid: 9 })], { path: 'Trash' })
  })

  it('makes the folder it moves to where the account lacks it', async () => {
    const me = account('me@example.com')
    mail.listFolders.mockResolvedValue([{ path: 'Archive', name: 'Archive', role: 'archive' }])
    expect((await dispatch(['move', `${me.id}:Archive:4`, '--to', 'To delete'])).code).toBe(0)
    expect(mail.makeFolderOnServer).toHaveBeenCalledWith(expect.objectContaining({ id: me.id }), 'To delete', null)
    expect(mail.move).toHaveBeenCalledWith(expect.anything(), 'Archive', [expect.objectContaining({ uid: 4 })], { path: 'To delete' })
  })

  it('never deletes mail for good', async () => {
    const me = account('me@example.com')
    mail.listFolders.mockResolvedValue([{ path: 'Trash', name: 'Trash', role: 'trash' }])
    const { code, err } = await dispatch(['move', `${me.id}:Trash:3`, '--to', 'trash'])
    expect(code).toBe(1)
    expect(err).toContain('for good')
    expect(mail.move).not.toHaveBeenCalled()
  })

  it('asks for what a message lacks', async () => {
    account('me@example.com')
    const { code, err } = await dispatch(['send', '--subject', 'Hi', '--body', 'x'])
    expect(code).toBe(2)
    expect(err).toBe('dispatch: A message needs --to and --subject.\n')
    expect((await dispatch(['send', '--to', 'a@example.com', '--subject', 'Hi'])).err).toContain('--body, or on stdin')
  })
})

describe('reaching Dispatch', () => {
  it('reads the app’s cli.json', async () => {
    writeFileSync(join(folder, 'cli.json'), JSON.stringify({ url: base, token: 'wrong' }))
    const env = { DISPATCH_DATA: folder }
    expect(await dispatch(['agenda'], { env })).toMatchObject({ code: 3, err: expect.stringContaining('did not take the token') })
    writeFileSync(join(folder, 'cli.json'), JSON.stringify({ url: 'http://127.0.0.1:9', token }))
    expect(await dispatch(['agenda'], { env })).toMatchObject({ code: 3, err: expect.stringContaining("didn't answer") })
    rmSync(join(folder, 'cli.json'))
    expect(await dispatch(['agenda'], { env })).toMatchObject({ code: 3, err: expect.stringContaining("isn't running") })
  })

  it('exits 1 for what the server refuses, 2 for misuse', async () => {
    account('me@example.com')
    expect(await dispatch(['show', 'nonsense'])).toMatchObject({ code: 1, err: 'dispatch: That isn’t a message ID.\n' })
    expect(await dispatch(['move', 'nonsense', '--to', 'trash'])).toMatchObject({ code: 1, err: 'dispatch: That isn’t a message ID.\n' })
    expect(await dispatch(['frobnicate'])).toMatchObject({ code: 2 })
    expect(await dispatch(['send', '--to', 'a@example.com', '--sbject', 'Hi', '--body', 'x'])).toMatchObject({ code: 2, err: 'dispatch: send takes no --sbject.\n' })
    mail.search.mockResolvedValue([])
    expect(await dispatch(['search', 'nothing'])).toMatchObject({ code: 1, out: '' })
    expect(await dispatch(['-h'])).toMatchObject({ code: 0, out: expect.stringContaining('Usage: dispatch') })
    expect(await dispatch(['unread', '--account', 'nobody'])).toMatchObject({ code: 1, err: 'dispatch: Dispatch has no account named nobody.\n' })
  })
})

describe('arguments', () => {
  it('splits options, which repeat, from the words', () => {
    const { flags, rest } = parse(['send', '--to=a@b.c', '--attach', 'x', '--attach', 'y', '--now', 'word'])
    expect(rest).toEqual(['send', 'word'])
    expect(flags.get('attach')).toEqual(['x', 'y'])
    expect(flags.get('now')).toEqual(['true'])
  })

  it('reads a due day or time', () => {
    const now = new Date('2026-10-22T09:00:00')
    expect(dueOf('today', now)).toBe('2026-10-22')
    expect(dueOf('2026-12-24', now)).toBe('2026-12-24')
    expect(dueOf('2026-12-24T09:30', now)).toBe(new Date('2026-12-24T09:30').toISOString())
    expect(() => dueOf('soon', now)).toThrow('--due is a day')
  })
})
