import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { remindersFile } from '../../test/fake-reminders.ts'

const { saveAccount } = await import('../accounts/accounts.ts')
const tasks = await import('./tasks.ts')
const reading = await import('./reading.ts')
const tasksSources = await import('./sources.ts')
const db = await import('./db.ts')
const syncing = await import('./syncing.ts')
const reminders = await import('./reminders.ts')
const { messageOfLink } = await import('../text/addresses.ts')

// Reminders as test/fake-reminders.ts answers in the helper's place, from a file each test writes.
let file
const state = () => JSON.parse(readFileSync(file, 'utf8'))
const stored = (title) => state().lists.flatMap((l) => l.reminders).find((r) => r.title === title)
const own = () => reading.lists().filter((l) => l.source === tasksSources.REMINDERS)
const named = (title) => reading.all().find((t) => t.title === title)

// Reminders done over a month ago aren't read.
const YESTERDAY = new Date(Date.now() - 86_400_000).toISOString()
const LISTS = [
  {
    remote: 'CAL-HOME',
    name: 'Home',
    color: '#ff9500',
    reminders: [
      { remote: 'R1', title: 'Water the plants', notes: 'The big one too', due: '2026-10-23', important: true, done: null, created: '2026-10-20T08:00:00.000Z', remind: '2026-10-23T07:00:00.000Z', repeat: 'FREQ=WEEKLY', url: null },
      { remote: 'R2', title: 'Call the dentist', notes: '', due: '2026-10-24T13:30:00.000Z', important: false, done: null, created: '2026-10-20T08:00:00.000Z', remind: null, repeat: null, url: null },
    ],
  },
  {
    remote: 'CAL-WORK',
    name: 'Work',
    color: '#007aff',
    reminders: [
      { remote: 'R3', title: 'Answer Anna', notes: '', due: null, important: false, done: null, created: '2026-10-20T08:00:00.000Z', remind: null, repeat: null, url: 'message://%3Cq4@acme.de%3E' },
      { remote: 'R4', title: 'Send the invoice', notes: '', due: null, important: false, done: YESTERDAY, created: '2026-10-19T08:00:00.000Z', remind: null, repeat: null, url: 'mid:inv%40acme.de' },
    ],
  },
]

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-reminders-'))
  file = remindersFile(join(dir, 'reminders.json'), { lists: structuredClone(LISTS) })
  vi.stubEnv('DISPATCH_REMINDERS_HELPER', fileURLToPath(new URL('../../test/fake-reminders.ts', import.meta.url)))
  vi.stubEnv('DISPATCH_FAKE_REMINDERS', file)
  db.open(dir)
})
afterEach(async () => {
  syncing.stop()
  await syncing.showReminders(false)
  db.close()
  vi.unstubAllEnvs()
})

describe('Apple’s Reminders', () => {
  it('shows Reminders’ lists after the accounts’ and the one on this Mac, keeping no steps', async () => {
    const account = saveAccount({ kind: 'google', name: 'Me', email: `g-${Math.random()}@gmail.com`, tasks: true, imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } })
    expect(own()).toEqual([])
    await syncing.showReminders(true)
    expect(own()).toEqual([
      expect.objectContaining({ source: 'reminders', kind: 'reminders', name: 'Home', color: '#ff9500', writable: true, keeps: { time: true, important: true, steps: false, reminder: true, repeat: true, files: false } }),
      expect.objectContaining({ name: 'Work', color: '#007aff' }),
    ])
    const sources = reading.lists().map((l) => l.source)
    expect(sources.indexOf('local')).toBeGreaterThan(sources.lastIndexOf(account.id))
    expect(sources.at(-1)).toBe('reminders')
  })

  it('reads a reminder’s day or time, reminder, repeat, importance and the mail it links to', async () => {
    await syncing.showReminders(true)
    expect(named('Water the plants')).toMatchObject({ notes: 'The big one too', due: '2026-10-23', important: true, remind: '2026-10-23T07:00:00.000Z', repeat: 'FREQ=WEEKLY', mail: null })
    expect(named('Call the dentist')).toMatchObject({ due: '2026-10-24T13:30:00.000Z', remind: null })
    // Apple's Mail links as message:, CalDAV's tasks as mid:; both open the conversation here.
    expect(named('Answer Anna').mail).toMatchObject({ messageId: '<q4@acme.de>' })
    expect(named('Send the invoice')).toMatchObject({ done: YESTERDAY, mail: { messageId: '<inv@acme.de>' } })
  })

  it('makes, changes and deletes reminders, linking mail as Apple’s Mail does', async () => {
    await syncing.showReminders(true)
    const [home] = own()
    const made = await tasks.create(home.id, { title: 'Pick up the parcel', due: '2026-10-25T16:00:00.000Z', important: true }, { mail: { messageId: '<parcel@post.de>', subject: 'Your parcel' } })
    expect(made).toMatchObject({ list: home.id, title: 'Pick up the parcel', due: '2026-10-25T16:00:00.000Z', important: true, mail: { messageId: '<parcel@post.de>' } })
    expect(stored('Pick up the parcel')).toMatchObject({ due: '2026-10-25T16:00:00.000Z', important: true, url: 'message://%3Cparcel%40post.de%3E' })

    await tasks.change(made.id, { title: 'Pick up the parcel at the post office', remind: '2026-10-25T15:00:00.000Z' })
    expect(stored('Pick up the parcel at the post office')).toMatchObject({ remind: '2026-10-25T15:00:00.000Z' })

    await tasks.remove(made.id)
    expect(stored('Pick up the parcel at the post office')).toBeUndefined()
    expect(named('Pick up the parcel at the post office')).toBeUndefined()
  })

  it('makes the next of a repeating reminder ticked off, and the one done repeats no more', async () => {
    await syncing.showReminders(true)
    const done = await tasks.change(named('Water the plants').id, { done: true })
    expect(done.next).toEqual(expect.any(String))
    const all = state().lists[0].reminders.filter((r) => r.title === 'Water the plants')
    expect(all).toEqual([expect.objectContaining({ done: expect.any(String), repeat: null }), expect.objectContaining({ done: null, repeat: 'FREQ=WEEKLY', important: true })])
  })

  it('keeps the whole rule of a reminder ticked off: its days and when it ends', async () => {
    const lists = structuredClone(LISTS)
    // Due today, as ten occurrences from a fixed day run out within weeks.
    Object.assign(lists[0].reminders[0], { due: new Date().toLocaleDateString('sv'), repeat: 'FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=10' })
    remindersFile(file, { lists })
    await syncing.showReminders(true)
    expect(named('Water the plants').repeat).toBe('FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=10')
    await tasks.change(named('Water the plants').id, { done: true })
    const all = state().lists[0].reminders.filter((r) => r.title === 'Water the plants')
    expect(all.map((r) => [r.done ? 'done' : 'next', r.repeat])).toEqual([
      ['done', null],
      ['next', expect.stringMatching(/^FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=\d$/)],
    ])
  })

  it('makes a step a reminder of its own, as Reminders has no steps to give', async () => {
    await syncing.showReminders(true)
    const task = named('Call the dentist')
    const step = await tasks.create(task.list, { title: 'Find the card', parent: task.id })
    expect(step).toMatchObject({ title: 'Find the card', parent: null })
    expect(stored('Find the card')).toBeDefined()
  })

  it('moves a task from the list on this Mac into Reminders', async () => {
    await syncing.showReminders(true)
    const local = await tasks.create('local', { title: 'Renew the passport', due: '2026-11-02' })
    const [, work] = own()
    const moved = await tasks.change(local.id, { list: work.id })
    expect(moved).toMatchObject({ list: work.id, title: 'Renew the passport', due: '2026-11-02' })
    expect(stored('Renew the passport')).toBeDefined()
  })

  it('shows no lists while macOS refuses, and says so when asked', async () => {
    remindersFile(file, { access: 'denied', lists: LISTS })
    await syncing.showReminders(true)
    expect(own()).toEqual([])
    expect(await reminders.status()).toBe('denied')
    await expect(reminders.lists()).rejects.toMatchObject({ reminders: 'access', status: 403 })
  })

  it('asks macOS once, and takes its answer', async () => {
    remindersFile(file, { access: 'notDetermined', grant: 'denied', lists: LISTS })
    expect(await reminders.ask()).toBe('denied')
    expect(await reminders.ask()).toBe('denied')
  })

  it('forgets Reminders’ lists when no longer shown, which stay in Reminders', async () => {
    await syncing.showReminders(true)
    await syncing.showReminders(false)
    expect(own()).toEqual([])
    expect(named('Water the plants')).toBeUndefined()
    expect(stored('Water the plants')).toBeDefined()
  })

  it('fetches again as soon as Reminders changes', async () => {
    const changed = vi.fn()
    syncing.start(changed)
    await syncing.showReminders(true)
    // Another device adds one through iCloud; Reminders says so.
    const now = state()
    now.lists[1].reminders.push({ remote: 'R9', title: 'Book the train', notes: '', due: null, important: false, done: null, created: new Date().toISOString(), remind: null, repeat: null, url: null })
    writeFileSync(file, JSON.stringify(now))
    await vi.waitFor(() => expect(named('Book the train')).toBeDefined(), { timeout: 5000, interval: 100 })
    expect(changed).toHaveBeenCalled()
  })
})

describe('Mail’s links', () => {
  it('writes a Message-ID as Mail’s message: link, and reads that and mid:', () => {
    expect(reminders.urlOf('<a.b@c.de>')).toBe('message://%3Ca.b%40c.de%3E')
    expect(messageOfLink(reminders.urlOf('<a.b@c.de>'))).toBe('<a.b@c.de>')
    expect(messageOfLink('message:%3Cx@y%3E')).toBe('<x@y>')
    expect(messageOfLink('mid:x%40y')).toBe('<x@y>')
    expect(messageOfLink('https://example.com')).toBeNull()
    expect(messageOfLink(null)).toBeNull()
  })
})
