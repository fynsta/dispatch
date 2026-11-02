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

/** The mail a task made from a conversation links to: its newest message with a Message-ID; undefined without one. */
export function mailOf(thread: Thread): TaskMail | undefined {
  const message = thread.messages.findLast((m) => !m.draft && m.messageId) ?? thread.latest
  if (!message.messageId) return undefined
  return { messageId: message.messageId, accountId: thread.accountId, subject: thread.subject || null, from: message.from ? displayName(message.from) : null, address: message.from?.address ?? null, date: message.date }
}

/**
 * Tasks state: Tasks shown in place of the list (like the calendar), all lists and tasks (refetched when the server
 * reports a change), the actions that change them (from Tasks, the reader and the palette), and the local task lists
 * (created, renamed, colored and deleted like folders). `leave` closes the open conversation and the calendar.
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
  // The Tasks mode, the single list shown in Lists mode (picked in the sidebar), and the tasks being dragged onto a list.
  const [taskMode, setTaskMode] = useState<TaskMode>('today')
  const [taskFocus, setTaskFocus] = useState<string | null>(null)
  const [draggedTasks, setDraggedTasks] = useState<Task[] | null>(null)
  const [taskData, setTaskData] = useState<TaskData | null>(null)
  const tasksView = useRef<TasksHandle | null>(null)
  const tasksOn = settings.tasks !== false
  const all = accounts ?? []

  // Maps a placeholder task ID to the real ID once the server created the task (server/tasks/waiting.ts), so the selected task can follow.
  const [renamed, setRenamed] = useState<Record<string, string>>({})
  // Set together with the tasks, so the selected task is never looked up before it exists.
  const refreshTasks = (moved?: Record<string, string>) =>
    call('GET /api/tasks')
      .then((data) => (setTaskData(data), moved && setRenamed(moved)))
      .catch(() => {})
  // Turning Tasks off in Settings closes them.
  useEffect(() => {
    if (!tasksOn) setTasksOpen(false)
    else refreshTasks()
  }, [tasksOn])
  // Picking any other view closes Tasks.
  useEffect(() => setTasksOpen(false), [viewKey])

  function openTasks() {
    if (!tasksOn) return
    leave()
    // Reopening starts at Today.
    if (!tasksOpen) (setTaskMode('today'), setTaskFocus(null))
    setTasksOpen(true)
  }
  // What a reminder, link or the palette asks Tasks to show; applied once Tasks are open and loaded.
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
  /** Opens Tasks in a mode, on a single list, or on a task. */
  const showMode = (mode: TaskMode) => showing((view) => view.setMode(mode))
  const showList = (id: string | null) => showing((view) => view.showList(id))
  const showTask = (id: string) => showing((view) => view.show(id))

  // Task actions for Tasks, the reader and the palette; Tab in the new-task line opens the task in Tasks.
  const taskDialogs = useTaskActions({
    data: taskData,
    setData: (change) => setTaskData((d) => (d ? change(d) : d)),
    reload: () => refreshTasks(),
    accounts: all,
    notify: (text, undo) => notify(text, undo, 6000),
    remember: (run) => remember({ run }),
    onShow: showTask,
  })
  // Moving a task and opening its conversation need app state, so every task menu gets them from here.
  const taskActions: typeof taskDialogs.actions = { ...taskDialogs.actions, pickList: (tasks) => chooseTaskList(tasks), openMail: (mail) => openTaskMail(mail) }
  // Tasks shown on their days in the calendar and day panel, minus lists unticked in its sidebar and (unless Settings shows them) done tasks.
  const hiddenLists = settings.calendarTasksHidden ?? []
  const doneHidden = settings.calendarDoneHidden !== false
  const calendarData = useMemo(
    () => taskData && { ...taskData, tasks: taskData.tasks.filter((task) => !hiddenLists.includes(task.list) && !(doneHidden && task.done)) },
    [taskData, hiddenLists.join(), doneHidden],
  )
  const calendarTasks = tasksOn ? { data: calendarData, actions: taskActions, onOpen: (task: Task) => showTask(task.id) } : undefined
  // Open tasks made from mail, by Message-ID, so a conversation can show its task.
  const mailTasks = useMemo(() => tasksByMail(tasksOn ? (taskData?.tasks ?? []) : []), [taskData, tasksOn])
  const taskOf = (thread: Thread): Task | undefined => thread.messages.map((m) => m.messageId && mailTasks.get(m.messageId)).find(Boolean) || undefined

  // ——— Task lists on this Mac: created, renamed, colored and deleted like folders, from ⌘K and a list's menu in Tasks. ———

  const ownLists = () => (taskData?.lists ?? []).filter((l) => l.source === 'local')

  /** Picks which local list a list command applies to; skipped when there is only one. */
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

  /** ⌘K → Rename task list, or Rename… on a list in Tasks: asks for the new name in the palette. */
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

  /** Hides a list and its tasks, or shows it again (sidebar menu). */
  const hideTaskList = (list: TaskList, hidden: boolean) =>
    changeTaskList(list, { hidden }, hidden ? t('Hid {list}', { list: listName(list, all) }) : t('Showing {list}', { list: listName(list, all) }))

  /** Renames a list inline in the Lists column. */
  const renameTaskListTo = (list: TaskList, name: string) => changeTaskList(list, { name }, t('Renamed {list} to {name}', { list: listName(list, all), name }))

  /** ⌘K → Task list color, or Color… on a list in Tasks: the folder colors, or none for the accent color. */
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

  /** ⌘K → Delete task list, or Delete… on a list in Tasks. Asks first; the last local list can't be deleted. */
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

  /** Confirmation dialog before deleting a local list, saying how many tasks go with it. */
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

  /** A list's context menu in Tasks: new task, new list, hide, and for local lists rename, color and delete. */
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

  /** ⌘K → New task list: asks for a name, creates the list on this Mac and shows it in Lists, where C adds a task to it. */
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

  /** Opens a task's conversation, found by Message-ID among all mail, so U goes back to it. */
  const openTaskMail = (mail: TaskMail) => openMail(mail.messageId, mail.accountId ?? undefined)

  /** T: new task from a conversation, linked to its newest message; ⌘↵ also marks the conversation Done. */
  function taskFrom(thread: Thread | undefined) {
    if (!tasksOn || !thread || thread.accountId === FEEDS) return false
    const mail = mailOf(thread)
    if (!mail) return notify(t('That message has no Message-ID to link a task to.')), true
    const subject = (thread.subject || '').replace(/^((re|fwd?|aw|wg|sv|vs)\s*:\s*)+/i, '').trim()
    taskActions.create({ text: subject, mail, andDone: { label: t('and mark the conversation Done'), run: () => markDone([thread]) } })
    return true
  }

  /** V in Tasks: palette to move tasks to another list. */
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

  /** Handles a dispatch: link to Tasks: opens a mode, or creates a task in the named list if it exists. */
  function openLink(link: Extract<AppLink, { action: 'tasks' | 'task' }>) {
    if (link.action === 'tasks') {
      setOverlay(null)
      showMode(link.view ?? 'today')
      return
    }
    const lists = taskData?.lists ?? []
    const isNamed = (l: TaskList) => [l.id, l.name, listName(l, all)].some((n) => n.toLowerCase() === link.list.toLowerCase())
    const list = link.list ? lists.find(isNamed) : undefined
    if (link.list && !list) notify(t('There is no list {list}; the task goes in the one shown.', { list: link.list }), false, 6000)
    return taskActions.create({ text: link.title, due: link.due, notes: link.notes, list: list?.id })
  }

  /**
   * Palette commands: new task, navigation while Tasks show, and list management. `fromConversation` makes a task of
   * the shown conversation; `suggest` asks AI for tasks in the open one.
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
