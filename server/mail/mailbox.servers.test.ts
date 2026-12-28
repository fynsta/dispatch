import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as cache from './cache.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { deliver, delivered, deliveredRaw, eventually, raw, seeder, serversReady, SIEVE, testAccount } from '../../test/mail-servers.ts'
import { standIn } from '../../test/stand-in.ts'
import * as link from '../link.ts'
import { settled } from '../contacts/writing.ts'
import { block, unblock } from './block.ts'
import * as mailbox from './mailbox.ts'
import { setAutoReply } from './autoreply.ts'
import * as filing from './filing.ts'
import * as sieve from './sieve.ts'
import * as connections from './connections.ts'

vi.mock('../link.ts', { spy: true })

let account
let client

async function inFolder(path) {
  const lock = await client.getMailboxLock(path)
  try {
    return (await client.fetchAll('1:*', { envelope: true, flags: true }).catch(() => [])).map((m) => ({ subject: m.envelope.subject, flags: [...m.flags].sort() }))
  } finally {
    lock.release()
  }
}

beforeAll(async () => {
  await serversReady()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mailbox-')))
  account = saveAccount({ ...testAccount(), sieve: SIEVE })
  client = await seeder(account)
  await client.mailboxCreate('Receipts')
})

afterAll(async () => {
  await client?.logout()
  await connections.forget(account.id)
  cache.close()
})

describe('Sieve on Dovecot', () => {
  it('finds what the host’s Sieve can do', async () => {
    expect(await mailbox.capabilities(account)).toEqual({
      autoReply: { where: 'sieve', audiences: ['all', 'organisation'], schedule: true },
      filters: { where: 'sieve', when: ['from', 'to', 'subject', 'words', 'unless', 'attachment'], then: ['folder', 'archive', 'read', 'star', 'trash', 'forward'] },
    })
  })

  it('keeps the script that was active before running', async () => {
    await sieve.putActive(account, 'mine', () => 'require "imap4flags";\nif header :contains "subject" "Flag me" { addflag "\\\\Flagged"; }\n')
    const { rules: saved } = await mailbox.saveFilter(account, { when: { from: 'shop.example' }, then: { folder: 'Receipts', read: true } })
    expect(saved).toEqual([{ id: expect.any(String), when: { from: 'shop.example' }, then: { folder: 'Receipts', read: true } }])
    expect(await sieve.scripts(account)).toEqual(expect.arrayContaining([{ name: 'dispatch', active: true }, { name: 'mine', active: false }]))

    await deliver(account, raw({ from: 'Shop <orders@shop.example>', to: account.email, subject: 'Your receipt' }))
    await deliver(account, raw({ from: 'Ben <ben@example.com>', to: account.email, subject: 'Flag me please' }))
    await eventually(async () => (await inFolder('Receipts')).length === 1)
    expect(await inFolder('Receipts')).toEqual([{ subject: 'Your receipt', flags: ['\\Seen'] }])
    expect(await inFolder('INBOX')).toEqual([{ subject: 'Flag me please', flags: ['\\Flagged'] }])
  })

  it('changes and deletes a filter', async () => {
    const [rule] = (await mailbox.filters(account)).rules
    await mailbox.saveFilter(account, { when: { subject: 'Invoice', attachment: true }, then: { archive: true, star: true } }, rule.id)
    expect((await mailbox.filters(account)).rules).toEqual([{ id: rule.id, when: { subject: 'Invoice', attachment: true }, then: { archive: true, star: true } }])
    expect((await mailbox.deleteFilter(account, rule.id)).rules).toEqual([])
  })

  it('sets the auto-reply', async () => {
    const reply = { enabled: true, subject: 'Away', text: 'Back on **Monday**.\nUntil then, ask "Ben".', start: '2026-10-24', end: '2026-11-01', audience: 'all' }
    expect((await setAutoReply(account, reply)).value).toEqual(reply)
    const script = await sieve.script(account, 'dispatch')
    expect(script).toContain('vacation :days 4 :subject "Away"')
    expect(script).toContain('include :personal "mine";')
    expect((await setAutoReply(account, { ...reply, enabled: false })).value.enabled).toBe(false)
    expect(await sieve.script(account, 'dispatch')).not.toContain('vacation :days')
  })

  it('blocks only the sender’s own address in one filter, and unblocks it', async () => {
    expect(block('Anne@Company.com')).toEqual({ blocked: true })
    block('ben@company.com')
    await settled()
    expect(await sieve.script(account, 'dispatch')).toContain('address :all :is "from" ["anne@company.com", "ben@company.com"]')
    expect((await mailbox.filters(account)).rules.filter((r) => r.then.trash)).toEqual([])
    await deliver(account, raw({ from: 'Anne <ANNE@company.com>', to: account.email, subject: 'From Anne' }))
    await deliver(account, raw({ from: 'Ben <ben@company.com>', to: account.email, subject: 'From Ben' }))
    await deliver(account, raw({ from: 'Marianne <marianne@company.com>', to: account.email, subject: 'From Marianne' }))
    await deliver(account, raw({ from: 'Anne <anne@company.com.au>', to: account.email, subject: 'From Australia' }))
    await eventually(async () => (await inFolder('Junk')).length === 2 && (await inFolder('INBOX')).length === 3)
    expect((await inFolder('Junk')).map((m) => [m.subject, m.flags]).sort()).toEqual([['From Anne', ['\\Seen']], ['From Ben', ['\\Seen']]])
    expect((await inFolder('INBOX')).map((m) => m.subject)).toEqual(expect.arrayContaining(['From Marianne', 'From Australia']))

    unblock('anne@company.com')
    unblock('ben@company.com')
    await settled()
    expect(await sieve.script(account, 'dispatch')).not.toContain('company.com')
  })

  it('leaves out mail with words it must not have', async () => {
    const { rules } = await mailbox.saveFilter(account, { when: { from: 'store.example', unless: 'refund "order cancelled"' }, then: { folder: 'Receipts' } })
    await deliver(account, raw({ from: 'orders@store.example', to: account.email, subject: 'Your order' }))
    await deliver(account, raw({ from: 'orders@store.example', to: account.email, subject: 'Your refund' }))
    await deliver(account, raw({ from: 'orders@store.example', to: account.email, subject: 'Your order cancelled' }))
    await eventually(async () => (await inFolder('INBOX')).filter((m) => m.subject.startsWith('Your')).length === 2)
    expect((await inFolder('Receipts')).map((m) => m.subject)).toContain('Your order')
    expect((await inFolder('INBOX')).map((m) => m.subject)).toEqual(expect.arrayContaining(['Your refund', 'Your order cancelled']))
    await mailbox.deleteFilter(account, rules[0].id)
  })

  it('takes a filter that forwards a copy', async () => {
    const { rules } = await mailbox.saveFilter(account, { when: { from: 'boss.example' }, then: { forward: 'phone@example.com', star: true } })
    expect(rules).toEqual([{ id: expect.any(String), when: { from: 'boss.example' }, then: { forward: 'phone@example.com', star: true } }])
    expect(await sieve.script(account, 'dispatch')).toContain('redirect :copy "phone@example.com";')
    await mailbox.deleteFilter(account, rules[0].id)
  })

  it('says why the server refuses a script', async () => {
    await expect(sieve.putActive(account, 'broken', () => 'if nonsense {')).rejects.toThrow(/error/i)
  })
})

describe('filters Dispatch runs, for a host without Sieve', () => {
  let other
  let otherClient

  beforeAll(async () => {
    other = saveAccount({ ...testAccount(), sieve: { host: 'localhost', port: 1 } })
    otherClient = await seeder(other)
    await otherClient.mailboxCreate('Receipts')
  })

  afterAll(async () => {
    await otherClient?.logout()
    await connections.forget(other.id)
  })

  it('runs them on what came while Dispatch was closed', async () => {
    expect((await mailbox.capabilities(other)).filters.where).toBe('dispatch')
    await mailbox.saveFilter(other, { when: { from: 'shop.example' }, then: { folder: 'Receipts', star: true } })
    await otherClient.append('INBOX', raw({ from: 'orders@shop.example', to: other.email, subject: 'Before' }), [])
    expect(await filing.sweep(other)).toEqual({ moved: 0, finished: true })
    await otherClient.append('INBOX', raw({ from: 'orders@shop.example', to: other.email, subject: 'After' }), [])
    await otherClient.append('INBOX', raw({ from: 'ben@example.com', to: other.email, subject: 'Hello' }), [])
    expect(await filing.sweep(other)).toEqual({ moved: 1, finished: true })
    expect(await filing.sweep(other)).toEqual({ moved: 0, finished: true })
    const lock = await otherClient.getMailboxLock('Receipts')
    try {
      expect((await otherClient.fetchAll('1:*', { envelope: true, flags: true })).map((m) => [m.envelope.subject, [...m.flags]])).toEqual([['After', ['\\Flagged']]])
    } finally {
      lock.release()
    }
  })

  it('forwards a copy as an attached message where a Dispatch server runs them', async () => {
    const phone = `phone-${other.id}@example.com`
    expect((await mailbox.capabilities(other)).filters.then).not.toContain('forward')
    standIn(link, { serverRuns: () => true })
    const { rules } = await mailbox.saveFilter(other, { when: { subject: 'Boarding pass' }, then: { forward: phone } })
    await otherClient.append('INBOX', raw({ from: 'checkin@airline.example', to: other.email, subject: 'Boarding pass', body: 'Gate B12' }), [])
    expect(await filing.sweep(other)).toEqual({ moved: 0, finished: true })
    await eventually(async () => (await delivered(`to:${phone}`)).length === 1)
    const [sent] = await delivered(`to:${phone}`)
    expect(sent.Subject).toBe('Fwd: Boarding pass')
    expect(sent.From.Address).toBe(other.email)
    const source = await deliveredRaw(sent.ID)
    expect(source).toContain('Content-Type: message/rfc822; name=message.eml')
    expect(source).toContain('Subject: Boarding pass')
    expect(source).toContain('Gate B12')
    await mailbox.deleteFilter(other, rules[0].id)
  })
})
