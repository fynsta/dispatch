import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { FakeHost, FakeImapFlow, GMAIL_FOLDERS } from '../../test/fake-imap.ts'
import { standInImapFlow } from '../../test/fake-imapflow.ts'
import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as oauth from '../accounts/oauth.ts'
import { setSecret } from '../secrets.ts'
import * as cache from './cache.ts'
import * as connections from './connections.ts'
import { deleteFiles, undeleteFiles, withPlaceholders } from './deletedfiles.ts'
import { parse } from './messages.ts'
import * as outbox from './outbox.ts'
import * as watch from './watch.ts'

vi.mock('imapflow', { spy: true })
vi.mock('../accounts/oauth.ts', { spy: true })

const video = Buffer.from('footage'.repeat(300)).toString('base64').match(/.{1,76}/g)!.join('\r\n')
const PLACEHOLDER = 'harbor.mov (deleted).txt'

const withFiles = (kind = 'mixed') =>
  Buffer.from(
    [
      'From: Anna Schmidt <anna@example.com>',
      'Subject:  Raw   footage',
      'Date: Thu, 01 Oct 2026 10:00:00 +0000',
      'Message-ID: <footage@example.com>',
      `Content-Type: multipart/${kind}; boundary="cut"`,
      '',
      '--cut',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Here it is.',
      '--cut',
      'Content-Type: video/quicktime; name="harbor.mov"',
      'Content-Transfer-Encoding: base64',
      'Content-Disposition: attachment; filename="harbor.mov"',
      '',
      video,
      '--cut',
      'Content-Type: application/pdf; name="plan.pdf"',
      'Content-Transfer-Encoding: base64',
      'Content-Disposition: attachment; filename="plan.pdf"',
      '',
      'UERG',
      '--cut--',
      '',
    ].join('\r\n'),
  )

const file = (part: string, type: string, name: string, size: number) => ({ part, type, size, encoding: 'base64', disposition: 'attachment', dispositionParameters: { filename: name }, parameters: { name } })
const structure = {
  type: 'multipart/mixed',
  childNodes: [{ part: '1', type: 'text/plain', size: 11 }, file('2', 'video/quicktime', 'harbor.mov', 2800), file('3', 'application/pdf', 'plan.pdf', 4)],
}
const [, harbor] = structure.childNodes

describe('a message whose file is deleted', () => {
  it('has a placeholder in its place', async () => {
    const { attachments, text } = await parse(await withPlaceholders(withFiles(), [harbor]))
    expect(attachments.map((a) => a.filename)).toEqual([PLACEHOLDER, 'plan.pdf'])
    expect(attachments[0].contentType).toBe('text/plain')
    expect(attachments[0].content.toString()).toBe('“harbor.mov” (2 KB) was deleted.')
    expect(text?.trim()).toBe('Here it is.')
  })

  it('is otherwise the same to the byte', async () => {
    const [before, after] = [withFiles(), await withPlaceholders(withFiles(), [harbor])].map((raw) => raw.toString().split('--cut'))
    expect(after).toHaveLength(before.length)
    expect(after.filter((piece, i) => piece !== before[i])).toEqual([after[2]])
  })

  it('says its name in any script', async () => {
    const parts = [{ ...harbor, dispositionParameters: { filename: 'Küste, früh.mov' } }]
    const { attachments } = await parse(await withPlaceholders(withFiles(), parts))
    expect(attachments[0].filename).toBe('Küste, früh.mov (deleted).txt')
  })

  it('stays as it is when signed', async () => {
    await expect(withPlaceholders(withFiles('signed'), [harbor])).rejects.toThrow('signed or encrypted')
  })

  it('stays as it is when the file isn’t found', async () => {
    await expect(withPlaceholders(withFiles(), [{ ...harbor, part: '7' }])).rejects.toThrow('can’t be deleted')
  })
})

describe('deleting files', () => {
  let copy: string
  let host: FakeHost
  let account

  const connect = (options, fields) => {
    host = new FakeHost(fields.imap.host, options)
    account = saveAccount({ name: 'Me', email: 'me@example.com', username: '', smtp: {}, ...fields })
    setSecret(account.id, 'secret')
  }
  const item = (uid: number, folder = 'Archive') => ({ accountId: account.id, folder, uid, messageId: '<footage@example.com>' })
  const put = (folder = 'Archive', more = {}) => host.add(folder, { source: withFiles(), structure, flags: ['\\Seen'], internalDate: new Date('2026-10-01T10:00:00Z'), ...more })
  const filesIn = async (folder: string) => Promise.all(host.messages(folder).map(async (m) => (await parse(m.source)).attachments.map((a) => a.filename)))
  const whole = ['harbor.mov', 'plan.pdf']
  const settled = () => outbox.flush(account.id)

  beforeEach(() => {
    copy = mkdtempSync(join(tmpdir(), 'dispatch-files-'))
    cache.open(copy)
    standInImapFlow()
    standIn(oauth, { accessToken: async () => 'access-token' })
    connect({}, { kind: 'password', imap: { host: 'imap.example.com', port: 993 } })
  })
  afterEach(async () => {
    await connections.forget(account.id)
    cache.close()
    rmSync(copy, { recursive: true, force: true })
    resetData()
  })

  it('saves the message without them and moves the original to Trash', async () => {
    const { uid } = put()
    await deleteFiles(account, item(uid), [0])
    await settled()
    expect(await filesIn('Archive')).toEqual([[PLACEHOLDER, 'plan.pdf']])
    expect(await filesIn('Trash')).toEqual([whole])
    const [copy] = host.messages('Archive')
    expect(copy.flags).toEqual(new Set(['\\Seen']))
    expect(copy.internalDate).toEqual(new Date('2026-10-01T10:00:00Z'))
  })

  it('leaves the original alone when the copy isn’t saved', async () => {
    const { uid } = put()
    vi.spyOn(FakeImapFlow.prototype, 'append').mockResolvedValueOnce(false)
    await expect(deleteFiles(account, item(uid), [0])).rejects.toThrow('refused')
    await settled()
    expect(await filesIn('Archive')).toEqual([whole])
    expect(await filesIn('Trash')).toEqual([])
  })

  it('can be undone', async () => {
    const { uid } = put()
    const undo = await deleteFiles(account, item(uid), [0])
    await settled()
    await undeleteFiles(account, undo)
    await settled()
    expect(await filesIn('Archive')).toEqual([whole])
    expect(await filesIn('Trash')).toEqual([[PLACEHOLDER, 'plan.pdf']])
  })

  it('keeps the copy when the original can’t be brought back', async () => {
    const { uid } = put()
    const undo = await deleteFiles(account, item(uid), [0])
    await settled()
    vi.spyOn(outbox, 'restore').mockResolvedValueOnce(null)
    await expect(undeleteFiles(account, undo)).rejects.toThrow()
    await settled()
    expect(await filesIn('Archive')).toEqual([[PLACEHOLDER, 'plan.pdf']])
  })

  it('leaves no second message behind when the original can’t be moved', async () => {
    const { uid } = put()
    vi.spyOn(outbox, 'move').mockRejectedValueOnce(new Error('No room'))
    await expect(deleteFiles(account, item(uid), [0])).rejects.toThrow('No room')
    await settled()
    expect(await filesIn('Archive')).toEqual([whole])
  })

  it('takes another of the same message, and undoes both', async () => {
    const { uid } = put()
    const first = await deleteFiles(account, item(uid), [0])
    host.messages('Archive').at(-1)!.structure = structure
    const second = await deleteFiles(account, item(uid), [1])
    await settled()
    expect(await filesIn('Archive')).toEqual([[PLACEHOLDER, 'plan.pdf (deleted).txt']])
    await undeleteFiles(account, second)
    await undeleteFiles(account, first)
    await settled()
    expect(await filesIn('Archive')).toEqual([whole])
  })

  it('works on a host that doesn’t report where mail goes', async () => {
    connect({ uidplus: false }, { kind: 'password', imap: { host: 'imap.example.com', port: 993 } })
    const { uid } = put()
    const undo = await deleteFiles(account, item(uid), [0])
    await settled()
    expect(await filesIn('Archive')).toEqual([[PLACEHOLDER, 'plan.pdf']])
    await undeleteFiles(account, undo)
    await settled()
    expect(await filesIn('Archive')).toEqual([whole])
  })

  it('doesn’t pass the message on as new mail', async () => {
    const { uid } = put('INBOX', { flags: [] })
    const arrived: string[] = []
    watch.watch(account, async (_account, messages) => void arrived.push(...messages.map((m) => m.subject)))
    try {
      await vi.waitFor(() => expect([...host.clients].some((client) => client.watching === 'INBOX')).toBe(true))
      await deleteFiles(account, item(uid, 'INBOX'), [0])
      host.add('INBOX', { subject: 'Lunch' })
      await vi.waitFor(() => expect(arrived).toEqual(['Lunch']))
    } finally {
      watch.unwatch(account.id)
    }
  })

  it('still passes on mail with its Message-ID after a copy wasn’t saved', async () => {
    const { uid } = put('INBOX', { messageId: '<footage@example.com>' })
    const arrived: string[] = []
    watch.watch(account, async (_account, messages) => void arrived.push(...messages.map((m) => m.subject)))
    try {
      await vi.waitFor(() => expect([...host.clients].some((client) => client.watching === 'INBOX')).toBe(true))
      vi.spyOn(FakeImapFlow.prototype, 'append').mockResolvedValueOnce(false)
      await expect(deleteFiles(account, item(uid, 'INBOX'), [0])).rejects.toThrow('refused')
      host.add('INBOX', { subject: 'Again', messageId: '<footage@example.com>' })
      await vi.waitFor(() => expect(arrived).toEqual(['Again']))
    } finally {
      watch.unwatch(account.id)
    }
  })

  it('leaves mail in Trash as it is', async () => {
    const { uid } = put('Trash')
    await expect(deleteFiles(account, item(uid, 'Trash'), [0])).rejects.toThrow('Trash')
    expect(await filesIn('Trash')).toEqual([whole])
  })

  it('keeps Gmail’s labels', async () => {
    connect({ folders: GMAIL_FOLDERS }, { kind: 'google', imap: { host: 'imap.gmail.com', port: 993 } })
    const all = '[Gmail]/All Mail'
    const { uid } = put(all, { labels: ['\\Inbox', 'Work'] })
    await deleteFiles(account, item(uid, all), [0])
    await settled()
    const [copy] = host.messages(all)
    expect((await parse(copy.source)).attachments[0].filename).toBe(PLACEHOLDER)
    expect(copy.labels).toEqual(new Set(['\\Inbox', 'Work']))
    expect(await filesIn('[Gmail]/Trash')).toEqual([whole])
  })
})
