import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeTasks } from '../../test/fake-tasks.ts'

import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as oauth from '../accounts/oauth.ts'
import * as db from './db.ts'
import * as tasksFetching from './fetching.ts'
import * as tasksFiles from './files.ts'
import * as gtasks from './gtasks.ts'
import * as mstodo from './mstodo.ts'
import * as reading from './reading.ts'
import * as syncing from './syncing.ts'
import * as tasks from './tasks.ts'
import * as tasksWaiting from './waiting.ts'
import { forgetDown, settled } from './waiting.ts'

vi.mock('../accounts/oauth.ts', { spy: true })

// Google Tasks and To Do in memory, answering every request; `asked` keeps them, by method and path.
let fake
let asked
// While true, no server can be reached, as without a network.
let down
// What holds a request until it may go, given its method (see holdPosts).
let gate
beforeEach(() => {
  standIn(oauth, { accessToken: async () => 'token', hasScope: async () => true })
  fake = fakeTasks()
  asked = []
  down = false
  gate = null
  vi.stubGlobal('fetch', async (input, init) => {
    await gate?.(init?.method ?? 'GET')
    if (down) throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }) })
    const url = new URL(String(input))
    asked.push(`${init?.method ?? 'GET'} ${decodeURIComponent(url.pathname)}`)
    return fake.answer(url, init, 'me') ?? new Response('{}', { status: 404 })
  })
  db.open(mkdtempSync(join(tmpdir(), 'dispatch-tasks-')))
})
afterEach(async () => {
  down = false
  await settled()
  forgetDown()
  db.close()
  vi.unstubAllGlobals()
})

/** Holds every POST until `letGo()`; `reached` resolves once the first is sent. */
function holdPosts() {
  let letGo
  let sent
  const held = new Promise((resolve) => (letGo = resolve))
  const reached = new Promise((resolve) => (sent = resolve))
  gate = (method) => method === 'POST' && (sent(), held)
  return { reached, letGo }
}

const own = (account) => reading.lists().filter((l) => l.source === account.id)
const titles = (list = reading.all()) => list.map((t) => t.title).sort()
const named = (title) => reading.all().find((t) => t.title === title)

describe('Google Tasks', () => {
  let account
  let listId
  beforeEach(async () => {
    account = saveAccount({ kind: 'google', name: 'Me', email: `g-${Math.random()}@gmail.com`, tasks: true, imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } })
    fake.threads.set('18f2a9c4b7e1d3f0', '<q4@acme.de>')
    fake.addGoogle('me', {
      title: 'My Tasks',
      tasks: [
        { title: 'Slides for the offsite', due: '2026-10-23', steps: [{ title: 'Usage numbers', done: true }, { title: 'Ask Jonas' }] },
        { title: 'Check the cost estimate', thread: '18f2a9c4b7e1d3f0', subject: 'Q4 roadmap review' },
        { title: 'Back up the laptop', done: true },
      ],
    })
    await syncing.refreshNow(account.id)
    listId = own(account)[0].id
  })

  it('keeps no files, and says so', async () => {
    await expect(tasksFiles.attach(named('Slides for the offsite').id, { filename: 'a.txt', content: 'YQ==' })).rejects.toThrow('My Tasks keeps no files.')
  })

  it('renames and recolors a list in Dispatch alone, as a calendar is', async () => {
    tasks.changeList(listId, { name: 'Work', color: '#3B82F6' })
    await syncing.refreshNow(account.id)
    expect(own(account)[0]).toMatchObject({ name: 'Work', color: '#3b82f6' })
    expect(asked.filter((a) => !a.startsWith('GET'))).toEqual([])
    expect(tasks.changeList(listId, { name: ' ', color: null })).toMatchObject({ name: 'My Tasks', color: null })
  })

  it('shows the account’s lists and tasks with their steps', () => {
    expect(own(account)).toEqual([expect.objectContaining({ kind: 'google', name: 'My Tasks', keeps: { time: false, important: false, steps: true, reminder: false, repeat: false, files: false } })])
    expect(titles()).toEqual(['Ask Jonas', 'Back up the laptop', 'Check the cost estimate', 'Slides for the offsite', 'Usage numbers'])
    const slides = named('Slides for the offsite')
    expect(slides).toMatchObject({ due: '2026-10-23', done: null })
    expect(reading.all().filter((t) => t.parent === slides.id).map((t) => [t.title, Boolean(t.done)])).toEqual([
      ['Usage numbers', true],
      ['Ask Jonas', false],
    ])
  })

  it('lets a task assigned in Docs or Chat be changed but not deleted or moved', async () => {
    // Google lists those only when asked to.
    const google = fake.google.get('me')
    google.tasks.get(google.lists[0].id).push({ id: 'assigned-1', title: 'Review the proposal', status: 'needsAction', assignmentInfo: { surfaceType: 'DOCUMENT' }, updated: new Date().toISOString() })
    await syncing.refreshNow(account.id)
    const assigned = named('Review the proposal')
    expect(assigned).toMatchObject({ done: null, parent: null })
    expect((await tasks.change(assigned.id, { title: 'Review the proposal today', done: true })).done).toEqual(expect.any(String))
    expect(google.tasks.get(google.lists[0].id).find((t) => t.id === 'assigned-1')).toMatchObject({ title: 'Review the proposal today', status: 'completed' })
    await expect(tasks.remove(assigned.id)).rejects.toThrow('A task assigned to you in Docs or Chat is deleted where it was assigned. Tick it off instead.')
    await expect(tasks.change(assigned.id, { list: 'local' })).rejects.toThrow('A task assigned to you in Docs or Chat stays in its list.')
    await expect(tasks.change(assigned.id, { parent: named('Slides for the offsite').id })).rejects.toThrow('can’t be a step')
    await expect(tasks.create(listId, { title: 'Read it', parent: assigned.id })).rejects.toThrow('can’t have steps')
    await expect(tasks.change(named('Back up the laptop').id, { parent: assigned.id })).rejects.toThrow('can’t have steps')
    expect(google.tasks.get(google.lists[0].id).find((t) => t.id === 'assigned-1').deleted).toBeUndefined()
    expect(named('Review the proposal today')).toBeTruthy()
  })

  it('keeps a task’s place among those never put in order', async () => {
    const before = reading.all().map((t) => t.title)
    const google = fake.google.get('me').tasks.get(fake.google.get('me').lists[0].id)
    const first = google.find((t) => t.title === before[0])
    first.title = 'Changed on the phone'
    first.updated = new Date(Date.now() + 60_000).toISOString()
    await syncing.refreshNow(account.id)
    expect(reading.all().map((t) => t.title)).toEqual(['Changed on the phone', ...before.slice(1)])
  })

  it('sees a step moved elsewhere', async () => {
    const [list] = fake.google.get('me').lists
    const google = fake.google.get('me').tasks.get(list.id)
    for (const task of google) task.updated = '2026-01-01T00:00:00.000Z'
    delete google.find((t) => t.title === 'Ask Jonas').parent
    list.etag = 'moved on the phone'
    await syncing.refreshNow(account.id)
    expect(named('Ask Jonas').parent).toBeNull()
  })

  it('asks Google once for a list’s tasks while none changed', async () => {
    const google = fake.google.get('me').tasks.get(fake.google.get('me').lists[0].id)
    Object.assign(google.find((t) => t.title === 'Ask Jonas'), { title: 'Ask Jonas again', updated: new Date().toISOString() })
    const before = asked.length
    await syncing.refreshNow(account.id)
    expect(asked.slice(before).filter((a) => a.endsWith('/tasks'))).toHaveLength(1)
    expect(named('Ask Jonas again')).toBeTruthy()
  })

  it('refuses a name or notes longer than Google keeps without sending them', async () => {
    const sent = asked.length
    await expect(tasks.create(listId, { title: 'a'.repeat(1025) })).rejects.toThrow('A task’s name can be 1024 characters long here.')
    await expect(tasks.change(named('Ask Jonas').id, { notes: 'a'.repeat(8193) })).rejects.toThrow('A task’s notes can be 8192 characters long here.')
    expect(asked.slice(sent)).toEqual([])
    await tasks.change(named('Ask Jonas').id, { title: 'a'.repeat(1024), notes: 'a'.repeat(8192) })
    expect(named('a'.repeat(1024)).notes).toHaveLength(8192)
  })

  it('links a task Gmail made to its mail', () => {
    expect(named('Check the cost estimate').mail).toEqual({ messageId: '<q4@acme.de>', accountId: null, subject: 'Q4 roadmap review', from: null, address: null, date: null })
  })

  it('makes, changes and deletes tasks in Google', async () => {
    const mail = { messageId: '<renewal@acme.de>', accountId: account.id, subject: 'Contract renewal', from: 'Anna', date: '2026-10-20T10:00:00.000Z' }
    const made = await tasks.create(listId, { title: 'Send Anna the contract', due: '2026-10-23T10:00:00.000Z' }, { mail })
    expect(made).toMatchObject({ title: 'Send Anna the contract', due: '2026-10-23', mail })
    await settled()
    const google = fake.google.get('me').tasks.get(fake.google.get('me').lists[0].id)
    expect(google.find((t) => t.title === 'Send Anna the contract').due).toBe('2026-10-23T00:00:00.000Z')
    // Asked by the ID it had until Google made it, as a window that had it would.
    expect((await tasks.change(made.id, { done: true })).done).toEqual(expect.any(String))
    await settled()
    expect(google.find((t) => t.title === 'Send Anna the contract').status).toBe('completed')
    const slides = named('Slides for the offsite')
    expect((await tasks.change(made.id, { parent: slides.id })).parent).toBe(slides.id)
    await settled()
    expect(asked).toContain(`POST /tasks/v1/lists/${fake.google.get('me').lists[0].id}/tasks/${google.find((t) => t.title === 'Send Anna the contract').id}/move`)
    await tasks.remove(slides.id)
    expect(titles()).toEqual(['Back up the laptop', 'Check the cost estimate'])
    await settled()
    expect(titles()).toEqual(['Back up the laptop', 'Check the cost estimate'])
  })

  it('shows a change at once and tells the windows once Google has it', async () => {
    const told = []
    tasksWaiting.onWrite({ changed: (renamed) => told.push(renamed) })
    let letGo
    const held = new Promise((resolve) => (letGo = resolve))
    const answer = globalThis.fetch
    vi.stubGlobal('fetch', async (...args) => (await held, answer(...args)))
    const made = await tasks.create(listId, { title: 'Book the room' })
    expect(named('Book the room')).toMatchObject({ id: made.id })
    // Waiting a moment for an account that answers isn't waiting for one that can't be reached.
    expect(own(account)[0].waiting).toBe(false)
    letGo()
    await settled()
    const now = named('Book the room').id
    expect(now).not.toBe(made.id)
    expect(told).toContainEqual({ [made.id]: now })
    expect(fake.google.get('me').tasks.get(fake.google.get('me').lists[0].id).map((t) => t.title)).toContain('Book the room')
  })

  it('keeps what is changed while Google can’t be reached', async () => {
    const heard = []
    tasksWaiting.onWrite({ notice: (text) => heard.push(text) })
    const google = () => fake.google.get('me').tasks.get(fake.google.get('me').lists[0].id).filter((t) => !t.deleted)
    down = true
    const room = await tasks.create(listId, { title: 'Book the room', due: '2026-10-26' })
    await tasks.create(listId, { title: 'Ask for a projector', parent: room.id })
    await tasks.change(named('Slides for the offsite').id, { title: 'Slides for Friday', done: true })
    await tasks.remove(named('Back up the laptop').id)
    const shown = ['Ask Jonas', 'Ask for a projector', 'Book the room', 'Check the cost estimate', 'Slides for Friday', 'Usage numbers']
    expect(titles()).toEqual(shown)
    expect(named('Slides for Friday').done).toEqual(expect.any(String))
    expect(own(account)[0].waiting).toBe(true)
    expect(heard).toEqual([`${account.email} can’t be reached. Dispatch makes your changes to its tasks once it can.`])
    // Still offline, nothing is done, and nothing fetched takes it back.
    expect(await syncing.refreshNow(account.id)).toBe(false)
    expect(titles()).toEqual(shown)

    down = false
    // A round and Fetch again at once do it once.
    expect(await Promise.all([syncing.refreshNow(account.id), syncing.refreshNow(account.id)])).toEqual([true, true])
    expect(google().map((t) => t.title).sort()).toEqual(shown)
    expect(google().find((t) => t.title === 'Slides for Friday').status).toBe('completed')
    expect(google().find((t) => t.title === 'Ask for a projector').parent).toBe(google().find((t) => t.title === 'Book the room').id)
    expect(titles()).toEqual(shown)
    expect(named('Book the room').id).not.toBe(room.id)
    expect(named('Ask for a projector').parent).toBe(named('Book the room').id)
    expect(own(account)[0].waiting).toBe(false)
    expect(heard.at(-1)).toBe(`${account.email} is back. What you changed in its tasks meanwhile is done.`)
  })

  it('keeps of a task only what Google keeps, while it can’t be reached too', async () => {
    down = true
    const made = await tasks.create(listId, { title: 'Pay rent', due: '2026-10-26T09:00:00.000Z', important: true, remind: '2026-10-26T08:00:00.000Z', repeat: 'FREQ=MONTHLY' })
    expect(made).toMatchObject({ due: '2026-10-26', important: false, remind: null, repeat: null })
    await tasks.change(named('Check the cost estimate').id, { important: true })
    expect(named('Check the cost estimate').important).toBe(false)
  })

  it('refuses to move in a task with what Google keeps none of, as it does a task with files', async () => {
    const starred = await tasks.create('local', { title: 'Renew passport', important: true })
    await expect(tasks.change(starred.id, { list: listId })).rejects.toThrow('My Tasks keeps no stars, and this task has one.')
    const repeating = await tasks.create('local', { title: 'Water plants', repeat: 'FREQ=WEEKLY' })
    await expect(tasks.change(repeating.id, { list: listId })).rejects.toThrow('My Tasks keeps no repeats, and this task has one.')
    expect(reading.task(starred.id)).toMatchObject({ list: 'local' })
  })

  it('never sends a task made and deleted while offline', async () => {
    const heard = []
    tasksWaiting.onWrite({ notice: (text, alert) => heard.push([text, Boolean(alert)]) })
    down = true
    const made = await tasks.create(listId, { title: 'Water the plants' })
    await settled()
    await tasks.change(made.id, { important: true })
    await tasks.remove(made.id)
    await tasks.change(named('Check the cost estimate').id, { title: 'Check the estimate' })
    // Meanwhile, the phone deletes it.
    fake.google.get('me').tasks.get(fake.google.get('me').lists[0].id).find((t) => t.title === 'Check the cost estimate').deleted = true
    down = false
    asked.length = 0
    await syncing.refreshNow(account.id)
    expect(asked.filter((a) => a.startsWith('POST'))).toEqual([])
    expect(titles()).toEqual(['Ask Jonas', 'Back up the laptop', 'Slides for the offsite', 'Usage numbers'])
    expect(heard.at(-1)).toEqual([`${account.email} would not do this: Change “Check the cost estimate” (Not found.).`, true])
  })

  it('deletes a task deleted while Google is making it', async () => {
    const { reached, letGo } = holdPosts()
    const made = await tasks.create(listId, { title: 'Never kept' })
    await reached
    await tasks.remove(made.id)
    expect(titles()).not.toContain('Never kept')
    letGo()
    await settled()
    const google = fake.google.get('me').tasks.get(fake.google.get('me').lists[0].id)
    expect(google.filter((t) => t.title === 'Never kept' && !t.deleted)).toEqual([])
    expect(titles()).not.toContain('Never kept')
  })

  it('keeps a change made while a fetch waits for Google’s answer', async () => {
    // The phone changed it too, so the fetch brings it as Google has it.
    Object.assign(fake.google.get('me').tasks.get(fake.google.get('me').lists[0].id).find((t) => t.title === 'Check the cost estimate'), { notes: 'From the phone', updated: new Date().toISOString() })
    let begun
    let answer
    let change
    const started = new Promise((resolve) => (begun = resolve))
    const answered = new Promise((resolve) => (answer = resolve))
    const changed = new Promise((resolve) => (change = resolve))
    gate = (method) => (method === 'GET' ? (begun(), answered) : method === 'PATCH' && changed)
    const fetching = tasksFetching.refresh(listId)
    await started
    await tasks.change(named('Check the cost estimate').id, { title: 'Check the estimate' })
    answer()
    await fetching
    const shown = titles()
    change()
    expect(shown).toContain('Check the estimate')
    await settled()
    expect(titles()).toContain('Check the estimate')
  })

  it('fetches what changed in Google since', async () => {
    const google = fake.google.get('me').tasks.get(fake.google.get('me').lists[0].id)
    google.find((t) => t.title === 'Back up the laptop').deleted = true
    Object.assign(google.find((t) => t.title === 'Check the cost estimate'), { title: 'Check the estimate', updated: new Date().toISOString() })
    google.find((t) => t.title === 'Back up the laptop').updated = new Date().toISOString()
    expect(await tasksFetching.refresh(listId)).toBe(true)
    expect(asked.at(-1)).toMatch(/^GET \/tasks\/v1\/lists\/.+\/tasks$/)
    expect(titles()).toEqual(['Ask Jonas', 'Check the estimate', 'Slides for the offsite', 'Usage numbers'])
  })

  it('asks to sign in again while Google has not allowed the account’s tasks', async () => {
    oauth.hasScope.mockImplementation(async () => false)
    await expect(gtasks.checkAccess(account)).rejects.toMatchObject({ access: 'google', permission: 'tasks' })
  })
})

describe('Microsoft To Do', () => {
  let account
  let listId
  beforeEach(async () => {
    account = saveAccount({ kind: 'microsoft', name: 'Me', email: `m-${Math.random()}@outlook.com`, tasks: true, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
    fake.addMicrosoft('me', { name: 'Flagged email', flagged: true, tasks: [{ title: 'Re: Lunch' }] })
    fake.addMicrosoft('me', {
      name: 'Tasks',
      tasks: [
        { title: 'Send the receipts', due: '2026-10-20', important: true },
        { title: 'Slides for the offsite', steps: [{ title: 'Usage numbers', done: true }, { title: 'Ask Jonas' }] },
        { title: 'Check the cost estimate', messageId: '<q4@acme.de>', subject: 'Q4 roadmap review' },
      ],
    })
    await syncing.refreshNow(account.id)
    listId = own(account)[0].id
  })

  const todo = () => fake.microsoft.get('me').tasks.get(fake.microsoft.get('me').lists[1].id)

  it('shows the account’s lists but Flagged email', () => {
    expect(own(account).map((l) => [l.name, l.kind, l.keeps])).toEqual([['Tasks', 'microsoft', { time: false, important: true, steps: true, reminder: true, repeat: true, files: true }]])
    expect(named('Send the receipts')).toMatchObject({ due: '2026-10-20', important: true })
    const slides = named('Slides for the offsite')
    expect(reading.all().filter((t) => t.parent === slides.id).map((t) => [t.title, Boolean(t.done)])).toEqual([
      ['Usage numbers', true],
      ['Ask Jonas', false],
    ])
    expect(named('Check the cost estimate').mail).toMatchObject({ messageId: '<q4@acme.de>', subject: 'Q4 roadmap review' })
  })

  it('misses no task added while a list is first fetched', async () => {
    const errands = fake.addMicrosoft('me', { name: 'Errands', tasks: [{ title: 'Post the parcel' }] })
    const fetching = globalThis.fetch
    let added = false
    vi.stubGlobal('fetch', async (input, init) => {
      const answer = await fetching(input, init)
      // The phone adds one as soon as Graph has answered for the list the first time.
      if (!added && String(input).includes(`/lists/${errands}/tasks`)) {
        added = true
        await fetching(`https://graph.microsoft.com/v1.0/me/todo/lists/${errands}/tasks`, { method: 'POST', body: JSON.stringify({ title: 'Buy stamps' }) })
      }
      return answer
    })
    await syncing.refreshNow(account.id)
    await syncing.refreshNow(account.id)
    expect(named('Post the parcel')).toBeTruthy()
    expect(named('Buy stamps')).toBeTruthy()
  })

  it('makes a task from mail with the mail linked in To Do', async () => {
    const mail = { messageId: '<renewal@acme.de>', accountId: account.id, subject: 'Contract renewal', from: 'Anna', date: null }
    const made = await tasks.create(listId, { title: 'Send Anna the contract', important: true }, { mail })
    expect(made).toMatchObject({ important: true, mail })
    await settled()
    expect(todo().find((t) => t.title === 'Send Anna the contract').linkedResources).toEqual([expect.objectContaining({ applicationName: 'Dispatch', externalId: '<renewal@acme.de>', displayName: 'Contract renewal' })])
  })

  it('adds, ticks and deletes steps as checklist items', async () => {
    const slides = named('Slides for the offsite')
    const step = await tasks.create(listId, { title: 'Book the room', parent: slides.id })
    expect(step.parent).toBe(slides.id)
    await settled()
    expect(todo().find((t) => t.title === 'Slides for the offsite').checklistItems.map((i) => i.displayName)).toEqual(['Usage numbers', 'Ask Jonas', 'Book the room'])
    expect((await tasks.change(step.id, { done: true })).done).toEqual(expect.any(String))
    await tasks.remove(step.id)
    await settled()
    expect(todo().find((t) => t.title === 'Slides for the offsite').checklistItems).toHaveLength(2)
    const receipts = named('Send the receipts')
    const moved = await tasks.change(receipts.id, { parent: slides.id })
    expect(moved).toMatchObject({ title: 'Send the receipts', parent: slides.id })
    await settled()
    expect(todo().map((t) => t.title)).not.toContain('Send the receipts')
  })

  it('adds and ticks steps while To Do can’t be reached', async () => {
    down = true
    const slides = named('Slides for the offsite')
    const step = await tasks.create(listId, { title: 'Book the room', parent: slides.id })
    await tasks.change(step.id, { done: true })
    const added = await tasksFiles.attach(slides.id, { filename: 'a.txt', content: 'YQ==' })
    expect(added.attachments).toEqual([{ id: expect.any(String), name: 'a.txt', type: 'application/octet-stream', size: 1, adding: true }])
    expect((await tasksFiles.file(added.attachments[0].id)).content.toString()).toBe('a')
    // What was tried while To Do was away has found it so: what waits is tried at the next fetch.
    await settled()
    down = false
    await syncing.refreshNow(account.id)
    await settled()
    expect(named('Slides for the offsite').attachments).toEqual([{ id: expect.any(String), name: 'a.txt', type: 'application/octet-stream', size: 1 }])
    expect(todo().find((t) => t.title === 'Slides for the offsite').attachments).toHaveLength(1)
    expect(todo().find((t) => t.title === 'Slides for the offsite').checklistItems.map((i) => [i.displayName, i.isChecked])).toEqual([
      ['Usage numbers', true],
      ['Ask Jonas', false],
      ['Book the room', true],
    ])
    expect(reading.all().filter((t) => t.parent === slides.id).map((t) => [t.title, Boolean(t.done)])).toEqual([
      ['Usage numbers', true],
      ['Ask Jonas', false],
      ['Book the room', true],
    ])
  })

  it('keeps both of two files added one after the other', async () => {
    const receipts = named('Send the receipts')
    await tasksFiles.attach(receipts.id, { filename: 'lunch.txt', content: 'YQ==' })
    await tasksFiles.attach(receipts.id, { filename: 'taxi.txt', content: 'Yg==' })
    await settled()
    expect(todo().find((t) => t.title === 'Send the receipts').attachments.map((f) => f.name)).toEqual(['lunch.txt', 'taxi.txt'])
    expect(named('Send the receipts').attachments.map((f) => f.name)).toEqual(['lunch.txt', 'taxi.txt'])
  })

  it('keeps a task’s files in To Do', async () => {
    const receipts = named('Send the receipts')
    const content = Buffer.from('lunch, 14,50').toString('base64')
    const added = await tasksFiles.attach(receipts.id, { filename: 'receipt.txt', contentType: 'text/plain', content })
    expect(added.attachments).toEqual([{ id: expect.any(String), name: 'receipt.txt', type: 'text/plain', size: 12, adding: true }])
    await settled()
    expect(todo().find((t) => t.title === 'Send the receipts').attachments).toHaveLength(1)
    const [kept] = named('Send the receipts').attachments
    expect(kept).toEqual({ id: expect.any(String), name: 'receipt.txt', type: 'text/plain', size: 12 })
    asked.length = 0
    expect((await tasksFiles.file(kept.id)).content.toString()).toBe('lunch, 14,50')
    expect(asked).toHaveLength(1)
    // Another Mac's file shows after the list is fetched.
    await tasksFetching.refresh(listId)
    expect(named('Send the receipts').attachments).toHaveLength(1)
    // Once fetched, it is kept, also when the list is fetched again.
    asked.length = 0
    expect((await tasksFiles.file(named('Send the receipts').attachments[0].id)).content.toString()).toBe('lunch, 14,50')
    expect(asked).toEqual([])
    expect((await tasksFiles.detach(receipts.id, kept.id)).attachments).toEqual([])
    await settled()
    expect(todo().find((t) => t.title === 'Send the receipts').attachments).toEqual([])
  })

  it('never adds a file taken away while it was being added', async () => {
    down = true
    const receipts = named('Send the receipts')
    const added = await tasksFiles.attach(receipts.id, { filename: 'receipt.txt', content: 'YQ==' })
    await settled()
    expect((await tasksFiles.detach(receipts.id, added.attachments[0].id)).attachments).toEqual([])
    down = false
    asked.length = 0
    await syncing.refreshNow(account.id)
    expect(asked.filter((a) => !a.startsWith('GET'))).toEqual([])
  })

  it('takes away a file taken away while To Do is adding it', async () => {
    const receipts = named('Send the receipts')
    const { reached, letGo } = holdPosts()
    const added = await tasksFiles.attach(receipts.id, { filename: 'receipt.txt', content: 'YQ==' })
    await reached
    await tasksFiles.detach(receipts.id, added.attachments[0].id)
    letGo()
    await settled()
    expect(todo().find((t) => t.title === 'Send the receipts').attachments).toEqual([])
    expect(named('Send the receipts').attachments).toEqual([])
  })

  it('refuses a file larger than To Do takes in one go', async () => {
    const receipts = named('Send the receipts')
    await expect(tasksFiles.attach(receipts.id, { filename: 'big.bin', content: Buffer.alloc(mstodo.LARGEST + 1).toString('base64') })).rejects.toThrow('too large for Tasks')
  })

  it('fetches by the delta link what changed in To Do since', async () => {
    const list = fake.microsoft.get('me').lists[1].id
    const request = (path, method, body) => fake.answer(new URL(`https://graph.microsoft.com/v1.0/me/todo/lists/${list}/tasks${path}`), { method, body: body && JSON.stringify(body) }, 'me')
    request('', 'POST', { title: 'Water the plants' })
    request(`/${todo().find((t) => t.title === 'Send the receipts').id}`, 'DELETE')
    expect(await tasksFetching.refresh(listId)).toBe(true)
    expect(asked.some((a) => a.endsWith('/tasks/delta'))).toBe(true)
    expect(titles()).toEqual(['Ask Jonas', 'Check the cost estimate', 'Slides for the offsite', 'Usage numbers', 'Water the plants'])
  })

  it('asks to sign in again while Microsoft refuses a token', async () => {
    oauth.accessToken.mockImplementation(async () => {
      throw new Error('AADSTS65001: The user or administrator has not consented.')
    })
    await expect(mstodo.checkAccess(account)).rejects.toMatchObject({ access: 'microsoft', permission: 'tasks' })
  })
})

describe('an account whose tasks are no longer shown', () => {
  it('loses its lists when asked which it has', async () => {
    const account = saveAccount({ kind: 'google', name: 'Me', email: `x-${Math.random()}@gmail.com`, tasks: true, imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } })
    fake.addGoogle('me', { title: 'My Tasks', tasks: [{ title: 'One' }] })
    await syncing.refreshNow(account.id)
    expect(own(account)).toHaveLength(1)
    saveAccount({ ...account, tasks: false })
    await syncing.refreshNow(account.id)
    expect(own(account)).toEqual([])
  })
})

describe('reminders in To Do', () => {
  it('reads and writes a task’s reminder', async () => {
    const account = saveAccount({ kind: 'microsoft', name: 'Me', email: `r-${Math.random()}@outlook.com`, tasks: true, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
    fake.addMicrosoft('me', { name: 'Tasks', tasks: [{ title: 'Check in' }] })
    await syncing.refreshNow(account.id)
    const made = named('Check in')
    expect((await tasks.change(made.id, { remind: '2026-10-23T16:00:00.000Z' })).remind).toBe('2026-10-23T16:00:00.000Z')
    await settled()
    const todo = fake.microsoft.get('me').tasks.get(fake.microsoft.get('me').lists[0].id)[0]
    expect(todo).toMatchObject({ isReminderOn: true, reminderDateTime: { dateTime: '2026-10-23T16:00:00.000', timeZone: 'UTC' } })
    expect((await tasks.change(made.id, { remind: null })).remind).toBeNull()
  })
})

describe('notes in To Do', () => {
  it('reads notes To Do keeps as HTML as their text', async () => {
    const account = saveAccount({ kind: 'microsoft', name: 'Me', email: `h-${Math.random()}@outlook.com`, tasks: true, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
    fake.addMicrosoft('me', { name: 'Tasks', tasks: [{ title: 'Order parts' }] })
    fake.microsoft.get('me').tasks.get(fake.microsoft.get('me').lists[0].id)[0].body = { contentType: 'html', content: '<p>Bold is written &amp;lt;b&amp;gt;</p><p>Ask Jonas</p>' }
    await syncing.refreshNow(account.id)
    expect(named('Order parts').notes).toBe('Bold is written &lt;b&gt;\n\nAsk Jonas')
  })
})

describe('repeating in To Do', () => {
  it('writes a repeat as To Do’s pattern and leaves the next one to To Do', async () => {
    const account = saveAccount({ kind: 'microsoft', name: 'Me', email: `p-${Math.random()}@outlook.com`, tasks: true, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
    fake.addMicrosoft('me', { name: 'Tasks', tasks: [{ title: 'Water the plants', due: '2026-10-23' }] })
    await syncing.refreshNow(account.id)
    const plants = named('Water the plants')
    expect((await tasks.change(plants.id, { repeat: 'FREQ=WEEKLY' })).repeat).toBe('FREQ=WEEKLY')
    await settled()
    const todo = fake.microsoft.get('me').tasks.get(fake.microsoft.get('me').lists[0].id)
    expect(todo[0].recurrence).toEqual({ pattern: { type: 'weekly', interval: 1, daysOfWeek: ['friday'], firstDayOfWeek: 'monday' }, range: { type: 'noEnd', startDate: '2026-10-23' } })
    const done = await tasks.change(plants.id, { done: true })
    expect(done.next).toBeUndefined()
    await settled()
    expect(reading.all().filter((t) => t.title === 'Water the plants').map((t) => [t.due, Boolean(t.done)])).toEqual([
      ['2026-10-23', true],
      ['2026-10-30', false],
    ])
  })

  // Graph's recurrencePattern and recurrenceRange, as its documentation has them.
  const range = (more = {}) => ({ type: 'noEnd', startDate: '2026-10-23', recurrenceTimeZone: 'UTC', ...more })
  const patterns = [
    ['Gym', { type: 'weekly', interval: 1, daysOfWeek: ['monday', 'wednesday', 'friday'], firstDayOfWeek: 'sunday', index: 'first', month: 0, dayOfMonth: 0 }, range(), 'FREQ=WEEKLY;BYDAY=MO,WE,FR'],
    ['Standup', { type: 'weekly', interval: 1, daysOfWeek: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'], firstDayOfWeek: 'sunday' }, range({ type: 'numbered', numberOfOccurrences: 20 }), 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=20'],
    ['Payroll', { type: 'weekly', interval: 2, daysOfWeek: ['thursday'], firstDayOfWeek: 'monday' }, range({ type: 'endDate', endDate: '2026-12-31' }), 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TH;WKST=MO;UNTIL=20261231'],
    ['Rent', { type: 'absoluteMonthly', interval: 1, dayOfMonth: 15, daysOfWeek: [], index: 'first', month: 0 }, range(), 'FREQ=MONTHLY;BYMONTHDAY=15'],
    ['Breakfast', { type: 'relativeMonthly', interval: 1, daysOfWeek: ['monday'], index: 'first' }, range(), 'FREQ=MONTHLY;BYDAY=1MO'],
    ['Invoices', { type: 'relativeMonthly', interval: 1, daysOfWeek: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], index: 'last' }, range(), 'FREQ=MONTHLY;BYDAY=SU,MO,TU,WE,TH,FR,SA;BYSETPOS=-1'],
    ['Taxes', { type: 'absoluteYearly', interval: 1, month: 3, dayOfMonth: 15 }, range(), 'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15'],
    ['Thanksgiving', { type: 'relativeYearly', interval: 1, month: 11, daysOfWeek: ['thursday'], index: 'fourth' }, range(), 'FREQ=YEARLY;BYMONTH=11;BYDAY=4TH'],
    ['Water', { type: 'daily', interval: 3, daysOfWeek: [], firstDayOfWeek: 'sunday', index: 'first', month: 0, dayOfMonth: 0 }, range(), 'FREQ=DAILY;INTERVAL=3'],
  ]

  it('reads the days, the place in the month and the end of To Do’s patterns', async () => {
    const account = saveAccount({ kind: 'microsoft', name: 'Me', email: `q-${Math.random()}@outlook.com`, tasks: true, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
    fake.addMicrosoft('me', { name: 'Tasks', tasks: patterns.map(([title, pattern, range]) => ({ title, due: '2026-10-23', recurrence: { pattern, range } })) })
    await syncing.refreshNow(account.id)
    expect(patterns.map(([title]) => [title, named(title).repeat])).toEqual(patterns.map(([title, , , rule]) => [title, rule]))
  })

  it('writes a whole rule back as the pattern it was read from', async () => {
    const account = saveAccount({ kind: 'microsoft', name: 'Me', email: `w-${Math.random()}@outlook.com`, tasks: true, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
    fake.addMicrosoft('me', { name: 'Tasks', tasks: [{ title: 'Chore', due: '2026-10-23' }] })
    await syncing.refreshNow(account.id)
    const chore = named('Chore')
    const todo = () => fake.microsoft.get('me').tasks.get(fake.microsoft.get('me').lists[0].id)[0].recurrence
    const pick = ({ type, interval, daysOfWeek, dayOfMonth, month, index, firstDayOfWeek }) => Object.fromEntries(Object.entries({ type, interval, daysOfWeek, dayOfMonth, month, index, firstDayOfWeek }).filter(([, v]) => v !== undefined))
    for (const [, pattern, given, rule] of patterns) {
      await tasks.change(chore.id, { repeat: rule })
      await settled()
      expect(named('Chore').repeat).toBe(rule)
      const { daysOfWeek, dayOfMonth, month, index, firstDayOfWeek, ...rest } = pick(pattern)
      const written = pick(todo().pattern)
      expect(written).toMatchObject(rest)
      if (daysOfWeek?.length) expect(written.daysOfWeek).toEqual(daysOfWeek)
      if (pattern.type.includes('Monthly') || pattern.type.includes('Yearly')) {
        if (pattern.type.startsWith('absolute')) expect(written.dayOfMonth).toBe(dayOfMonth)
        else expect(written.index).toBe(index)
      }
      if (pattern.type.includes('Yearly')) expect(written.month).toBe(month)
      if (rule.includes('WKST')) expect(written.firstDayOfWeek).toBe(firstDayOfWeek)
      const { recurrenceTimeZone, ...end } = given
      expect(todo().range).toEqual(end)
    }
    // Every weekday, as Dispatch reads it from CalDAV, is a weekly pattern in To Do; the last day of the month a relative one.
    await tasks.change(chore.id, { repeat: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR' })
    await settled()
    expect(todo().pattern).toMatchObject({ type: 'weekly', interval: 1, daysOfWeek: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] })
    await tasks.change(chore.id, { repeat: 'FREQ=MONTHLY;BYMONTHDAY=-1' })
    await settled()
    expect(todo().pattern).toMatchObject({ type: 'relativeMonthly', index: 'last', daysOfWeek: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] })
  })
})
