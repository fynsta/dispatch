import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { raw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import * as finding from './finding.ts'
import * as connections from './connections.ts'

let account
let client

const put = async (folder, message, flags = ['\\Seen']) => (await client.append(folder, raw({ to: account.email, ...message }), flags, message.date)).uid
const subjects = (messages) => messages.map((m) => m.subject).sort()
const search = (query, path = 'INBOX') => finding.search(account, path, query).then(subjects)

beforeAll(async () => {
  await serversReady()
  account = testAccount()
  client = await seeder(account)
  await put('INBOX', { subject: 'Budget for Q3', from: 'Anna Schmidt <anna@example.com>', date: new Date('2026-10-10T09:00:00Z') }, [])
  await put('INBOX', { subject: 'Lunch?', from: 'Ben Okafor <ben@example.com>', date: new Date('2026-10-12T09:00:00Z') })
  await put('Archive', { subject: 'Budget for Q2', from: 'Anna Schmidt <anna@example.com>', date: new Date('2026-07-01T09:00:00Z') })
  await put('Sent', { subject: 'Re: Budget for Q3', from: `Me <${account.email}>`, to: 'Ben Okafor <ben@example.com>', date: new Date('2026-10-11T09:00:00Z') })
  await put('Trash', { subject: 'Old budget', date: new Date('2026-01-01T09:00:00Z') })
  // A message with a file is multipart/mixed, which has:attachment looks for.
  await client.append(
    'INBOX',
    [
      'From: Carla <carla@example.com>',
      `To: ${account.email}`,
      'Subject: The contract',
      'Message-ID: <contract@test.local>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain',
      '',
      'Attached.',
      '--b',
      'Content-Type: application/pdf; name="contract.pdf"',
      'Content-Disposition: attachment; filename="contract.pdf"',
      '',
      'JVBERi0=',
      '--b--',
      '',
    ].join('\r\n'),
    ['\\Seen'],
  )
})

afterAll(async () => {
  await connections.forget(account.id)
  await client.logout()
})

describe('search against Dovecot', () => {
  it('looks in the inbox, Done and Sent, not in Trash', async () => {
    expect(await search('budget')).toEqual(['Budget for Q2', 'Budget for Q3', 'Re: Budget for Q3'])
  })

  it('needs every word', async () => {
    expect(await search('budget Q2')).toEqual(['Budget for Q2'])
  })

  // Dovecot's index leaves out words such as "for", which alone then find nothing.
  it('finds words that the index leaves out as they were typed together', async () => {
    expect(await search('budget for Q3')).toEqual(['Budget for Q3', 'Re: Budget for Q3'])
  })

  it('reads terms', async () => {
    expect(await search('from:anna')).toEqual(['Budget for Q2', 'Budget for Q3'])
    expect(await search('to:ben')).toEqual(['Re: Budget for Q3'])
    expect(await search('is:unread')).toEqual(['Budget for Q3'])
    expect(await search('has:attachment')).toEqual(['The contract'])
    expect(await search('budget before:2026-10-01')).toEqual(['Budget for Q2'])
    expect(await search('budget -from:anna')).toEqual(['Re: Budget for Q3'])
  })

  it('looks only where in: says', async () => {
    expect(await search('budget in:done')).toEqual(['Budget for Q2'])
    expect(await search('budget in:trash')).toEqual(['Old budget'])
    expect(await search('budget -in:sent')).toEqual(['Budget for Q2', 'Budget for Q3'])
    expect(await search('in:anywhere budget')).toEqual(['Budget for Q2', 'Budget for Q3', 'Old budget', 'Re: Budget for Q3'])
  })

  it('looks in the folder being looked at too', async () => {
    expect(await search('old', 'Trash')).toEqual(['Old budget'])
  })

  it('says so for a folder there is not', async () => {
    await expect(search('in:receipts')).rejects.toThrow('has no folder “receipts”')
  })

  it('pages through the folders together, newest first, each message once', async () => {
    const day = (d) => new Date(`2025-03-${String(d).padStart(2, '0')}T09:00:00Z`)
    // The inbox has the newest and the oldest, Done the ones between, each as they came; one sent to myself is in the
    // inbox and Sent.
    for (const d of [1, 2, 4, 8, 9]) await put('INBOX', { subject: `Pager ${d}`, id: `<pager-${d}@test.local>`, date: day(d) })
    for (const d of [3, 5, 6, 7]) await put('Archive', { subject: `Pager ${d}`, date: day(d) })
    await put('Sent', { subject: 'Pager 4', id: '<pager-4@test.local>', date: day(4) })
    const pages = []
    let at = null
    do {
      const page = await finding.searchPage(account, 'INBOX', 'pager', at, [], 2)
      pages.push(page.messages.map((m) => m.subject.slice(6)))
      at = page.next
    } while (at && pages.length < 10)
    expect(pages.flat()).toEqual(['9', '8', '7', '6', '5', '4', '3', '2', '1'])
    expect(pages.every((page) => page.length <= 3)).toBe(true)
  })
})
