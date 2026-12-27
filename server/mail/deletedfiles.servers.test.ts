import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import MailComposer from 'nodemailer/lib/mail-composer'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import * as cache from './cache.ts'
import * as connections from './connections.ts'
import { deleteFiles, undeleteFiles } from './deletedfiles.ts'
import * as outbox from './outbox.ts'
import { parse, sources } from './messages.ts'

let account
let client

beforeAll(async () => {
  await serversReady()
  account = testAccount()
  client = await seeder(account)
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-files-servers-')))
})

afterAll(async () => {
  await connections.forget(account.id)
  await client.logout()
  cache.close()
})

async function filesIn(folder) {
  const found = []
  for await (const { source, flags, internalDate } of sources(account, folder)) {
    const { attachments, html } = await parse(source)
    found.push({ files: attachments.filter((a) => !a.related).map((a) => a.filename), pictures: attachments.filter((a) => a.related).length, html: Boolean(html), starred: flags.has('\\Flagged'), date: internalDate.toISOString() })
  }
  return found
}

it('swaps a file for a placeholder on Dovecot, and back', async () => {
  const date = new Date('2026-03-02T09:00:00.000Z')
  const raw = await new MailComposer({
    from: 'anna@example.com',
    to: account.email,
    subject: 'Footage',
    messageId: '<footage@example.com>',
    text: 'Here it is.',
    html: '<p>Here it is <img src="cid:logo"></p>',
    attachments: [
      { cid: 'logo', filename: 'logo.png', content: Buffer.from('logo'), contentDisposition: 'inline' },
      { filename: 'harbor.mov', content: Buffer.alloc(300_000, 'x') },
      { filename: 'Küste.pdf', content: Buffer.from('plan') },
    ],
  }).compile().build()
  const { uid } = await client.append('Archive', raw, ['\\Flagged'], date)
  const rest = { pictures: 1, html: true, starred: true, date: date.toISOString() }
  const whole = { ...rest, files: ['harbor.mov', 'Küste.pdf'] }

  const undo = await deleteFiles(account, { accountId: account.id, folder: 'Archive', uid, messageId: '<footage@example.com>' }, [0])
  await outbox.flush(account.id)
  const swapped = { ...rest, files: ['harbor.mov (deleted).txt', 'Küste.pdf'] }
  expect(await filesIn('Archive')).toEqual([swapped])
  expect(await filesIn('Trash')).toEqual([whole])

  await undeleteFiles(account, undo)
  await outbox.flush(account.id)
  expect(await filesIn('Archive')).toEqual([whole])
  expect(await filesIn('Trash')).toEqual([swapped])
})
