import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CALDAV, PASSWORD, serversReady, testAccount } from '../../test/mail-servers.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as caldav from '../calendar/caldav.ts'
import * as tasks from './tasks.ts'
import { settled } from './waiting.ts'
import * as reading from './reading.ts'
import * as db from './db.ts'
import * as syncing from './syncing.ts'
import * as tasksWaiting from './waiting.ts'

beforeAll(() => serversReady())

const crlf = (lines) => lines.join('\r\n') + '\r\n'
const todo = (uid, summary, extra = []) => crlf(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', 'BEGIN:VTODO', `UID:${uid}`, 'DTSTAMP:20261022T090000Z', `SUMMARY:${summary}`, ...extra, 'END:VTODO', 'END:VCALENDAR'])

// The test's own requests, beside Dispatch's, to put lists and tasks on the server as another app would.
let account
const auth = () => ({ authorization: `Basic ${Buffer.from(`${account.email}:${PASSWORD}`).toString('base64')}` })
const dav = (path, method, body, headers = {}) => fetch(new URL(path, CALDAV), { method, body, headers: { ...auth(), ...headers } })
async function makeCollection(name, components) {
  const path = `/${encodeURIComponent(account.email)}/${randomUUID()}/`
  const response = await dav(
    path,
    'MKCALENDAR',
    `<?xml version="1.0"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:set><d:prop>
      <d:displayname>${name}</d:displayname>
      <c:supported-calendar-component-set>${components.map((c) => `<c:comp name="${c}"/>`).join('')}</c:supported-calendar-component-set>
    </d:prop></d:set></c:mkcalendar>`,
    { 'content-type': 'application/xml' },
  )
  expect(response.status).toBe(201)
  return path
}
const put = (path, uid, text) => dav(`${path}${uid}.ics`, 'PUT', text, { 'content-type': 'text/calendar' })
const onServer = async (path) => {
  const response = await dav(path, 'PROPFIND', '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/></d:prop></d:propfind>', { depth: '1' })
  const hrefs = [...(await response.text()).matchAll(/<(?:\w+:)?href>([^<]+\.ics)<\/(?:\w+:)?href>/g)].map((m) => m[1])
  return Promise.all(hrefs.map(async (href) => (await dav(href, 'GET')).text()))
}

let path
let listId
// Accounts made by the tests before stay saved; each test looks at its own.
const mine = (l) => l.source === account.id || l.source === 'local'
const ownList = () => reading.lists().find((l) => l.source === account.id).id
beforeEach(async () => {
  account = testAccount()
  await makeCollection('Calendar', ['VEVENT'])
  path = await makeCollection('Reminders', ['VTODO'])
  saveAccount({ ...account, calendar: { url: await caldav.find(account, CALDAV) } })
  db.open(mkdtempSync(join(tmpdir(), 'dispatch-tasks-')))
})
afterEach(() => db.close())

describe('an account’s task lists on its CalDAV server', () => {
  it('finds the lists that hold tasks', async () => {
    await put(path, 'plants', todo('plants', 'Water the plants', ['DUE;VALUE=DATE:20261023', 'PRIORITY:1']))
    // Done tasks are listed for 30 days, so it is done yesterday whenever the test runs.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().replace(/[-:]|\.\d+/g, '')
    await put(path, 'old', todo('old', 'Back up the laptop', ['STATUS:COMPLETED', `COMPLETED:${yesterday}`]))
    expect(await syncing.refreshNow(account.id)).toBe(true)
    expect(reading.lists().filter(mine).map((l) => [l.name, l.source])).toEqual([
      ['Reminders', account.id],
      ['On this Mac', 'local'],
    ])
    listId = ownList()
    expect(reading.all().map((t) => [t.title, t.due, t.important, Boolean(t.done)])).toEqual(
      expect.arrayContaining([
        ['Water the plants', '2026-10-23', true, false],
        ['Back up the laptop', null, false, true],
      ]),
    )
  })

  it('makes, changes and deletes tasks on the server', async () => {
    await syncing.refreshNow(account.id)
    listId = ownList()
    const mail = { messageId: '<q4@acme.de>', accountId: account.id, subject: 'Q4 roadmap review', from: 'Anna Weber', date: '2026-10-20T14:42:00.000Z' }
    const made = await tasks.create(listId, { title: 'Check the cost estimate', due: '2026-10-23' }, { mail })
    expect(made).toMatchObject({ list: listId, title: 'Check the cost estimate', due: '2026-10-23', mail })
    await settled()
    let [ics] = await onServer(path)
    expect(ics).toContain('SUMMARY:Check the cost estimate')
    expect(ics).toContain('URL:mid:q4%40acme.de')

    const step = await tasks.create(listId, { title: 'Ask Lea for the figures', parent: made.id })
    expect(step.parent).toBe(reading.all().find((t) => t.title === 'Check the cost estimate').id)

    const done = await tasks.change(made.id, { done: true, title: 'Check the cost estimate in the sheet' })
    expect(done).toMatchObject({ title: 'Check the cost estimate in the sheet', done: expect.any(String), mail })
    await settled()
    ;[ics] = (await onServer(path)).filter((t) => t.includes('cost estimate'))
    expect(ics).toContain('STATUS:COMPLETED')

    // A Mac that knows nothing of the mail but the server's mid: URL still links the task to it.
    db.close()
    db.open(mkdtempSync(join(tmpdir(), 'dispatch-tasks-')))
    await syncing.refreshNow(account.id)
    expect(reading.all().find((t) => t.title.startsWith('Check')).mail).toEqual({ messageId: '<q4@acme.de>', accountId: null, subject: null, from: null, address: null, date: null })

    const parent = reading.all().find((t) => t.title.startsWith('Check'))
    const gone = await tasks.remove(parent.id)
    expect(gone.map((t) => t.title)).toEqual(['Check the cost estimate in the sheet', 'Ask Lea for the figures'])
    await settled()
    expect(await onServer(path)).toEqual([])
    await tasks.restore(gone)
    await settled()
    expect((await onServer(path)).length).toBe(2)
  })

  it('moves a task to the list on this Mac, and back', async () => {
    await put(path, 'plants', todo('plants', 'Water the plants'))
    await syncing.refreshNow(account.id)
    listId = ownList()
    const moved = await tasks.change(reading.all().find((t) => t.list === listId).id, { list: 'local' })
    expect(moved).toMatchObject({ list: 'local', title: 'Water the plants' })
    await settled()
    expect(await onServer(path)).toEqual([])
    const back = await tasks.change(moved.id, { list: listId })
    expect(back.list).toBe(listId)
    await settled()
    expect((await onServer(path)).length).toBe(1)
  })

  it('keeps what is changed while the server can’t be reached', async () => {
    await put(path, 'plants', todo('plants', 'Water the plants'))
    await put(path, 'old', todo('old', 'Back up the laptop'))
    await syncing.refreshNow(account.id)
    listId = ownList()
    const named = (title) => reading.all().find((t) => t.title === title)
    const heard = []
    tasksWaiting.onWrite({ notice: (text) => heard.push(text) })
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
    })
    try {
      const made = await tasks.create(listId, { title: 'Send Anna the contract' })
      await tasks.change(made.id, { important: true })
      await tasks.remove((await tasks.create(listId, { title: 'Never sent' })).id)
      await tasks.change(named('Water the plants').id, { done: true })
      await tasks.remove(named('Back up the laptop').id)
      expect(reading.all().filter((t) => t.list === listId).map((t) => [t.title, t.important, Boolean(t.done)]).sort()).toEqual([
        ['Send Anna the contract', true, false],
        ['Water the plants', false, true],
      ])
      expect(heard).toEqual([`${account.email} can’t be reached. Dispatch makes your changes to its tasks once it can.`])
    } finally {
      vi.unstubAllGlobals()
    }
    await syncing.refreshNow(account.id)
    await settled()
    const ics = await onServer(path)
    expect(ics).toHaveLength(2)
    expect(ics.find((t) => t.includes('Send Anna the contract'))).toContain('PRIORITY:1')
    expect(ics.find((t) => t.includes('Water the plants'))).toContain('STATUS:COMPLETED')
    expect(reading.lists().find((l) => l.id === listId).waiting).toBe(false)
    expect(heard.at(-1)).toBe(`${account.email} is back. What you changed in its tasks meanwhile is done.`)
  })

  describe('while a change is being put', () => {
    /** Holds Dispatch's PUTs until `letGo()`; `reached` resolves once the first is sent. */
    function holdPuts() {
      let letGo
      let sent
      const held = new Promise((resolve) => (letGo = resolve))
      const reached = new Promise((resolve) => (sent = resolve))
      const answer = globalThis.fetch
      vi.stubGlobal('fetch', async (input, init) => {
        if (init?.method === 'PUT') (sent(), await held)
        return answer(input, init)
      })
      return { reached, letGo }
    }
    afterEach(() => vi.unstubAllGlobals())

    it('puts a change made meanwhile after it', async () => {
      await put(path, 'plants', todo('plants', 'Water the plants'))
      await syncing.refreshNow(account.id)
      const plants = reading.all().find((t) => t.title === 'Water the plants')
      const { reached, letGo } = holdPuts()
      await tasks.change(plants.id, { title: 'Water the plants on the balcony' })
      await reached
      await tasks.change(plants.id, { done: true })
      letGo()
      await settled()
      const [ics] = await onServer(path)
      expect(ics).toContain('SUMMARY:Water the plants on the balcony')
      expect(ics).toContain('STATUS:COMPLETED')
    })

    it('deletes a task deleted while it is being made', async () => {
      await syncing.refreshNow(account.id)
      const { reached, letGo } = holdPuts()
      const made = await tasks.create(ownList(), { title: 'Never kept' })
      await reached
      await tasks.remove(made.id)
      letGo()
      await settled()
      expect(await onServer(path)).toEqual([])
      expect(reading.all().map((t) => t.title)).not.toContain('Never kept')
    })
  })

  it('forgets an account’s lists when it goes', async () => {
    await syncing.refreshNow(account.id)
    expect(reading.lists().filter(mine).length).toBe(2)
    db.forget(account.id)
    expect(reading.lists().filter(mine).map((l) => l.id)).toEqual(['local'])
  })
})
