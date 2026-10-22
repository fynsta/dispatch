import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { account, FakeServer, mail } from '../../test/fake-backend'
import type { Task } from './api'
import { App } from './App'

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Weber', address: 'anna@acme.de' }

// Tasks work from today, whenever the tests run: these are days around today, here.
const today = new Date()
const dayOf = (days: number) => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const task = (id: string, title: string, fields: Partial<Task> = {}): Task => ({ id, list: 'local', title, notes: '', due: null, important: false, done: null, parent: null, created: `2026-10-0${id.length}T09:00:00.000Z`, mail: null, ...fields })

function withTasks() {
  const roadmap = mail({ subject: 'Re: Q4 roadmap review', from: anna })
  const lunch = mail({ subject: 'Lunch on Friday?', from: anna })
  const server = new FakeServer({ accounts: [me], mail: [roadmap, lunch] })
  server.tasks = [
    task('t1', 'Check the cost estimate', { due: dayOf(-2), mail: { messageId: roadmap.messageId!, accountId: 'a1', subject: 'Q4 roadmap review', from: 'Anna Weber', date: roadmap.date } }),
    task('t22', 'Make the passport appointment', { due: dayOf(0), important: true }),
    task('t333', 'Slides for the offsite', { due: dayOf(1) }),
    task('t4444', 'Read Lea’s notes'),
    task('t55555', 'Usage numbers', { parent: 't333', done: new Date().toISOString() }),
  ]
  return server
}

async function start(given = withTasks()) {
  server = given
  server.install()
  render(<App />)
  await waitFor(() => expect(document.querySelector('.row')).toBeTruthy())
  return server
}

const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const go = (key: string) => (press('g'), press(key))
const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
const groups = () => [...document.querySelectorAll('.task-group')].map((n) => n.textContent?.replace(/\s+/g, ' ').trim())
const picked = () => document.querySelector('.tasks-list .task[data-selected] .task-title')?.textContent
const toast = () => screen.getByRole('status')
let server: FakeServer
/** What was asked to change the task `id`, first first. */
const patches = (id: string) => server.calls.filter((c) => c.method === 'PATCH' && c.path === `tasks/${id}`)

async function openTasks(server?: FakeServer) {
  const s = await start(server)
  go('k')
  await waitFor(() => expect(rows().length).toBeGreaterThan(0))
  return s
}

afterEach(() => {
  try {
    localStorage.clear()
  } catch {
    // Without storage, the last list is not remembered.
  }
})

describe('the Tasks view', () => {
  it('opens with G then K in place of the list, Today first: what is overdue, then what is due today', async () => {
    await openTasks()
    expect(document.querySelector('.row')).toBeNull()
    expect(screen.getByRole('button', { name: /^Tasks/ })).toHaveAttribute('aria-current', 'true')
    expect(within(screen.getByRole('button', { name: /^Tasks/ })).getByText('2')).toBeInTheDocument()
    expect(groups()).toEqual(['Overdue 1', 'Today 1'])
    expect(rows()).toEqual(['Check the cost estimate', '!Make the passport appointment'])
    expect(picked()).toBe('Check the cost estimate')
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Check the cost estimate')
    expect(screen.getByRole('button', { name: /Q4 roadmap review/ })).toBeInTheDocument()
  })

  it('shows what is upcoming, what has no day and each list with ⌘2, ⌘3 and ⌘4, and steps in their task', async () => {
    await openTasks()
    press('2', { metaKey: true })
    await waitFor(() => expect(rows()).toEqual(['Slides for the offsite']))
    expect(groups()[0]).toMatch(/^Tomorrow/)
    expect(document.querySelector('.task-about')?.textContent).toContain('1/1')
    expect(screen.getByText('Usage numbers')).toBeInTheDocument()
    press('3', { metaKey: true })
    await waitFor(() => expect(rows()).toEqual(['Read Lea’s notes']))
    press('4', { metaKey: true })
    await waitFor(() => expect(rows()).toEqual(['Check the cost estimate', '!Make the passport appointment', 'Slides for the offsite', 'Read Lea’s notes']))
    expect(groups()).toEqual(['On this Mac 4'])
  })

  it('marks the task picked done with E, folds it under those done today, and Z takes it back', async () => {
    const server = await openTasks()
    press('e')
    await waitFor(() => expect(patches('t1')[0]?.body).toEqual({ done: true }))
    await waitFor(() => expect(rows()).toEqual(['!Make the passport appointment']))
    expect(screen.getByRole('button', { name: /1 done today/ })).toBeInTheDocument()
    expect(picked()).toBe('!Make the passport appointment')
    expect(toast()).toHaveTextContent('Done: Check the cost estimate')
    press('z')
    await waitFor(() => expect(rows()).toContain('Check the cost estimate'))
    expect(patches('t1').at(-1)!.body).toEqual({ done: false })
  })

  it('moves J and K through the tasks, and H gives the one picked another day', async () => {
    const server = await openTasks()
    press('j')
    expect(picked()).toBe('!Make the passport appointment')
    press('h')
    const field = await screen.findByRole('textbox', { name: 'When it is due' })
    fireEvent.change(field, { target: { value: 'tomorrow' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(patches('t22')[0]?.body).toEqual({ due: dayOf(1) }))
    await waitFor(() => expect(rows()).toEqual(['Check the cost estimate']))
  })

  it('makes the task picked a step of the one above with Tab', async () => {
    const server = await openTasks()
    press('4', { metaKey: true })
    await waitFor(() => expect(rows()).toHaveLength(4))
    press('j')
    press('Tab')
    await waitFor(() => expect(patches('t22')[0]?.body).toEqual({ parent: 't1' }))
  })

  it('deletes the task picked with #, and Z makes it again', async () => {
    const server = await openTasks()
    press('#')
    await waitFor(() => expect(rows()).toEqual(['!Make the passport appointment']))
    expect(server.calls.some((c) => c.method === 'DELETE' && c.path === 'tasks/t1')).toBe(true)
    press('z')
    await waitFor(() => expect(server.requests('POST tasks/restore')).toHaveLength(1))
    await waitFor(() => expect(rows()).toContain('Check the cost estimate'))
  })

  it('moves a task to another list with V', async () => {
    const server = withTasks()
    server.taskLists.unshift({ id: 'work', source: 'a1', kind: 'caldav', name: 'Reminders', color: '#ff2968', writable: true, hidden: false, keeps: { time: true, important: true, steps: true }, error: null })
    await openTasks(server)
    press('v')
    fireEvent.click(await screen.findByText('example.com · Reminders'))
    await waitFor(() => expect(patches('t1')[0]?.body).toEqual({ list: 'work' }))
  })

  it('finds tasks by their words with /', async () => {
    await openTasks()
    press('/')
    const field = await screen.findByRole('textbox', { name: 'Find tasks' })
    fireEvent.change(field, { target: { value: 'notes' } })
    await waitFor(() => expect(rows()).toEqual(['Read Lea’s notes']))
  })

  it('opens the conversation a task came from with ⇧O, found by its Message-ID', async () => {
    const server = await openTasks()
    press('O', { shiftKey: true })
    await waitFor(() => expect(document.querySelector('.tasks-view')).toBeNull())
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toMatch(/^rfc822msgid:</))
  })
})

describe('making tasks', () => {
  it('makes one from a line anywhere with ⇧T, read as it is typed', async () => {
    const server = await start()
    press('T', { shiftKey: true })
    const line = await screen.findByRole('textbox', { name: 'New task' })
    fireEvent.change(line, { target: { value: 'Call Anna tomorrow 10:00 !' } })
    expect(document.querySelector('.quick-task-read')?.textContent).toContain('Call Anna')
    fireEvent.keyDown(line, { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST tasks')).toHaveLength(1))
    const made = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 10)
    expect(server.requests('POST tasks')[0].body).toEqual({ list: 'local', title: 'Call Anna', due: made.toISOString(), important: true })
    await waitFor(() => expect(toast()).toHaveTextContent('Made Call Anna'))
  })

  it('makes one from the conversation picked with T, linked to it, and ⌘↵ marks the conversation Done too', async () => {
    const server = await start()
    press('j')
    press('t')
    const line = await screen.findByRole('textbox', { name: 'New task from this conversation' })
    expect(line).toHaveValue('Q4 roadmap review')
    expect(screen.getByText(/Linked to/)).toHaveTextContent('Re: Q4 roadmap review')
    fireEvent.change(line, { target: { value: 'Answer Anna friday' } })
    fireEvent.keyDown(line, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(server.requests('POST tasks')).toHaveLength(1))
    expect(server.requests('POST tasks')[0].body).toMatchObject({ title: 'Answer Anna', mail: { messageId: server.mail[0].messageId, accountId: 'a1', subject: 'Re: Q4 roadmap review', from: 'Anna Weber' } })
    await waitFor(() => expect(server.requests('POST move')[0].body.to).toBe('archive'))
  })
})

describe('mail with a task', () => {
  it('marks the conversation in the list, and shows the task above it, which can be ticked off there', async () => {
    const server = await start()
    await waitFor(() => expect(document.querySelectorAll('.row .has-task')).toHaveLength(1))
    const marked = document.querySelector('.row .has-task')!.closest('.row')!
    expect(marked.textContent).toContain('Q4 roadmap review')
    fireEvent.click(marked)
    const strip = await screen.findByRole('note', { name: 'Task: Check the cost estimate' })
    fireEvent.click(within(strip).getByRole('checkbox'))
    await waitFor(() => expect(patches('t1')[0]?.body).toEqual({ done: true }))
    await waitFor(() => expect(screen.queryByRole('note', { name: /^Task:/ })).toBeNull())
  })

  it('shows no Tasks while they are turned off', async () => {
    const server = withTasks()
    server.settings = { ...server.settings, tasks: false }
    await start(server)
    expect(screen.queryByRole('button', { name: /^Tasks/ })).toBeNull()
    expect(document.querySelector('.row .has-task')).toBeNull()
  })
})

describe('managing task lists', () => {
  const google = { ...account('g1', 'me@gmail.com', 'Me'), kind: 'google' as const }

  async function openLists(allowed: boolean) {
    const server = withTasks()
    server.accounts.push({ ...google })
    if (allowed) server.taskAccess = ['g1']
    await openTasks(server)
    fireEvent.click(screen.getByRole('button', { name: 'Manage task lists' }))
    await screen.findByRole('heading', { name: 'Task lists' })
    return server
  }

  it('shows a Google account’s tasks once asked, and its lists in Tasks', async () => {
    const server = await openLists(true)
    fireEvent.click(screen.getByRole('button', { name: /Show its tasks from Google Tasks/ }))
    await waitFor(() => expect(server.calls.some((c) => c.method === 'POST' && c.path === 'accounts/g1/tasks')).toBe(true))
    await screen.findByRole('button', { name: 'Stop showing its tasks' })
    expect(screen.getByRole('checkbox', { name: 'Show My Tasks' })).toBeChecked()
  })

  it('offers to sign in again while Google has not allowed it', async () => {
    await openLists(false)
    fireEvent.click(screen.getByRole('button', { name: /Show its tasks from Google Tasks/ }))
    await screen.findByRole('button', { name: 'Sign in to Google again' })
  })

  it('hides a list from the views', async () => {
    const server = await openLists(false)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show On this Mac' }))
    await waitFor(() => expect(server.calls.find((c) => c.method === 'PATCH' && c.path === 'tasks/lists/local')?.body).toEqual({ hidden: true }))
  })
})
