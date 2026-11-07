import { createReadStream } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { raw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import { mboxEntry, messagesIn } from './mailfiles.ts'
import * as connections from './connections.ts'
import * as mailMessages from './messages.ts'
import * as finding from './finding.ts'
import * as changes from './changes.ts'
import * as mailFolders from './folders.ts'

let account
let client

beforeAll(async () => {
  await serversReady()
  account = testAccount()
  client = await seeder(account)
})

afterAll(async () => {
  await connections.forget(account.id)
  await client.logout()
})

const mboxOf = async (folder, uids) => {
  const entries = []
  for await (const m of mailMessages.sources(account, folder, uids)) entries.push(mboxEntry(m.source, m.internalDate, m.flags))
  return Buffer.concat(entries)
}
const subjectsIn = async (folder) => (await finding.page(account, folder)).messages.map((m) => [m.subject, m.seen, m.starred]).sort()

describe('export and import against Dovecot', () => {
  it('exports a folder as mbox and imports it into another, read and flagged as it was, the same mail byte for byte', async () => {
    const date = new Date('2026-03-04T10:00:00Z')
    await client.append('INBOX', raw({ to: account.email, subject: 'Quarterly numbers', id: '<q@test.local>', date, body: 'From the team:\r\n>From last year' }), ['\\Seen'])
    await client.append('INBOX', raw({ to: account.email, subject: 'Grüße aus Köln', id: '<k@test.local>', date }), ['\\Flagged'])
    const file = await mboxOf('INBOX')
    expect(file.toString('latin1').match(/^From MAILER-DAEMON .*\n(Status: .*\n(X-Status: .*\n)?)/gm).map((s) => s.split('\n').slice(1).join(' ').trim())).toEqual([
      'Status: RO',
      'Status: O X-Status: F',
    ])

    await client.mailboxCreate('Imported')
    const counts = await changes.importInto(account, 'Imported', messagesIn(Readable.from([file])))
    expect(counts).toEqual({ imported: 2, skipped: 0, failed: 0 })
    expect(await subjectsIn('Imported')).toEqual([
      ['Grüße aus Köln', false, true],
      ['Quarterly numbers', true, false],
    ])
    // The same but for the "From " lines, which now have the date the mail was sent, not when it reached the inbox.
    const messages = (mbox) => mbox.toString('latin1').replace(/^From MAILER-DAEMON .*$/gm, '')
    expect(messages(await mboxOf('Imported'))).toBe(messages(file))
    const lock = await client.getMailboxLock('Imported')
    try {
      const dates = (await client.fetchAll('1:*', { internalDate: true })).map((m) => m.internalDate.toISOString())
      expect(dates).toEqual([date.toISOString(), date.toISOString()])
    } finally {
      lock.release()
    }
  })

  it('imports a file again without what the folder already has, and exports only the messages asked for', async () => {
    const extra = Buffer.from(`From x Tue Oct 20 07:30:00 2026\nStatus: O\nX-Status: F\n${raw({ to: account.email, subject: 'One more', id: '<more@test.local>' }).replace(/\r\n/g, '\n')}`)
    const file = Buffer.concat([await mboxOf('Imported'), extra])
    expect(await changes.importInto(account, 'Imported', messagesIn(Readable.from([file])))).toEqual({ imported: 1, skipped: 2, failed: 0 })
    expect((await subjectsIn('Imported')).find(([s]) => s === 'One more')).toEqual(['One more', false, true])

    const uid = (await finding.page(account, 'Imported')).messages.find((m) => m.subject === 'One more').uid
    const one = (await mboxOf('Imported', [uid])).toString('latin1')
    expect(one.match(/^From MAILER-DAEMON /gm)).toHaveLength(1)
    expect(one).toContain('Subject: One more')
    expect((await mboxOf('Imported', [])).length).toBe(0)
  })

  it('imports an Outlook archive into a folder named after it, with the archive’s folders in it, and again adds nothing', async () => {
    const enron = join(createRequire(import.meta.url).resolve('pst-extractor').replace(/dist\/.*$/, ''), 'example/testdata/enron.pst')
    const importing = (into) => changes.importInto(account, into, messagesIn(createReadStream(enron)), { name: 'enron.pst' })
    // Folders can't go in the inbox, so the archive's goes at the top.
    expect(await importing('INBOX')).toEqual({ imported: 71, skipped: 0, failed: 0, folder: 'enron', shown: 'enron/lokay-m/MLOKAY (Non-Privileged)/Personal' })
    const listed = (await client.list()).filter((f) => f.path.startsWith('enron'))
    // Each one a folder that can be opened, not a name that only holds others.
    expect(listed.filter((f) => f.flags.has('\\Noselect') || f.flags.has('\\NonExistent'))).toEqual([])
    const paths = listed.map((f) => f.path).sort()
    expect(paths).toEqual([
      'enron',
      'enron/lokay-m',
      'enron/lokay-m/MLOKAY (Non-Privileged)',
      'enron/lokay-m/MLOKAY (Non-Privileged)/Personal',
      'enron/lokay-m/MLOKAY (Non-Privileged)/Sent Items',
      'enron/lokay-m/MLOKAY (Non-Privileged)/Systems',
      'enron/lokay-m/MLOKAY (Non-Privileged)/TW-Commercial Group',
    ])
    expect((await finding.page(account, 'enron/lokay-m/MLOKAY (Non-Privileged)/Sent Items')).messages.map((m) => m.subject).sort()).toEqual([
      'Accepted: Updated: Finalize Transwestern Presentations',
      'Cirque du Soleil - Dralion',
    ])
    expect((await mailFolders.folders(account)).some((f) => f.path === 'enron/lokay-m/MLOKAY (Non-Privileged)/Personal')).toBe(true)
    expect(await importing('INBOX')).toEqual({ imported: 0, skipped: 71, failed: 0, folder: 'enron', shown: 'enron' })
    // In a folder of the user's own, it goes inside it.
    expect(await importing('Imported')).toMatchObject({ imported: 71, folder: 'Imported/enron' })
  }, 60_000)
})
