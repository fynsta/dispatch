import { useEffect, useMemo, useRef, useState } from 'react'
import { call, displayName, FEEDS, FOLDER_COLORS, type Task, type TaskList, type TaskMail } from '../api'
import { Confirm } from '../components/Confirm'
import { named, type Command } from '../components/Palette'
import { t, tn } from '../i18n'
import type { AppLink } from '../links'
import { computer } from '../platform'
import { listColor, listName, TASK_MODES, tasksByMail, type TaskMode } from '../tasks/tasks'
import { type TaskData, type TasksHandle } from '../tasks/TasksView'
import type { Thread } from '../mail/threads'
import { useData } from './data'
import { useScreen } from './screen'
import { useView } from './view'
import { useTaskActions } from '../tasks/taskActions'

/** What a task made from a conversation links to: its newest message with a Message-ID; none without one. */
export function mailOf(thread: Thread): TaskMail | undefined {
  const message = thread.messages.findLast((m) => !m.draft && m.messageId) ?? thread.latest
  if (!message.messageId) return undefined
  return { messageId: message.messageId, accountId: thread.accountId, subject: thread.subject || null, from: message.from ? displayName(message.from) : null, address: message.from?.address ?? null, date: message.date }
}

/**
 * Tasks, shown in place of the list as the calendar is, and every list and task, loaded again when the server says; what
 * changes them, from Tasks, the reader and the palette; and the lists on this Mac, made, renamed, colored and deleted as
 * folders are. `leave` makes way for Tasks: the conversation read, and the calendar.
 */
export function useTasks({
  leave,
  openMail,
  markDone,
}: {
  leave: () => void
  openMail: (messageId: string, accountId?: string) => void
  markDone: (list: Thread[]) => void
}) {
  const { accounts, settings, notify, k } = useData()
  const { setOverlay, openSettings, remember } = useScreen()
  const { viewKey } = useView()
  const [tasksOpen, setTasksOpen] = useState(false)
  // The way Tasks show, and in Lists the list shown alone, which their sidebar picks; and the tasks dragged onto a list there.
  const [taskMode, setTaskMode] = useState<TaskMode>('today')
  const [taskFocus, setTaskFocus] = useState<string | null>(null)
  const [draggedTasks, setDraggedTasks] = useState<Task[] | null>(null)
  const [taskData, setTaskData] = useState<TaskData | null>(null)
  const tasksView = useRef<TasksHandle | null>(null)
  const tasksOn = settings.tasks !== false
  const all = accounts ?? []

  // The tasks a stand-in's ID became once their server made them (server/tasks/waiting.ts), for the one picked to follow.
  const [renamed, setRenamed] = useState<Record<string, string>>({})
  // Given with the tasks they name, so the one picked is never looked for before it is there.
  const refreshTasks = (moved?: Record<string, string>) =>
    call('GET /api/tasks')
      .then((data) => (setTaskData(data), moved && setRenamed(moved)))
      .catch(() => {})
  // Turned off in Settings, Tasks leave the screen.
  useEffect(() => {
    if (!tasksOn) setTasksOpen(false)
    else refreshTasks()
  }, [tasksOn])
  // Another view, picked anywhere, takes Tasks' place.
  useEffect(() => setTasksOpen(false), [viewKey])

  function openTasks() {
    if (!tasksOn) return
    leave()
    // Opened again, they show Today.
    if (!tasksOpen) (setTaskMode('today'), setTaskFocus(null))
    setTasksOpen(true)
  }
  // What Tasks are asked to show, from a reminder, a link or the palette, done once they are there with the tasks loaded.
  const [toShow, setToShow] = useState<{ show: (view: TasksHandle) => void } | null>(null)
  useEffect(() => {
    if (!toShow || !tasksOpen || !taskData || !tasksView.current) return
    toShow.show(tasksView.current)
    setToShow(null)
  }, [toShow, tasksOpen, taskData])
  function showing(show: (view: TasksHandle) => void) {
    if (!tasksOn) return
    openTasks()
    setToShow({ show })
  }
  /** Tasks on one of their views, a list alone, or with a task shown. */
  const showMode = (mode: TaskMode) => showing((view) => view.setMode(mode))
  const showList = (id: string | null) => showing((view) => view.showList(id))
  const showTask = (id: string) => showing((view) => view.show(id))

  // What changes tasks, from Tasks, the reader and the palette; Tab in the line that makes one shows it in Tasks.
  const taskDialogs = useTaskActions({
    data: taskData,
    setData: (change) => setTaskData((d) => (d ? change(d) : d)),
    reload: () => refreshTasks(),
    accounts: all,
    notify: (text, undo) => notify(text, undo, 6000),
    remember: (run) => remember({ run }),
    onShow: showTask,
  })
  // Moving a task and opening its conversation are the app's, which a task's menu offers wherever it shows.
  const taskActions: typeof taskDialogs.actions = { ...taskDialogs.actions, pickList: (tasks) => chooseTaskList(tasks), openMail: (mail) => openTaskMail(mail) }
  // Tasks on their days in the calendar and the day beside the mail, but those of the lists its sidebar unticks, and, unless Settings shows them, those done.
  const leftOut = settings.calendarTasksHidden ?? []
  const doneHidden = settings.calendarDoneHidden !== false
  const calendarData = useMemo(
    () => taskData && { ...taskData, tasks: taskData.tasks.filter((task) => !leftOut.includes(task.list) && !(doneHidden && task.done)) },
    [taskData, leftOut.join(), doneHidden],
  )
  const calendarTasks = tasksOn ? { data: calendarData, actions: taskActions, onOpen: (task: Task) => showTask(task.id) } : undefined
  // The open tasks made from mail, by the mail's Message-ID: a conversation with one shows it.
  const mailTasks = useMemo(() => tasksByMail(tasksOn ? (taskData?.tasks ?? []) : []), [taskData, tasksOn])
  const taskOf = (t: Thread): Task | undefined => t.messages.map((m) => m.messageId && mailTasks.get(m.messageId)).find(Boolean) || undefined

  // ——— Task lists on this Mac: made, renamed, colored and deleted as folders are, from ⌘K and the menu on a list in Tasks. ———

  const ownLists = () => (taskData?.lists ?? []).filter((l) => l.source === 'local')

  /** The step after a list command: which list on this Mac; one alone needs no choosing. */
  function chooseOwnList(placeholder: string, onPick: (list: TaskList) => void) {
    const own = ownLists()
    if (own.length === 1) return onPick(own[0])
    setOverlay({ name: 'palette', commands: own.map((l) => ({ id: `list:${l.id}`, label: listName(l, all), group: computer(t('On this Mac')), swatch: listColor(l, all), run: () => onPick(l) })), placeholder })
  }

  async function changeTaskList(list: TaskList, patch: Partial<Pick<TaskList, 'name' | 'color' | 'hidden'>>, done: string) {
    try {
      await call('PATCH /api/tasks/lists/:id', { id: list.id }, patch)
      await refreshTasks()
      notify(done)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** ⌘K → Rename task list, or Rename… on a list in Tasks: its new name in the palette. */
  function renameTaskList(list?: TaskList) {
    if (!list) return chooseOwnList(t('Rename task list…'), renameTaskList)
    const name = listName(list, all)
    setOverlay({
      name: 'palette',
      commands: [],
      text: name,
      placeholder: t('New name for {list}…', { list: name }),
      typed: (to) => ({ id: 'name', ...named('Rename {list} to {name}', { list: name, name: to }), group: t('Tasks'), run: () => changeTaskList(list, { name: to }, t('Renamed {list} to {name}', { list: name, name: to })) }),
    })
  }

  /** A list hidden, its tasks with it, or shown again, from its menu in the sidebar. */
  const hideTaskList = (list: TaskList, hidden: boolean) =>
    changeTaskList(list, { hidden }, hidden ? t('Hid {list}', { list: listName(list, all) }) : t('Showing {list}', { list: listName(list, all) }))

  /** A list renamed where it shows, in Lists' column. */
  const renameTaskListTo = (list: TaskList, name: string) => changeTaskList(list, { name }, t('Renamed {list} to {name}', { list: listName(list, all), name }))

  /** ⌘K → Task list color, or Color… on a list in Tasks: the folders' colors, or none for the accent. */
  function colorTaskList(list?: TaskList) {
    if (!list) return chooseOwnList(t('Color for which list…'), colorTaskList)
    const name = listName(list, all)
    const set = (color: string | null) => changeTaskList(list, { color }, color ? t('Colored {list}', { list: name }) : t('Took the color off {list}', { list: name }))
    setOverlay({
      name: 'palette',
      commands: [
        ...FOLDER_COLORS.map((c) => ({ id: `color:${c.color}`, label: t(c.name), group: computer(t('On this Mac')), swatch: c.shown, run: () => set(c.shown) })),
        { id: 'color:none', label: t('No color'), group: computer(t('On this Mac')), swatch: null, run: () => set(null) },
      ],
      placeholder: t('Color for {list}…', { list: name }),
    })
  }

  /** ⌘K → Delete task list, or Delete… on a list in Tasks: asks first, saying how many tasks go with it. The last stays. */
  function deleteTaskList(list?: TaskList) {
    if (!list) return chooseOwnList(t('Delete task list…'), deleteTaskList)
    if (ownLists().length < 2) return notify(computer(t('The last list on this Mac can’t be deleted.')))
    setOverlay({ name: 'delete-task-list', list })
  }

  async function confirmDeleteTaskList(list: TaskList) {
    try {
      await call('DELETE /api/tasks/lists/:id', { id: list.id })
      await refreshTasks()
      notify(t('Deleted {list}', { list: listName(list, all) }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Asks before a list on this Mac is deleted, saying how many tasks go with it. */
  function deleteListDialog(list: TaskList, onClose: () => void) {
    const count = (taskData?.tasks ?? []).filter((task) => task.list === list.id && !task.parent).length
    const name = listName(list, all)
    return (
      <Confirm
        title={t('Delete {list}?', { list: name })}
        detail={count ? tn(count, 'Its {n} task goes too. This can’t be undone.', 'Its {n} tasks go too. This can’t be undone.') : t('It holds no tasks.')}
        confirm={t('Delete {list}', { list: name })}
        cancel={t('Keep')}
        danger
        onConfirm={() => confirmDeleteTaskList(list)}
        onClose={onClose}
      />
    )
  }

  /** A list's right-click menu in Tasks: a task in it, another list, and for one on this Mac what a folder's menu has. */
  function taskListMenu(list: TaskList): Command[] {
    const own = list.source === 'local'
    const more = ownLists().length > 1
    return [
      ...(list.writable ? [{ id: 'menu:task', label: t('New task in it…'), group: '', run: () => taskActions.create({ list: list.id }) }] : []),
      { id: 'menu:new', label: t('New list…'), group: '', run: newTaskList },
      ...(own
        ? [
            { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameTaskList(list) },
            { id: 'menu:color', label: t('Color…'), group: '', run: () => colorTaskList(list) },
          ]
        : []),
      { id: 'menu:hide', label: list.hidden ? t('Show') : t('Hide'), group: '', run: () => hideTaskList(list, !list.hidden) },
      ...(own && more ? [{ id: 'menu:delete', label: t('Delete…'), group: '', run: () => deleteTaskList(list) }] : []),
    ]
  }

  /** ⌘K → New task list: its name, then it is made on this Mac and shown in Tasks' Lists, where C makes a task in it. */
  function newTaskList() {
    setOverlay({
      name: 'palette',
      commands: [],
      text: '',
      placeholder: computer(t('Name of the new list on this Mac…')),
      typed: (name) => ({
        id: 'name',
        ...named('New list {name}', { name }),
        group: t('Tasks'),
        run: async () => {
          try {
            const list = await call('POST /api/tasks/lists', { name })
            await refreshTasks()
            notify(t('Made the list {name}', { name: list.name }))
            showMode('lists')
          } catch (e) {
            notify((e as Error).message)
          }
        },
      }),
    })
  }

  /** A task's conversation, found by its Message-ID among all mail, so U goes back to that. */
  const openTaskMail = (mail: TaskMail) => openMail(mail.messageId, mail.accountId ?? undefined)

  /** T: a task from a conversation, linked to its newest message, which ⌘↵ makes and marks the conversation Done. */
  function taskFrom(thread: Thread | undefined) {
    if (!tasksOn || !thread || thread.accountId === FEEDS) return false
    const mail = mailOf(thread)
    if (!mail) return notify(t('That message has no Message-ID to link a task to.')), true
    const subject = (thread.subject || '').replace(/^((re|fwd?|aw|wg|sv|vs)\s*:\s*)+/i, '').trim()
    taskActions.create({ text: subject, mail, andDone: { label: t('and mark the conversation Done'), run: () => markDone([thread]) } })
    return true
  }

  /** V in Tasks: another list for tasks, from the palette. */
  function chooseTaskList(tasks: Task[]) {
    const lists = (taskData?.lists ?? []).filter((l) => l.writable && !l.hidden && tasks.some((task) => task.list !== l.id))
    if (!lists.length) return notify(t('There is no other list to move it to.'))
    setOverlay({
      name: 'palette',
      placeholder: tasks.length > 1 ? tn(tasks.length, 'Move {n} task to…', 'Move {n} tasks to…') : t('Move “{title}” to…', { title: tasks[0].title }),
      commands: lists.map((l) => ({ id: `task-list ${l.id}`, label: listName(l, all), group: t('Lists'), swatch: listColor(l, all), run: () => void moveTasks(tasks, l) })),
    })
  }

  async function moveTasks(tasks: Task[], list: TaskList) {
    const moved = await Promise.all(tasks.filter((task) => task.list !== list.id).map((task) => taskActions.change(task, { list: list.id })))
    if (moved.some(Boolean)) notify(t('Moved to {list}', { list: listName(list, all) }))
  }

  /** A dispatch: link to Tasks: a view of them, or a new task, in the list it names if there is one. */
  function openLink(asked: Extract<AppLink, { action: 'tasks' | 'task' }>) {
    if (asked.action === 'tasks') {
      setOverlay(null)
      showMode(asked.view ?? 'today')
      return
    }
    const lists = taskData?.lists ?? []
    const named = (l: TaskList) => [l.id, l.name, listName(l, all)].some((n) => n.toLowerCase() === asked.list.toLowerCase())
    const list = asked.list ? lists.find(named) : undefined
    if (asked.list && !list) notify(t('There is no list {list}; the task goes in the one shown.', { list: asked.list }), false, 6000)
    return taskActions.create({ text: asked.title, due: asked.due, notes: asked.notes, list: list?.id })
  }

  /**
   * Tasks' commands, while they are on: what shows them, and what moves about them while they show. `fromConversation`
   * makes a task of the conversation shown, `suggest` asks AI for tasks in the one read.
   */
  const taskCommands = ({ fromConversation, suggest }: { fromConversation?: () => void; suggest?: () => void }): Command[] => [
    { id: 'new-task', label: t('New task'), group: t('Tasks'), keys: k('new-task'), run: () => taskActions.create() },
    ...(fromConversation ? [{ id: 'task', label: t('Task from this conversation'), group: t('Tasks'), keys: k('task'), run: fromConversation }] : []),
    ...(suggest ? [{ id: 'ai-tasks', label: t('Suggest tasks from this conversation'), group: t('Tasks'), run: suggest }] : []),
    ...(tasksOpen
      ? (['today', 'upcoming', 'anytime', 'lists'] as const).map((mode) => ({
          id: `tasks-${mode}`,
          label: t('Tasks: {view}', { view: t(TASK_MODES.find((m) => m.mode === mode)!.label) }),
          group: t('Tasks'),
          keys: k(`tasks-${mode}`),
          run: () => tasksView.current?.setMode(mode),
        }))
      : []),
    { id: 'task-lists', label: t('Manage task lists'), group: t('Tasks'), run: () => openSettings('tasks') },
    { id: 'new-task-list', label: t('New task list'), group: t('Tasks'), run: newTaskList },
    { id: 'rename-task-list', label: t('Rename task list'), group: t('Tasks'), run: () => renameTaskList() },
    { id: 'task-list-color', label: t('Task list color'), group: t('Tasks'), run: () => colorTaskList() },
    ...(ownLists().length > 1 ? [{ id: 'delete-task-list', label: t('Delete task list'), group: t('Tasks'), run: () => deleteTaskList() }] : []),
    { id: 'tasks-refresh', label: t('Fetch tasks again'), group: t('Tasks'), run: () => void call('POST /api/tasks/refresh').then(() => refreshTasks()).catch((e) => notify((e as Error).message)) },
  ]

  return {
    tasksOn,
    tasksOpen,
    close: () => setTasksOpen(false),
    taskData,
    tasksView,
    refreshTasks,
    renamed,
    dialogs: taskDialogs,
    actions: taskActions,
    calendarTasks,
    doneHidden,
    taskOf,
    openTasks,
    taskMode,
    setTaskMode,
    taskFocus,
    setTaskFocus,
    draggedTasks,
    setDraggedTasks,
    showMode,
    showList,
    showTask,
    taskListMenu,
    newTaskList,
    deleteListDialog,
    openTaskMail,
    taskFrom,
    chooseTaskList,
    moveTasks,
    renameTaskListTo,
    openLink,
    commands: taskCommands,
  }
}
