import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { account, emit, FakeServer, mail } from '../../test/fake-backend'
import { dragTo, firstShown, opensAboveItsRow } from '../../test/app'
import { App } from './App'
import { thisWeekend } from './times'
import type { TaskFields } from '../../server/api/tasks.ts'

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Weber', address: 'anna@acme.de' }

let today = new Date()
beforeEach(() => (today = new Date()))
const dayOf = (days: number) => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const task = (id: string, title: string, fields: Partial<TaskFields> = {}): TaskFields => ({ id, list: 'local', title, notes: '', due: null, remind: null, repeat: null, important: false, done: null, parent: null, created: `2026-10-0${id.length}T09:00:00.000Z`, attachments: [], mail: null, ...fields })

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
  await waitFor(() => expect(firstShown('.list-row')).toBeTruthy())
  return server
}

const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const go = (key: string) => (press('g'), press(key))
const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
const groups = () => [...document.querySelectorAll('.task-group')].map((n) => n.textContent?.replace(/\s+/g, ' ').trim())
const picked = () => document.querySelector('.tasks-list .task[data-selected] .task-title')?.textContent
const toast = () => screen.getByRole('status')
const sheetRows = () => [...document.querySelectorAll('.task-lists .source-about > span:first-child')].map((n) => n.textContent)
let server: FakeServer
const patches = (id: string) => server.calls.filter((c) => c.method === 'PATCH' && c.path === `tasks/${id}`)

async function openTasks(server?: FakeServer) {
  const s = await start(server)
  go('k')
  await waitFor(() => expect(rows().length).toBeGreaterThan(0))
  return s
}

describe('the Tasks view', () => {
  it('opens with G then K in place of the list, Today first: what is overdue, then what is due today', async () => {
    await openTasks()
    expect(firstShown('.list-row')).toBeNull()
    expect(screen.getByRole('button', { name: /^Tasks,/ })).toHaveAttribute('aria-current', 'true')
    expect(within(screen.getByRole('button', { name: /^Tasks,/ })).getByText('2')).toBeInTheDocument()
    expect(groups()).toEqual(['Overdue 1 Move all to today', 'Today 1'])
    expect(rows()).toEqual(['Check the cost estimate', 'Make the passport appointment'])
    expect([...document.querySelectorAll('.task-row-star')].map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
    expect(picked()).toBe('Check the cost estimate')
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Check the cost estimate')
    expect(screen.getByRole('button', { name: /Q4 roadmap review/ })).toBeInTheDocument()
  })

  it('opens again at the list it was left at, also after starting again', async () => {
    const server = await openTasks()
    press('3', { metaKey: true, shiftKey: true, code: 'Digit3' })
    await waitFor(() => expect(rows()).toEqual(['Read Lea’s notes']))
    go('i')
    await waitFor(() => expect(firstShown('.list-row')).toBeTruthy())
    go('k')
    await waitFor(() => expect(rows()).toEqual(['Read Lea’s notes']))
    cleanup()
    await openTasks(server)
    expect(rows()).toEqual(['Read Lea’s notes'])
  })

  it('sizes the task list by its edge, and gives it back on a double-click', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(420)
    await openTasks()
    const edge = screen.getByRole('separator', { name: 'Resize the task list' })
    const width = () => document.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--tasks-width')
    expect(width()).toBe('420px')
    fireEvent.pointerDown(edge, { button: 0, clientX: 420 })
    fireEvent.pointerMove(edge, { clientX: 500 })
    fireEvent.pointerUp(edge)
    expect(width()).toBe('500px')
    fireEvent.doubleClick(edge)
    expect(width()).toBe('420px')
  })

  it('leaves the task’s page room in a small window', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(700)
    await openTasks()
    expect(document.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--tasks-width')).toBe('380px')
  })

  it('shows what is upcoming, what has no day and each list with ⌘2, ⌘3 and ⌘6, and steps in their task', async () => {
    await openTasks()
    press('2', { metaKey: true, shiftKey: true, code: 'Digit2' })
    await waitFor(() => expect(rows()).toEqual(['Slides for the offsite']))
    expect(groups()[0]).toMatch(/^Tomorrow/)
    expect(document.querySelector('.task-about')?.textContent).toContain('1/1')
    expect(screen.getByDisplayValue('Usage numbers')).toBeInTheDocument()
    press('3', { metaKey: true, shiftKey: true, code: 'Digit3' })
    await waitFor(() => expect(rows()).toEqual(['Read Lea’s notes']))
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(rows()).toEqual(['Check the cost estimate', 'Make the passport appointment', 'Slides for the offsite', 'Read Lea’s notes']))
    expect(groups()).toEqual(['On this Mac · Tasks 4'])
  })

  it('marks the task picked done with E, folds it under those done today, and Z takes it back', async () => {
    const server = await openTasks()
    press('e')
    await waitFor(() => expect(patches('t1')[0]?.body).toEqual({ done: true }))
    await waitFor(() => expect(rows()).toEqual(['Make the passport appointment']))
    expect(screen.getByRole('button', { name: /1 done today/ })).toBeInTheDocument()
    expect(picked()).toBe('Make the passport appointment')
    expect(toast()).toHaveTextContent('Done: Check the cost estimate')
    press('z')
    await waitFor(() => expect(rows()).toContain('Check the cost estimate'))
    expect(patches('t1').at(-1)!.body).toEqual({ done: false })
    await waitFor(() => expect(picked()).toBe('Check the cost estimate'))
  })

  it('keeps a task just done in its place a moment, ticked, before it folds away', async () => {
    await openTasks()
    press('e')
    await waitFor(() => expect(document.querySelector('.task[data-done] .tick.popping')).not.toBeNull())
    expect(rows()).toEqual(['Check the cost estimate', 'Make the passport appointment'])
    await waitFor(() => expect(rows()).toEqual(['Make the passport appointment']))
  })

  it('says all is done for today once the last task of today is', async () => {
    await openTasks()
    press('e')
    await waitFor(() => expect(rows()).toEqual(['Make the passport appointment']))
    press('e')
    expect(await screen.findByText('All done for today.')).toBeInTheDocument()
    expect(document.querySelector('.empty-art')).toHaveClass('emptied')
  })

  it('moves J and K through the tasks, and H gives the one picked another day', async () => {
    const server = await openTasks()
    press('j')
    expect(picked()).toBe('Make the passport appointment')
    press('h')
    const field = await screen.findByRole('textbox', { name: 'When it is due' })
    fireEvent.change(field, { target: { value: 'tomorrow' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(patches('t22')[0]?.body).toEqual({ due: dayOf(1) }))
    await waitFor(() => expect(rows()).toEqual(['Check the cost estimate']))
  })

  it('makes the task picked a step of the one above with Tab', async () => {
    const server = await openTasks()
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(rows()).toHaveLength(4))
    press('j')
    press('Tab')
    await waitFor(() => expect(patches('t22')[0]?.body).toEqual({ parent: 't1' }))
  })

  it('leaves Tab to move the focus when the task picked has none above to be a step of', async () => {
    await openTasks()
    expect(picked()).toBe('Check the cost estimate')
    expect(press('Tab', { keyCode: 9 })).toBe(true)
    expect(server.calls.filter((c) => c.method === 'PATCH')).toEqual([])
  })

  it('adds a file to a task from its page, shows it with a paperclip on its row, and takes it away', async () => {
    const server = await openTasks()
    const input = document.querySelector<HTMLInputElement>('.task-files input[type=file]')!
    const file = new File(['%PDF-1.4 signed'], 'estimate.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [file] } })
    const link = await screen.findByRole('link', { name: /estimate\.pdf/ })
    expect(link).toHaveAttribute('href', expect.stringMatching(/^\/api\/tasks\/files\/file\d+$/))
    expect(server.requests('POST tasks/t1/files')[0].body).toMatchObject({ filename: 'estimate.pdf', contentType: 'application/pdf', content: btoa('%PDF-1.4 signed') })
    expect(document.querySelector('.tasks-list .task[data-selected] .task-about svg.lucide-paperclip')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove estimate.pdf' }))
    await waitFor(() => expect(screen.queryByRole('link', { name: /estimate\.pdf/ })).toBeNull())
    expect(server.calls.filter((c) => c.method === 'DELETE' && c.path.startsWith('tasks/t1/files/'))).toHaveLength(1)
  })

  it('deletes the task picked with #, and Z makes it again', async () => {
    const server = await openTasks()
    press('#')
    await waitFor(() => expect(rows()).toEqual(['Make the passport appointment']))
    expect(server.calls.some((c) => c.method === 'DELETE' && c.path === 'tasks/t1')).toBe(true)
    press('z')
    await waitFor(() => expect(server.requests('POST tasks/restore')).toHaveLength(1))
    await waitFor(() => expect(rows()).toContain('Check the cost estimate'))
  })

  it('moves a task to another list with V', async () => {
    const server = withTasks()
    server.taskLists.unshift({ id: 'work', source: 'a1', kind: 'caldav', name: 'Reminders', color: '#ff2968', writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null })
    await openTasks(server)
    press('v')
    fireEvent.click(await screen.findByText('me@example.com · Reminders', { selector: '.palette *' }))
    await waitFor(() => expect(patches('t1')[0]?.body).toEqual({ list: 'work' }))
  })

  describe('Z', () => {
    async function change(server = withTasks()) {
      await openTasks(server)
      press('T', { shiftKey: true })
      const line = await screen.findByRole('textbox', { name: 'New task' })
      fireEvent.change(line, { target: { value: 'Water the plants' } })
      fireEvent.keyDown(line, { key: 'Enter' })
      await waitFor(() => expect(toast()).toHaveTextContent('Made Water the plants'))
      return server
    }
    const deletedNone = () => expect(server.calls.filter((c) => c.method === 'DELETE')).toEqual([])
    const pick = (title: string) => fireEvent.click([...document.querySelectorAll('.tasks-list .task')].find((n) => n.textContent?.includes(title))!)

    it('moves tasks back to their list', async () => {
      const server = withTasks()
      server.taskLists.push({ ...server.taskLists[0], id: 'work', name: 'Work' })
      await change(server)
      pick('cost estimate')
      press('v')
      fireEvent.click(await screen.findByText(/Work/, { selector: '.palette *' }))
      await waitFor(() => expect(toast()).toHaveTextContent('Moved to'))
      const moved = server.tasks.find((t) => t.list === 'work')!
      press('z')
      await waitFor(() => expect(patches(moved.id)[0]?.body).toEqual({ list: 'local' }))
      expect(await screen.findByText('Undone')).toBeInTheDocument()
      deletedNone()
    })

    it('makes a step a task again, with what a step doesn’t keep', async () => {
      await change()
      press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
      await waitFor(() => expect(rows()).toHaveLength(5))
      pick('passport')
      press('Tab')
      await waitFor(() => expect(patches('t22')).toHaveLength(1))
      await waitFor(() => expect(rows()).toHaveLength(4))
      press('z')
      await waitFor(() => expect(patches('t22')[1]?.body).toEqual({ parent: null, notes: '', due: dayOf(0), remind: null, repeat: null, important: true }))
      deletedNone()
    })

    it('gives a task its name back', async () => {
      await change()
      pick('cost estimate')
      const title = await screen.findByDisplayValue('Check the cost estimate')
      fireEvent.change(title, { target: { value: 'Check the budget' } })
      fireEvent.blur(title)
      await waitFor(() => expect(patches('t1')).toHaveLength(1))
      await waitFor(() => expect(rows()).toContain('Check the budget'))
      press('z')
      await waitFor(() => expect(patches('t1')[1]?.body).toEqual({ title: 'Check the cost estimate' }))
      deletedNone()
    })

    it('takes back the day a repeat gave', async () => {
      await openTasks()
      press('3', { metaKey: true, shiftKey: true, code: 'Digit3' })
      await waitFor(() => expect(rows()).toEqual(['Read Lea’s notes']))
      fireEvent.click(await screen.findByRole('button', { name: /Doesn’t repeat/ }))
      const field = await screen.findByRole('textbox', { name: 'How it repeats' })
      fireEvent.change(field, { target: { value: 'week' } })
      fireEvent.keyDown(field, { key: 'Enter' })
      await waitFor(() => expect(toast()).toHaveTextContent('Repeats:'))
      expect(patches('t4444')[0].body).toEqual({ repeat: 'FREQ=WEEKLY', due: dayOf(0) })
      press('z')
      await waitFor(() => expect(patches('t4444')[1]?.body).toEqual({ repeat: null, due: null }))
    })

    it('takes back a change still on its way', async () => {
      const server = await change()
      let answer = () => {}
      server.on('PATCH tasks/t1', async ({ body }) => (await new Promise<void>((resolve) => (answer = resolve)), { ...server.tasks[0], ...body }))
      pick('cost estimate')
      press('s')
      await waitFor(() => expect(patches('t1')).toHaveLength(1))
      press('z')
      answer()
      await waitFor(() => expect(patches('t1')[1]?.body).toEqual({ important: false }))
      deletedNone()
    })

    it('takes the note’s Undo away', async () => {
      await openTasks()
      press('e')
      await screen.findByRole('button', { name: /^Undo/ })
      press('z')
      await waitFor(() => expect(patches('t1')).toHaveLength(2))
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull())
    })

    it('gives each task deleted back on its own', async () => {
      const server = await openTasks()
      press('x')
      press('J', { shiftKey: true })
      press('#')
      await waitFor(() => expect(toast()).toHaveTextContent('Deleted 2 tasks'))
      press('z')
      await waitFor(() => expect(server.requests('POST tasks/restore').map((r) => r.body.gone.length)).toEqual([1, 1]))
    })

    it('says a file taken off can’t come back', async () => {
      const server = withTasks()
      server.tasks[0].attachments = [{ id: 'file1', name: 'estimate.pdf', type: 'application/pdf', size: 10 }]
      await change(server)
      pick('cost estimate')
      fireEvent.click(await screen.findByRole('button', { name: 'Remove estimate.pdf' }))
      await waitFor(() => expect(screen.queryByRole('link', { name: /estimate\.pdf/ })).toBeNull())
      press('z')
      await waitFor(() => expect(toast()).toHaveTextContent('That can’t be undone.'))
      expect(server.tasks.map((t) => t.title)).toContain('Water the plants')
    })
  })

  it('finds tasks by their words with the window’s search, which / opens here too', async () => {
    await openTasks()
    press('/')
    const field = screen.getByRole('combobox', { name: 'Search' })
    expect(field.closest('.window-bar')).toBeTruthy()
    fireEvent.change(field, { target: { value: 'notes' } })
    fireEvent.submit(field.closest('form')!)
    await waitFor(() => expect(screen.getByRole('option', { name: /^Read Lea’s notes/ })).toBeInTheDocument())
  })

  it('deletes one task for # held down', async () => {
    const server = await openTasks()
    press('#')
    press('#', { repeat: true })
    press('#', { repeat: true })
    await waitFor(() => expect(rows()).toEqual(['Make the passport appointment']))
    expect(server.calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
  })

  it('says why a key can’t run on the task picked', async () => {
    const server = withTasks()
    server.taskLists[0] = { ...server.taskLists[0], keeps: { ...server.taskLists[0].keeps, reminder: false } }
    await openTasks(server)
    press('H', { shiftKey: true })
    await waitFor(() => expect(toast()).toHaveTextContent('Its list keeps no reminders.'))
  })

  it('shows whom a task’s mail is from in People, as an event’s guests', async () => {
    const server = withTasks()
    server.tasks[0] = { ...server.tasks[0], mail: { ...server.tasks[0].mail!, address: 'anna@acme.de' } }
    server.on('GET people', () => [])
    await openTasks(server)
    fireEvent.click(screen.getByRole('button', { name: /Anna Weber in People/ }))
    await waitFor(() => expect(firstShown('.contacts')).toBeTruthy())
    await waitFor(() => expect(screen.getByRole('option', { selected: true })).toHaveTextContent('anna@acme.de'))
  })

  it('lists Tasks’ own commands first in ⌘K', async () => {
    await openTasks()
    press('k', { metaKey: true })
    const options = [...document.querySelectorAll('.palette [role=option]')]
    expect(options[0]).toHaveTextContent('Tasks')
    expect(options.findIndex((o) => o.textContent?.startsWith('Compose'))).toBeGreaterThan(options.findIndex((o) => o.textContent?.startsWith('New task')))
  })

  it('runs ⌘K’s Select all on the tasks, with Tasks’ keys, and leaves the mail behind out', async () => {
    await openTasks()
    go('p')
    go('k')
    await waitFor(() => expect(rows().length).toBeGreaterThan(0))
    const option = (name: string) => {
      if (!document.querySelector('.palette')) press('k', { metaKey: true })
      return [...document.querySelectorAll('.palette [role=option]')].find((o) => o.firstElementChild?.textContent === name)
    }
    expect(option('Compose')?.querySelector('kbd')).toBeNull()
    expect(option('New contact…')?.querySelector('kbd')).toHaveTextContent('⇧P')
    expect(option('Reply')).toBeUndefined()
    expect(option('Select all')?.querySelector('kbd')).toHaveTextContent('⌘A')
    fireEvent.click(option('Select all')!)
    expect(document.querySelectorAll('.task[data-checked]')).toHaveLength(2)
    press('Escape')
    expect(option('Search')?.querySelector('kbd')).toHaveTextContent('/')
    fireEvent.click(option('Search')!)
    expect(await screen.findByRole('combobox', { name: 'Search' })).toHaveFocus()
  })

  it('lists every view of Tasks in ⌘K, as ⇧⌘1 to ⇧⌘6 show them', async () => {
    await openTasks()
    press('k', { metaKey: true })
    const views = [...document.querySelectorAll('.palette [role=option]')].map((o) => o.firstElementChild?.textContent).filter((name) => name?.startsWith('Tasks: '))
    expect(views).toEqual(['Tasks: Today', 'Tasks: Upcoming', 'Tasks: Anytime', 'Tasks: Starred', 'Tasks: Done', 'Tasks: All lists'])
    fireEvent.click(screen.getByText('Tasks: Starred', { selector: '.palette *' }))
    await waitFor(() => expect(rows()).toEqual(['Make the passport appointment']))
  })

  it('shows what is done to the task picked over its page, and closes the page with its × or Esc', async () => {
    await openTasks()
    const tools = screen.getByRole('toolbar', { name: 'Task' })
    expect(tools.closest('.tasks-detail')).toBeTruthy()
    expect(within(tools).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Done', 'Another day…', 'Star', 'Move to another list…', 'Repeat…', 'Remind…', 'Open the conversation', 'Delete', 'Close'])
    fireEvent.click(within(tools).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(document.querySelector('.task-page')).toBeNull())
    press('j')
    press('k')
    await waitFor(() => expect(screen.getByRole('toolbar', { name: 'Task' })).toBeInTheDocument())
    press('Escape')
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Task' })).toBeNull())
    expect(document.querySelector('.task-page')).toBeNull()
    expect(picked()).toBe('Check the cost estimate')
    press('j')
    await waitFor(() => expect(screen.getByRole('toolbar', { name: 'Task' })).toBeInTheDocument())
  })

  it('opens the conversation a task came from with ⇧O, in the inbox it is in', async () => {
    const server = await openTasks()
    press('O', { shiftKey: true })
    await waitFor(() => expect(document.querySelector('.reader')?.textContent).toContain('Re: Q4 roadmap review'))
    expect(firstShown('.tasks-view')).toBeNull()
    expect(server.requests('GET messages').filter((r) => r.params.get('q'))).toEqual([])
  })

  it('stays in Tasks until the conversation it opens is ready, rather than showing the inbox first', async () => {
    const server = withTasks()
    let release = () => {}
    const fetched = new Promise<void>((r) => (release = r))
    const conversation = server['routes']['POST conversation']
    server.on('POST conversation', async (call) => (await fetched, conversation(call)))
    await openTasks(server)
    press('O', { shiftKey: true })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(firstShown('.tasks-view')).toBeTruthy()
    expect(firstShown('.list-row')).toBeNull()
    release()
    await waitFor(() => expect(document.querySelector('.reader')?.textContent).toContain('Re: Q4 roadmap review'))
    expect(firstShown('.tasks-view')).toBeNull()
    press('Escape')
    await waitFor(() => expect(firstShown('.tasks-view')).toBeTruthy())
    expect(firstShown('.reader')).toBeNull()
  })
})

describe('the Tasks sidebar', () => {
  it('offers a new list around the lists', async () => {
    await openTasks()
    const sidebar = screen.getByRole('navigation', { name: 'Tasks' })
    fireEvent.contextMenu(sidebar, { clientX: 40, clientY: 80 })
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['New list…', 'Manage task lists'])
    press('Escape')
    fireEvent.contextMenu(within(sidebar).getByRole('button', { name: /^Tasks/ }), { clientX: 40, clientY: 80 })
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).not.toContain('Manage task lists')
  })
})

describe('a task made in an account’s list', () => {
  it('stays picked once its server made it, under the ID it has there', async () => {
    const server = withTasks()
    server.tasks = [...server.tasks.filter((t) => t.id !== 't1'), task('w1', 'Book the room', { due: dayOf(0) })]
    await openTasks(server)
    expect(rows()).toEqual(['Book the room', 'Make the passport appointment'])
    expect(picked()).toBe('Book the room')
    server.tasks = [...server.tasks.filter((t) => t.id !== 'w1'), task('t9', 'Book the room', { due: dayOf(0), created: '2026-10-09T09:00:00.000Z' })]
    act(() => emit({ type: 'tasks', renamed: { w1: 't9' } }))
    await waitFor(() => expect(rows()).toEqual(['Make the passport appointment', 'Book the room']))
    expect(picked()).toBe('Book the room')
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Book the room')
  })

  it('never shows the list without a task picked as its server makes it', async () => {
    const server = withTasks()
    server.tasks = [...server.tasks.filter((t) => t.id !== 't1'), task('w1', 'Book the room', { due: dayOf(0) })]
    await openTasks(server)
    server.tasks = [...server.tasks.filter((t) => t.id !== 'w1'), task('t9', 'Book the room', { due: dayOf(0), created: '2026-10-09T09:00:00.000Z' })]
    const seen: (string | null | undefined)[] = []
    const watch = new MutationObserver(() => {
      if (rows()[0] === 'Make the passport appointment') seen.push(picked())
    })
    watch.observe(document.body, { childList: true, subtree: true, attributes: true })
    act(() => emit({ type: 'tasks', renamed: { w1: 't9' } }))
    await waitFor(() => expect(picked()).toBe('Book the room'))
    watch.disconnect()
    expect(seen.length).toBeGreaterThan(0)
    expect(seen).not.toContain(undefined)
  })
})

describe('putting tasks in order', () => {
  const orders = () => server.requests('POST tasks/order').map((c) => c.body.ids)

  it('moves the task picked down and up its list with ⌥↓ and ⌥↑, and Z puts it back', async () => {
    await openTasks()
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(rows()).toHaveLength(4))
    press('ArrowDown', { altKey: true })
    await waitFor(() => expect(rows()).toEqual(['Make the passport appointment', 'Check the cost estimate', 'Slides for the offsite', 'Read Lea’s notes']))
    expect(orders()).toEqual([['t22', 't1']])
    expect(picked()).toBe('Check the cost estimate')
    press('ArrowDown', { altKey: true })
    await waitFor(() => expect(rows()[2]).toBe('Check the cost estimate'))
    press('ArrowUp', { altKey: true })
    await waitFor(() => expect(rows()[1]).toBe('Check the cost estimate'))
    press('z')
    await waitFor(() => expect(rows()[1]).toBe('Slides for the offsite'))
    expect(orders().at(-1)).toEqual(['t333', 't1'])
  })

  it('moves the task picked with ⌥↓ even while the list clicked in the sidebar keeps the focus', async () => {
    const server = withTasks()
    server.taskLists.push({ ...server.taskLists[0], id: 'local:2', name: 'Errands' })
    await openTasks(server)
    const list = [...screen.getByRole('navigation', { name: 'Tasks' }).querySelectorAll<HTMLElement>('.item')].find((b) => b.querySelector('.name')?.textContent === 'Tasks')!
    fireEvent.pointerDown(list)
    list.focus()
    fireEvent.click(list)
    await waitFor(() => expect(rows()).toHaveLength(4))
    fireEvent.keyDown(list, { key: 'ArrowDown', altKey: true })
    await waitFor(() => expect(orders()).toEqual([['t22', 't1']]))
    expect(server.requests('POST settings').filter((r) => r.body.sidebar?.order)).toEqual([])
  })

  it('moves a task only among those of its own day where tasks go by their day', async () => {
    const server = withTasks()
    server.tasks.push(task('t666666', 'Call the bank', { due: dayOf(0) }), task('t7777777', 'Pay the invoice', { due: dayOf(-1) }))
    await openTasks(server)
    expect(rows()).toEqual(['Check the cost estimate', 'Pay the invoice', 'Make the passport appointment', 'Call the bank'])
    press('j')
    press('ArrowUp', { altKey: true })
    press('j')
    press('ArrowDown', { altKey: true })
    await waitFor(() => expect(rows()).toEqual(['Check the cost estimate', 'Pay the invoice', 'Call the bank', 'Make the passport appointment']))
    expect(orders()).toEqual([['t666666', 't22']])
  })

  it('moves a task by dragging it onto another in its list', async () => {
    await openTasks()
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(rows()).toHaveLength(4))
    const row = (title: string) => [...document.querySelectorAll('.tasks-list .task')].find((n) => n.textContent?.includes(title))!
    const dataTransfer = { types: ['text/plain'], setData: () => {}, effectAllowed: '', dropEffect: '' }
    fireEvent.dragStart(row('Read Lea’s notes'), { dataTransfer })
    fireEvent.dragOver(row('Make the passport appointment'), { dataTransfer })
    expect(row('Make the passport appointment')).toHaveAttribute('data-over', 'above')
    fireEvent.drop(row('Make the passport appointment'), { dataTransfer })
    await waitFor(() => expect(rows()).toEqual(['Check the cost estimate', 'Read Lea’s notes', 'Make the passport appointment', 'Slides for the offsite']))
    expect(orders()).toEqual([['t4444', 't22', 't333']])
  })
})

describe('a task’s menu', () => {
  const items = () => [...document.querySelectorAll('.context-menu button')].map((b) => b.textContent)

  it('opens on a right-click, with each action’s key, and deletes from it', async () => {
    const server = await openTasks()
    const row = [...document.querySelectorAll('.tasks-list .task')].find((n) => n.textContent?.includes('passport'))!
    fireEvent.contextMenu(row, { clientX: 40, clientY: 80 })
    expect(picked()).toBe('Make the passport appointment')
    const weekend = thisWeekend(new Date()) ? ['This weekend'] : []
    expect(items()).toEqual(['DoneE', 'Tomorrow', ...weekend, 'Next week', 'Another day…H', 'Remind…⇧H', 'Repeat…R', 'UnstarS', 'Move to another list…V', 'Delete#'])
    fireEvent.click(screen.getByRole('menuitem', { name: /Delete/ }))
    await waitFor(() => expect(server.calls.some((c) => c.method === 'DELETE' && c.path === 'tasks/t22')).toBe(true))
    expect(document.querySelector('.context-menu')).toBeNull()
    expect(toast()).toHaveTextContent('Deleted Make the passport appointment')
  })

  it('opens with . for the task picked, with its conversation and another list where there is one', async () => {
    const server = withTasks()
    server.taskLists.push({ ...server.taskLists[0], id: 'work', source: 'local', name: 'Work' })
    await openTasks(server)
    await opensAboveItsRow(() => press('.'))
    await waitFor(() => expect(items()).toContain('Open the conversation⇧O'))
    expect(items()).toContain('Move to another list…V')
    fireEvent.keyDown(document.querySelector('.context-menu')!, { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.context-menu')).toBeNull())
  })

  it('acts on every task picked when opened on one of them', async () => {
    const server = await openTasks()
    press('J', { shiftKey: true })
    const row = [...document.querySelectorAll('.tasks-list .task')].find((n) => n.textContent?.includes('passport'))!
    fireEvent.contextMenu(row, { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: /Delete/ }))
    await waitFor(() => expect(server.calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual(['tasks/t1', 'tasks/t22']))
  })

  it('has Delete on the task’s page too', async () => {
    const server = await openTasks()
    fireEvent.click(screen.getByRole('button', { name: /^Delete/ }))
    await waitFor(() => expect(server.calls.some((c) => c.method === 'DELETE' && c.path === 'tasks/t1')).toBe(true))
  })

  it('opens on a task in the calendar, which shows it in Tasks', async () => {
    const server = withTasks()
    server.calendars = [{ id: 'c1', source: 'subscription', name: 'Team', color: '#1badf8', writable: false, hidden: false, error: null, checked: null, url: 'https://team.example/cal.ics' }]
    await start(server)
    go('c')
    await waitFor(() => expect(document.querySelector('.week-day.today .day-task')).toBeTruthy())
    fireEvent.contextMenu(document.querySelector('.week-day.today .day-task')!, { clientX: 300, clientY: 120 })
    expect(items()[0]).toBe('Open in Tasks')
    expect(items()).toContain('Done')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Tasks' }))
    await waitFor(() => expect(picked()).toBe('Check the cost estimate'))
  })
})

describe('making tasks', () => {
  it('makes one from a line anywhere with ⇧T, read as it is typed', async () => {
    const server = await start()
    press('T', { shiftKey: true })
    const line = await screen.findByRole('textbox', { name: 'New task' })
    fireEvent.change(line, { target: { value: 'Call Anna tomorrow 10:00 !' } })
    expect(document.querySelector('.quick-task .quick-line-read')?.textContent).toContain('Call Anna')
    fireEvent.keyDown(line, { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST tasks')).toHaveLength(1))
    const made = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 10)
    expect(server.requests('POST tasks')[0].body).toEqual({ list: 'local', title: 'Call Anna', due: made.toISOString(), important: true })
    await waitFor(() => expect(toast()).toHaveTextContent('Made Call Anna'))
  })

  it('makes one with the button at the header’s end, which C makes in Tasks, in place of Compose', async () => {
    await openTasks()
    const button = document.querySelector('header button.compose') as HTMLElement
    expect(button).toHaveAccessibleName('New task…')
    fireEvent.click(button)
    expect(await screen.findByRole('textbox', { name: 'New task' })).toBeInTheDocument()
    expect(screen.queryByText('New message')).toBeNull()
  })

  it('makes one with C in the list shown alone, though it has no task to pick yet', async () => {
    const server = withTasks()
    server.taskLists.push({ ...server.taskLists[0], id: 'local:2', name: 'Garden' })
    await openTasks(server)
    const sidebar = screen.getByRole('navigation', { name: 'Tasks' })
    fireEvent.click([...sidebar.querySelectorAll<HTMLElement>('.item')].find((b) => b.querySelector('.name')?.textContent === 'Garden')!)
    await waitFor(() => expect(document.querySelector('.section-head-heading')?.textContent).toMatch(/^On this Mac · Garden/))
    press('c')
    const line = await screen.findByRole('textbox', { name: 'New task' })
    fireEvent.change(line, { target: { value: 'Plant the tulips' } })
    fireEvent.keyDown(line, { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST tasks')[0]?.body).toMatchObject({ list: 'local:2', title: 'Plant the tulips' }))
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

describe('a conversation dropped on Tasks in the sidebar', () => {
  it('opens the line that makes a task from it, linked to it', async () => {
    await start()
    const dataTransfer = { types: ['text/plain'], setData: () => {}, setDragImage: () => {}, effectAllowed: '', dropEffect: '' }
    fireEvent.dragStart(firstShown('.list-row')!, { dataTransfer })
    const tasks = screen.getByRole('button', { name: /^Tasks/ })
    fireEvent.dragOver(tasks, { dataTransfer })
    fireEvent.drop(tasks, { dataTransfer })
    expect(await screen.findByRole('textbox', { name: 'New task from this conversation' })).toBeInTheDocument()
  })
})

describe('planning the day', () => {
  it('folds the tasks without a day under Today, and Today in a task’s menu brings one in', async () => {
    await openTasks()
    fireEvent.click(screen.getByRole('button', { name: '1 without a day, to plan in' }))
    expect(rows()).toEqual(['Check the cost estimate', 'Make the passport appointment', 'Read Lea’s notes'])
    fireEvent.contextMenu([...document.querySelectorAll('.tasks-list .task')].find((n) => n.textContent?.includes('Lea'))!, { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Today' }))
    await waitFor(() => expect(patches('t4444')[0]?.body).toEqual({ due: dayOf(0) }))
  })
})

describe('mail with a task', () => {
  it('marks the conversation in the list, and shows the task above it, which can be ticked off there', async () => {
    const server = await start()
    await waitFor(() => expect(document.querySelectorAll('.list-row .has-task')).toHaveLength(1))
    const marked = document.querySelector('.list-row .has-task')!.closest('.list-row')!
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
    expect(document.querySelector('.list-row .has-task')).toBeNull()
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
    await screen.findByRole('button', { name: 'Fetch all again' })
    return server
  }

  it('shows a Google account’s tasks once asked, and its lists in Tasks', async () => {
    const server = await openLists(true)
    fireEvent.click(screen.getByRole('button', { name: /Access its tasks/ }))
    await waitFor(() => expect(server.calls.some((c) => c.method === 'POST' && c.path === 'accounts/g1/tasks')).toBe(true))
    await screen.findByRole('button', { name: 'Stop showing its tasks' })
    await waitFor(() => expect(sheetRows()).toContain('My Tasks'))
  })

  it('offers to sign in again while Google has not allowed it', async () => {
    await openLists(false)
    fireEvent.click(screen.getByRole('button', { name: /Access its tasks/ }))
    await screen.findByRole('button', { name: 'Sign in to Google again' })
  })

  it('shows Apple’s Reminders once asked, and their lists, which keep no steps', async () => {
    const server = withTasks()
    server.appleReminders = { ...server.appleReminders, here: true, lists: ['Home'] }
    server.tasks.push(task('r1', 'Water the plants', { list: 'reminders:Home', due: dayOf(0) }))
    await openTasks(server)
    fireEvent.click(screen.getByRole('button', { name: 'Manage task lists' }))
    fireEvent.click(await screen.findByRole('button', { name: /Show your Reminders/ }))
    await screen.findByRole('button', { name: 'Stop showing Reminders' })
    await waitFor(() => expect(sheetRows()).toContain('Home'))
    press('Escape')
    fireEvent.click(await screen.findByText('Water the plants'))
    await screen.findByText('Reminders · Home keeps no files.')
    expect(screen.queryByRole('heading', { name: 'Steps' })).toBeNull()
  })

  it('opens Privacy & Security where macOS refused Reminders', async () => {
    const server = withTasks()
    server.appleReminders = { ...server.appleReminders, here: true, allowed: false }
    await openTasks(server)
    fireEvent.click(screen.getByRole('button', { name: 'Manage task lists' }))
    fireEvent.click(await screen.findByRole('button', { name: /Show your Reminders/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open Privacy & Security' }))
    await waitFor(() => expect(server.calls.some((c) => c.method === 'POST' && c.path === 'tasks/reminders/privacy')).toBe(true))
    expect(screen.queryByRole('button', { name: 'Stop showing Reminders' })).toBeNull()
  })

  it('makes another list on this Mac from ⌘K, and shows it in Lists', async () => {
    const server = await openTasks()
    press('k', { metaKey: true })
    fireEvent.change(screen.getByPlaceholderText('Type a command or folder…'), { target: { value: 'New task list' } })
    fireEvent.click(screen.getByText('New task list…'))
    fireEvent.change(screen.getByPlaceholderText('Name of the new list on this Mac…'), { target: { value: 'Errands' } })
    fireEvent.keyDown(screen.getByPlaceholderText('Name of the new list on this Mac…'), { key: 'Enter' })
    await waitFor(() => expect(groups()).toEqual(['On this Mac · Tasks 4', 'On this Mac · Errands']))
    expect(server.requests('POST tasks/lists')[0].body).toEqual({ name: 'Errands' })
    expect(screen.getByText('Nothing to do here.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New list…' })).toBeInTheDocument()
  })

  it('renames, colors and deletes a list on this Mac from its menu in Tasks, as a folder, asking before its tasks go', async () => {
    const server = withTasks()
    server.taskLists.push({ ...server.taskLists[0], id: 'local:2', name: 'Errands' })
    server.tasks.push(task('e1', 'Buy stamps', { list: 'local:2' }))
    await openTasks(server)
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    const heading = (name: string) => [...document.querySelectorAll('.task-group')].find((g) => g.textContent?.startsWith(`On this Mac · ${name}`))!
    await waitFor(() => expect(heading('Errands')).toBeTruthy())
    fireEvent.contextMenu(heading('Errands'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['New task in it…', 'New list…', 'Rename…', 'Color…', 'Hide', 'Delete…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    const field = screen.getByPlaceholderText('New name for Errands…')
    expect(field).toHaveValue('Errands')
    fireEvent.change(field, { target: { value: 'Shopping' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(server.requests('PATCH tasks/lists/local%3A2')[0]?.body).toEqual({ name: 'Shopping' }))
    await waitFor(() => expect(heading('Shopping')).toBeTruthy())

    fireEvent.contextMenu(heading('Shopping'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Color…' }))
    fireEvent.click(await screen.findByText('Green'))
    await waitFor(() => expect(server.taskLists.find((l) => l.id === 'local:2')?.color).toBe('#0f9d58'))

    fireEvent.contextMenu(heading('Shopping'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }))
    expect(await screen.findByText('Its 1 task goes too. This can’t be undone.')).toBeInTheDocument()
    expect(server.requests('DELETE tasks/lists/local%3A2')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /Delete On this Mac · Shopping/ }))
    await waitFor(() => expect(heading('Shopping')).toBeUndefined())
    expect(server.tasks.map((t) => t.title)).not.toContain('Buy stamps')
    fireEvent.contextMenu(heading('Tasks'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['New task in it…', 'New list…', 'Rename…', 'Color…', 'Hide'])
  })

  it('says a list’s changes wait while its server can’t be reached', async () => {
    const server = withTasks()
    server.taskLists[0] = { ...server.taskLists[0], waiting: true }
    await openTasks(server)
    expect(screen.getByText(/Your changes wait until its server is back\./)).toBeInTheDocument()
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(groups()).toEqual(['On this Mac · Tasks 4 changes waiting']))
  })

  it('hides a list, and shows it again, from its menu in the sidebar, where it stays, faint', async () => {
    const server = await openTasks()
    const sidebar = screen.getByRole('navigation', { name: 'Tasks' })
    const row = () => [...sidebar.querySelectorAll('.item')].find((b) => b.querySelector('.name')?.textContent === 'Tasks')!
    fireEvent.contextMenu(row())
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide' }))
    await waitFor(() => expect(server.calls.find((c) => c.method === 'PATCH' && c.path === 'tasks/lists/local')?.body).toEqual({ hidden: true }))
    await waitFor(() => expect(row()).toHaveClass('sidebar-left-out'))
    fireEvent.contextMenu(row())
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show' }))
    await waitFor(() => expect(server.calls.filter((c) => c.method === 'PATCH' && c.path === 'tasks/lists/local').at(-1)?.body).toEqual({ hidden: false }))
  })

  it('lists them under their accounts in the sidebar, as the calendar does its calendars, and the list on this Mac under a head of that name', async () => {
    const server = withTasks()
    server.taskLists.unshift({ id: 'work', source: 'a1', kind: 'caldav', name: 'Reminders', color: '#ff2968', writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null })
    await openTasks(server)
    const sidebar = screen.getByRole('navigation', { name: 'Tasks' })
    const heads = [...sidebar.querySelectorAll('.nav-group')].map((g) => [g.querySelector('.nav-group-head .name')?.textContent ?? null, ...[...g.querySelectorAll('.item .name')].map((n) => n.textContent)])
    expect(heads).toEqual([
      ['me@example.com', 'Reminders'],
      ['On this Mac', 'Tasks'],
    ])
  })

  it('orders the lists among those beside them, and the accounts, by dragging, and the calendar and Mail list them so too', async () => {
    const server = withTasks()
    server.accounts.push(account('a2', 'me@work.org', 'Work'))
    const local = server.taskLists[0]
    server.taskLists.unshift({ ...local, id: 'work', source: 'a1', kind: 'caldav', name: 'Reminders' }, { ...local, id: 'office', source: 'a2', kind: 'caldav', name: 'Office' })
    server.taskLists.push({ ...local, id: 'local:2', name: 'Errands' }, { ...local, id: 'local:3', name: 'Groceries' })
    await openTasks(server)
    const sidebar = screen.getByRole('navigation', { name: 'Tasks' })
    const row = (name: string) => [...sidebar.querySelectorAll<HTMLElement>('.item')].find((b) => b.querySelector('.name')?.textContent === name)!
    const listed = () => [...sidebar.querySelectorAll('.nav-group')].map((g) => [g.querySelector('.nav-group-head .name')?.textContent, ...[...g.querySelectorAll('.item .name')].map((n) => n.textContent)])

    fireEvent.dragStart(row('Groceries'))
    dragTo('dragover', row('Reminders'), 0)
    expect(row('Reminders')).not.toHaveClass('drop-before')
    dragTo('dragover', row('Tasks'), 0)
    expect(row('Tasks')).toHaveClass('drop-before')
    dragTo('drop', row('Tasks'), 0)
    expect(listed()).toEqual([
      ['me@example.com', 'Reminders'],
      ['me@work.org', 'Office'],
      ['On this Mac', 'Groceries', 'Tasks', 'Errands'],
    ])
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { order: { taskLists: ['work', 'office', 'local:3', 'local', 'local:2'] } } })

    const groupsHeld = () => [...sidebar.querySelectorAll<HTMLElement>('.nav-group')]
    fireEvent.dragStart(groupsHeld()[2].querySelector('.nav-group-head')!)
    dragTo('dragover', groupsHeld()[0], 0)
    expect(groupsHeld()[0]).not.toHaveClass('drop-before')
    fireEvent.dragStart(groupsHeld()[1].querySelector('.nav-group-head')!)
    dragTo('dragover', groupsHeld()[0], 0)
    dragTo('drop', groupsHeld()[0], 0)
    expect(listed().map(([head]) => head)).toEqual(['me@work.org', 'me@example.com', 'On this Mac'])
    expect(server.requests('POST settings').at(-1)!.body.sidebar.accounts).toEqual(['a2', 'a1'])

    go('c')
    const calendar = await screen.findByRole('navigation', { name: 'Calendar' })
    expect([...calendar.querySelectorAll('.sidebar-check-round')].map((dot) => dot.closest('.item')!.querySelector('.name')!.textContent)).toEqual(['Office', 'Reminders', 'Groceries', 'Tasks', 'Errands'])
    go('i')
    await waitFor(() => expect([...document.querySelectorAll('.nav-group:not(.sidebar-together) .nav-group-head .name')].map((n) => n.textContent)).toEqual(['me@work.org', 'me@example.com']))
  })
})

describe('tasks in the calendar', () => {
  it('shows each task on its day, overdue ones today, to tick off there and open in Tasks', async () => {
    const server = withTasks()
    server.calendars = [{ id: 'c1', source: 'subscription', name: 'Team', color: '#1badf8', writable: false, hidden: false, error: null, checked: null, url: 'https://team.example/cal.ics' }]
    await start(server)
    go('c')
    await waitFor(() => expect(document.querySelector('.week-day.today')).toBeTruthy())
    const days = [...document.querySelectorAll('.week-day')]
    const tasks = days.findIndex((d) => d.classList.contains('today')) < days.length - 1 ? 3 : 2
    await waitFor(() => expect(document.querySelectorAll('.week .day-task').length).toBeGreaterThanOrEqual(tasks))
    const today = document.querySelector('.week-day.today')!
    expect([...today.querySelectorAll('.day-task-title')].map((n) => n.textContent)).toEqual(['Check the cost estimate', 'Make the passport appointment'])
    expect(today.querySelector('.day-task-title')).toHaveClass('late')
    fireEvent.click(within(today as HTMLElement).getByRole('checkbox', { name: 'Done: Make the passport appointment' }))
    await waitFor(() => expect(patches('t22')[0]?.body).toEqual({ done: true }))
    fireEvent.click(within(today as HTMLElement).getByRole('button', { name: /Check the cost estimate/ }))
    await waitFor(() => expect(picked()).toBe('Check the cost estimate'))
  })

  it('gives a task dragged to another day that day', async () => {
    const server = withTasks()
    server.calendars = [{ id: 'c1', source: 'subscription', name: 'Team', color: '#1badf8', writable: false, hidden: false, error: null, checked: null, url: 'https://team.example/cal.ics' }]
    await start(server)
    go('c')
    await waitFor(() => expect(document.querySelector('.week-day.today .day-task')).toBeTruthy())
    const days = [...document.querySelectorAll<HTMLElement>('.week-day')]
    const at = days.findIndex((d) => d.classList.contains('today'))
    const other = at < days.length - 1 ? at + 1 : at - 1
    const data = new Map<string, string>()
    const dataTransfer = { get types() { return [...data.keys()] }, setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '', effectAllowed: '', dropEffect: '' }
    const passport = [...days[at].querySelectorAll('.day-task')].find((n) => n.textContent?.includes('passport'))!
    fireEvent.dragStart(passport, { dataTransfer })
    fireEvent.dragOver(days[other], { dataTransfer })
    fireEvent.drop(days[other], { dataTransfer })
    await waitFor(() => expect(patches('t22')[0]?.body).toEqual({ due: dayOf(other - at) }))
  })

  it('shows the day’s tasks beside the mail too', async () => {
    await start()
    press('d')
    await waitFor(() => expect([...document.querySelectorAll('.day-panel .day-task-title')].map((n) => n.textContent)).toEqual(['Check the cost estimate', 'Make the passport appointment']))
  })

  it('leaves tasks done off their days unless Settings → Calendars shows them', async () => {
    const given = withTasks()
    given.tasks.push(task('t6', 'Book the train', { due: dayOf(0), done: new Date().toISOString() }))
    await start(given)
    press('d')
    await waitFor(() => expect([...document.querySelectorAll('.day-panel .day-task-title')].map((n) => n.textContent)).toEqual(['Check the cost estimate', 'Make the passport appointment']))
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Calendar' }))
    const hide = screen.getByRole('switch', { name: 'Hide done tasks' })
    expect(hide).toBeChecked()
    fireEvent.click(hide)
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ calendarDoneHidden: false })
    await waitFor(() => expect(document.querySelector('.day-panel .day-task[data-done]')?.textContent).toContain('Book the train'))
  })

  it('shows and hides tasks done with a command in ⌘K', async () => {
    const given = withTasks()
    given.tasks.push(task('t6', 'Book the train', { due: dayOf(0), done: new Date().toISOString() }))
    await start(given)
    press('d')
    await waitFor(() => expect(document.querySelectorAll('.day-panel .day-task-title')).toHaveLength(2))
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Show done tasks'))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ calendarDoneHidden: false })
    await waitFor(() => expect(document.querySelector('.day-panel .day-task[data-done]')?.textContent).toContain('Book the train'))
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Hide done tasks'))
    await waitFor(() => expect(document.querySelector('.day-panel .day-task[data-done]')).toBeNull())
  })

  it('leaves out the tasks of a list the calendar’s sidebar unticks, as it does a calendar’s events', async () => {
    const given = withTasks()
    given.calendars = [{ id: 'c1', source: 'subscription', name: 'Team', color: '#1badf8', writable: false, hidden: false, error: null, checked: null, url: 'https://team.example/cal.ics' }]
    const server = await start(given)
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    await waitFor(() => expect(document.querySelectorAll('.week .day-task').length).toBeGreaterThan(0))
    const list = within(sidebar).getByRole('button', { name: 'Tasks', pressed: true })
    expect(list).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(list)
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ calendarTasksHidden: ['local'] })
    await waitFor(() => expect(document.querySelector('.week .day-task')).toBeNull())
    go('i')
    press('d')
    await waitFor(() => expect(document.querySelector('.day-panel')).toBeTruthy())
    expect(document.querySelector('.day-task')).toBeNull()
  })

  it('hides a list from the calendar from its menu', async () => {
    const server = await start(withTasks())
    go('c')
    const sidebar = await screen.findByRole('navigation', { name: 'Calendar' })
    const list = () => within(sidebar).getByRole('button', { name: 'Tasks' })
    fireEvent.contextMenu(list(), { clientX: 40, clientY: 80 })
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['New task in it…', 'Rename…', 'Color…', 'Hide from calendar', 'Show in Tasks'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide from calendar' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ calendarTasksHidden: ['local'] })
    await waitFor(() => expect(list()).toHaveAttribute('aria-pressed', 'false'))
    fireEvent.contextMenu(list(), { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show in Tasks' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /^Tasks,/ })).toHaveAttribute('aria-current', 'true'))
  })

  it('opens a task from its reminder, and Today from the morning’s', async () => {
    await start()
    emit({ type: 'task', id: 't333' })
    await waitFor(() => expect(picked()).toBe('Slides for the offsite'))
    go('i')
    await waitFor(() => expect(firstShown('.tasks-view')).toBeNull())
    emit({ type: 'task' })
    await waitFor(() => expect(document.querySelector('.section-head-heading')?.textContent).toMatch(/^Today/))
  })

  it('opens a task from its reminder clicked before the tasks are loaded', async () => {
    server = withTasks()
    server.install()
    let letGo!: () => void
    const held = new Promise<void>((resolve) => (letGo = resolve))
    const answer = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => (String(input) === '/api/tasks' && init?.method === 'GET' ? (await held, answer(input, init)) : answer(input, init)))
    render(<App />)
    await waitFor(() => expect(firstShown('.list-row')).toBeTruthy())
    emit({ type: 'task', id: 't4444' })
    await waitFor(() => expect(firstShown('.tasks-view')).toBeTruthy())
    letGo()
    await waitFor(() => expect(picked()).toBe('Read Lea’s notes'))
  })
})

describe('a task’s reminder', () => {
  it('is set from its page', async () => {
    await openTasks()
    fireEvent.click(screen.getByRole('button', { name: /No reminder/ }))
    const field = await screen.findByRole('textbox', { name: 'When to remind' })
    fireEvent.change(field, { target: { value: 'tomorrow 9:00' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    const nine = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 9)
    await waitFor(() => expect(patches('t1')[0]?.body).toEqual({ remind: nine.toISOString() }))
  })
})

describe('dispatch: links', () => {
  it('open Tasks in the way asked, and the line that makes a task, filled in but not made', async () => {
    const server = await start()
    emit({ type: 'link', url: 'dispatch://tasks?view=upcoming' })
    await waitFor(() => expect(rows()).toEqual(['Slides for the offsite']))
    emit({ type: 'link', url: `dispatch://task?title=Send+the+receipts&due=${dayOf(1)}&notes=Both+of+them` })
    const line = await screen.findByRole('textbox', { name: 'New task' })
    expect(line).toHaveValue('Send the receipts')
    expect(document.querySelector('.quick-task .quick-line-read')?.textContent).toContain('Tomorrow')
    expect(server.requests('POST tasks')).toHaveLength(0)
    fireEvent.keyDown(line, { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST tasks')[0]?.body).toEqual({ list: 'local', title: 'Send the receipts', due: dayOf(1), important: false, notes: 'Both of them' }))
  })
})

describe('repeating tasks', () => {
  it('makes one that repeats from a line, and sets how one repeats from its page', async () => {
    const server = await openTasks()
    press('T', { shiftKey: true })
    const line = await screen.findByRole('textbox', { name: 'New task' })
    fireEvent.change(line, { target: { value: 'Water the plants every week' } })
    expect(document.querySelector('.quick-task .quick-line-read')?.textContent).toContain('Every week')
    fireEvent.keyDown(line, { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST tasks')[0]?.body).toMatchObject({ title: 'Water the plants', due: dayOf(0), repeat: 'FREQ=WEEKLY' }))
    fireEvent.click(screen.getByRole('button', { name: /Doesn’t repeat/ }))
    const field = await screen.findByRole('textbox', { name: 'How it repeats' })
    fireEvent.change(field, { target: { value: '3 days' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(patches('t1')[0]?.body).toEqual({ repeat: 'FREQ=DAILY;INTERVAL=3' }))
  })

  it('says a rule in full, and its picker keeps what it has no choice for', async () => {
    const server = withTasks()
    server.tasks[0].repeat = 'FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=12'
    await openTasks(server)
    const row = [...document.querySelectorAll('.tasks-list .task')].find((n) => n.textContent?.includes('cost estimate'))!
    fireEvent.contextMenu(row, { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: /Repeat…/ }))
    const field = await screen.findByRole('textbox', { name: 'How it repeats' })
    const choices = () => [...document.querySelectorAll('.palette-item')].map((n) => n.textContent)
    expect(choices()[0]).toBe('Every week on Monday, Wednesday, and Friday, 12 times')
    expect(document.querySelector('.palette-item[data-selected]')?.textContent).toBe('Every week on Monday, Wednesday, and Friday, 12 times')
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(screen.queryByRole('textbox', { name: 'How it repeats' })).toBeNull()
    expect(patches('t1')).toHaveLength(0)
  })

  it('names the day a weekly one falls on, as its picker does', async () => {
    const server = withTasks()
    server.tasks[0].repeat = 'FREQ=WEEKLY'
    await openTasks(server)
    const weekday = new Date(`${dayOf(-2)}T00:00`).toLocaleDateString('en', { weekday: 'long' })
    await waitFor(() => expect(document.querySelector('.task-page')?.textContent).toContain(`Every week on ${weekday}`))
  })

  it('says the next one is made when one is done, and Z takes both back', async () => {
    const server = withTasks()
    server.tasks[0].repeat = 'FREQ=WEEKLY'
    await openTasks(server)
    press('e')
    await waitFor(() => expect(toast()).toHaveTextContent('Done: Check the cost estimate, the next one is made'))
    const next = server.tasks.find((t) => t.id !== 't1' && t.title === 'Check the cost estimate')!
    press('z')
    await waitFor(() => expect(server.calls.some((c) => c.method === 'DELETE' && c.path === `tasks/${next.id}`)).toBe(true))
    await waitFor(() => expect(patches('t1').at(-1)?.body).toEqual({ done: false, repeat: 'FREQ=WEEKLY' }))
  })
})

describe('⌘J suggesting tasks', () => {
  function withAi() {
    const server = withTasks()
    server.settings.ai = { on: true, provider: 'anthropic', model: 'claude-opus-5-5', quick: 'claude-haiku-5-5', url: null, style: '', left: [], key: '4f2a', ready: true, resolved: { model: null, quick: null }, usage: { input: 0, output: 0, cost: 0, priced: true, models: [] } }
    server.on('POST ai/tasks', () => ({ suggestions: [{ title: 'Send Anna the numbers', due: dayOf(2) }, { title: 'Book the room', due: null }] }))
    server.on('POST ai/summary', () => new Response(JSON.stringify({ text: 'Anna asks for the numbers.' }) + '\n', { headers: { 'content-type': 'application/x-ndjson' } }))
    return server
  }

  it('lists what a conversation asks of you, and ↵ makes the one picked, linked to it', async () => {
    const server = await start(withAi())
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelector('.reader')).toBeTruthy())
    press('j', { metaKey: true })
    fireEvent.click(await screen.findByRole('button', { name: /Suggest tasks/ }))
    const list = await screen.findByRole('listbox', { name: 'Tasks to make' })
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('Send Anna the numbers'), 'Book the room'])
    fireEvent.keyDown(screen.getByRole('region', { name: 'Suggested tasks' }), { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST tasks')[0]?.body).toMatchObject({ list: 'local', title: 'Send Anna the numbers', due: dayOf(2), mail: { messageId: server.mail[0].messageId, accountId: 'a1' } }))
    expect(server.requests('POST ai/tasks')[0].body.items[0].messageId).toBe(server.mail[0].messageId)
    await waitFor(() => expect(within(list).getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true'))
    fireEvent.keyDown(screen.getByRole('region', { name: 'Suggested tasks' }), { key: 'Tab' })
    expect(await screen.findByRole('textbox', { name: 'New task from this conversation' })).toHaveValue('Book the room')
  })

  async function suggesting(server: FakeServer) {
    await start(server)
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelector('.reader')).toBeTruthy())
    press('j', { metaKey: true })
    fireEvent.click(await screen.findByRole('button', { name: /Suggest tasks/ }))
    return screen.findByRole('region', { name: 'Suggested tasks' })
  }

  async function suggested(server: FakeServer) {
    const panel = await suggesting(server)
    await within(panel).findByRole('listbox', { name: 'Tasks to make' })
    return panel
  }

  it('shows only how to close it while there is no task to make', async () => {
    const server = withAi()
    server.on('POST ai/tasks', () => ({ suggestions: [] }))
    const panel = await suggesting(server)
    await within(panel).findByText('Nothing here asks anything of you.')
    expect(panel.querySelector('.write-bar')).toHaveTextContent(/^Esc closes$/)
  })

  it('drops the error once the task is made after all', async () => {
    const server = withAi()
    let full = true
    server.on('POST tasks', () => {
      if (full) throw new Error('The list is full.')
      return task('new', 'Send Anna the numbers')
    })
    const panel = await suggested(server)
    fireEvent.keyDown(panel, { key: 'Enter' })
    await within(panel).findByText('The list is full.')
    full = false
    fireEvent.keyDown(panel, { key: 'Enter' })
    await within(panel).findByLabelText('Made')
    expect(within(panel).queryByText('The list is full.')).toBeNull()
  })

  it('makes a task once, though ↵ is pressed twice', async () => {
    const server = withAi()
    const panel = await suggested(server)
    fireEvent.keyDown(panel, { key: 'Enter' })
    fireEvent.keyDown(panel, { key: 'Enter' })
    await within(panel).findByLabelText('Made')
    expect(server.requests('POST tasks')).toHaveLength(1)
  })
})

describe('starring and putting off tasks', () => {
  const row = (title: string) => [...document.querySelectorAll<HTMLElement>('.tasks-list .task')].find((n) => n.textContent?.includes(title))!

  it('stars with S, from the star on its row and from the buttons over it, as mail does', async () => {
    await openTasks()
    press('s')
    await waitFor(() => expect(patches('t1')[0]?.body).toEqual({ important: true }))
    fireEvent.click(within(row('passport')).getByRole('button', { name: 'Star' }))
    await waitFor(() => expect(patches('t22')[0]?.body).toEqual({ important: false }))
    press('j')
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Task' })).getByRole('button', { name: 'Star' }))
    await waitFor(() => expect(patches('t22')[1]?.body).toEqual({ important: true }))
  })

  it('shows those starred with ⌘4, and those done by the day they were done with ⌘5, as the sidebar lists them', async () => {
    const server = withTasks()
    server.tasks.push(task('d1', 'File the receipts', { done: new Date().toISOString() }))
    await openTasks(server)
    press('4', { metaKey: true, shiftKey: true, code: 'Digit4' })
    await waitFor(() => expect(rows()).toEqual(['Make the passport appointment']))
    expect(screen.getByRole('button', { name: /^Starred/ })).toHaveTextContent('Starred1')
    press('5', { metaKey: true, shiftKey: true, code: 'Digit5' })
    await waitFor(() => expect(rows()).toEqual(['File the receipts']))
    expect(groups()).toEqual(['Today 1'])
  })

  it('puts a task off from its menu, to tomorrow, the weekend or next week', async () => {
    await openTasks()
    fireEvent.contextMenu(row('cost estimate'), { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tomorrow' }))
    await waitFor(() => expect(patches('t1')[0]?.body).toEqual({ due: dayOf(1) }))
    expect(toast()).toHaveTextContent('Due tomorrow')
  })

  it('moves every overdue task to today at once', async () => {
    const server = withTasks()
    server.tasks.push(task('t666666', 'Pay the invoice', { due: dayOf(-1) }))
    await openTasks(server)
    fireEvent.click(screen.getByRole('button', { name: 'Move all to today' }))
    await waitFor(() => expect([patches('t1')[0]?.body, patches('t666666')[0]?.body]).toEqual([{ due: dayOf(0) }, { due: dayOf(0) }]))
    expect(toast()).toHaveTextContent('2 tasks due today')
  })
})

describe('several tasks picked', () => {
  it('are picked with X and ⇧J, or a click with ⌘, and E, # and Z act on all of them', async () => {
    const server = withTasks()
    server.tasks.push(task('t666666', 'Pay the invoice', { due: dayOf(-1) }))
    await openTasks(server)
    press('x')
    press('J', { shiftKey: true })
    expect(document.querySelectorAll('.task[data-checked]')).toHaveLength(2)
    expect(screen.getByText('2 tasks selected')).toBeInTheDocument()
    press('e')
    await waitFor(() => expect([patches('t1')[0]?.body, patches('t666666')[0]?.body]).toEqual([{ done: true }, { done: true }]))
    expect(toast()).toHaveTextContent('2 tasks done')
    press('z')
    await waitFor(() => expect(rows()).toEqual(['Check the cost estimate', 'Pay the invoice', 'Make the passport appointment']))
    const row = (title: string) => [...document.querySelectorAll('.tasks-list .task')].find((n) => n.textContent?.includes(title))!
    fireEvent.click(row('cost estimate'))
    fireEvent.click(row('passport'), { metaKey: true })
    press('#')
    await waitFor(() => expect(rows()).toEqual(['Pay the invoice']))
    expect(toast()).toHaveTextContent('Deleted 2 tasks')
  })

  it('go to another list together with V, and Esc picks the one alone again', async () => {
    const server = withTasks()
    server.taskLists.push({ ...server.taskLists[0], id: 'work', name: 'Work' })
    await openTasks(server)
    press('a', { metaKey: true })
    expect(document.querySelectorAll('.task[data-checked]')).toHaveLength(2)
    press('v')
    fireEvent.click(await screen.findByText('On this Mac · Work', { selector: '.palette *' }))
    await waitFor(() => expect([patches('t1')[0]?.body, patches('t22')[0]?.body]).toEqual([{ list: 'work' }, { list: 'work' }]))
    press('a', { metaKey: true })
    press('Escape')
    expect(document.querySelectorAll('.task[data-checked]')).toHaveLength(0)
  })
})

describe('Lists’ column', () => {
  const item = (name: string) => within(screen.getByRole('navigation', { name: 'Tasks' })).getByRole('button', { name: new RegExp(`^${name}`) })

  it('shows a list alone and takes tasks dropped on it', async () => {
    const server = withTasks()
    server.taskLists.push({ ...server.taskLists[0], id: 'local:2', name: 'Errands' })
    server.tasks.push(task('e1', 'Buy stamps', { list: 'local:2' }))
    await openTasks(server)
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(item('Errands')).toHaveTextContent('Errands1'))
    fireEvent.click(item('Errands'))
    await waitFor(() => expect(rows()).toEqual(['Buy stamps']))
    fireEvent.click(item('All lists'))
    await waitFor(() => expect(rows()).toHaveLength(5))
    const dataTransfer = { types: ['text/plain'], setData: () => {}, effectAllowed: '', dropEffect: '' }
    fireEvent.dragStart([...document.querySelectorAll('.tasks-list .task')].find((n) => n.textContent?.includes('Lea'))!, { dataTransfer })
    fireEvent.dragOver(item('Errands'), { dataTransfer })
    fireEvent.drop(item('Errands'), { dataTransfer })
    await waitFor(() => expect(patches('t4444')[0]?.body).toEqual({ list: 'local:2' }))
  })

  it('shows every list again on its key after one was shown alone', async () => {
    const server = withTasks()
    server.taskLists.push({ ...server.taskLists[0], id: 'local:2', name: 'Errands' })
    server.tasks.push(task('e1', 'Buy stamps', { list: 'local:2' }))
    await openTasks(server)
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    fireEvent.click(await waitFor(() => item('Errands')))
    await waitFor(() => expect(rows()).toEqual(['Buy stamps']))
    press('1', { metaKey: true, shiftKey: true, code: 'Digit1' })
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    await waitFor(() => expect(rows()).toHaveLength(5))
  })

  it('says once that an empty list shown alone is empty', async () => {
    const server = withTasks()
    server.taskLists.push({ ...server.taskLists[0], id: 'local:2', name: 'Errands' })
    await openTasks(server)
    press('6', { metaKey: true, shiftKey: true, code: 'Digit6' })
    fireEvent.click(await waitFor(() => item('Errands')))
    await screen.findByText('New task…', { selector: '.tasks-list button' })
    expect(screen.queryByText('Nothing to do here.')).toBeNull()
  })
})

describe('a task’s page', () => {
  it('shows its notes formatted, a link in them opening with a click', async () => {
    const server = withTasks()
    server.tasks[0] = { ...server.tasks[0], notes: 'Ask **Anna** first\nThe plan: https://example.com/plan' }
    await openTasks(server)
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const notes = screen.getByRole('textbox', { name: 'Notes' })
    expect(notes.querySelector('strong')).toHaveTextContent('Anna')
    fireEvent.mouseDown(within(notes).getByText('https://example.com/plan'))
    expect(opened).toHaveBeenCalledWith('https://example.com/plan', '_blank', 'noopener,noreferrer')
    expect(document.querySelector('.task-notes-line')).toHaveTextContent('Ask Anna first')
  })

  it('changes a step where it is, makes pasted lines a step each, and ⇧Tab makes a step a task of its own', async () => {
    const server = await openTasks()
    press('2', { metaKey: true, shiftKey: true, code: 'Digit2' })
    const step = await screen.findByDisplayValue('Usage numbers')
    fireEvent.change(step, { target: { value: 'Usage numbers for Q3' } })
    fireEvent.blur(step)
    await waitFor(() => expect(patches('t55555')[0]?.body).toEqual({ title: 'Usage numbers for Q3' }))
    fireEvent.paste(screen.getByRole('textbox', { name: 'Add a step' }), { clipboardData: { getData: () => '- Book the room\n- Print the handouts\n' } })
    await waitFor(() => expect(server.requests('POST tasks').map((c) => [c.body.title, c.body.parent])).toEqual([['Book the room', 't333'], ['Print the handouts', 't333']]))
    fireEvent.keyDown(screen.getByDisplayValue('Usage numbers for Q3'), { key: 'Tab', shiftKey: true })
    await waitFor(() => expect(patches('t55555').at(-1)?.body).toEqual({ parent: null }))
  })
})
