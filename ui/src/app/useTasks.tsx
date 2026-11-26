import { useEffect, useMemo, useRef, useState } from 'react'
import { call } from '../api'
import { isFeed } from '../mail/threadFacts'
import { inOrder } from '../order'
import { askColorFor, askName, askRename } from './shared'
import { named, type Command } from '../components/Palette'
import { t, tn } from '../i18n'
import type { AppLink } from '../links'
import { computer } from '../platform'
import { listName, movableTo, tasksByMail, type TaskMode } from '../tasks/tasks'
import { colorOf } from '../placing'
import type { TasksHandle } from '../tasks/TasksView'
import { mailOf, type Thread } from '../mail/threads'
import { useData } from './data'
import { useScreen } from './screen'
import { useView } from './view'
import { useTaskActions, type TaskData } from '../tasks/taskActions'
import { usePlace } from './places'
import { sectionOn } from '../../../server/sections.ts'
import { bareSubject } from '../../../server/mail/subjects.ts'
import { sameName } from '../../../server/text/fold.ts'
import { TaskStrip } from '../tasks/TaskStrip'
import type { Task, TaskList, TaskMail } from '../../../server/api/tasks.js'
import type { TaskSuggestion } from '../../../server/api/ai.js'

export function useTasks({ openMail }: { openMail: (messageId: string, accountId?: string) => void }) {
  const { accounts, settings, notify } = useData()
  const { setOverlay, openSettings, remember } = useScreen()
  const { section, showSection } = useView()
  const tasksOpen = section === 'tasks'
  const [place, setPlace] = usePlace('tasks', { mode: 'today', list: null })
  const { mode: taskMode, list: taskFocus } = place
  const setTaskMode = (mode: TaskMode) => setPlace((p) => ({ ...p, mode }))
  const setTaskFocus = (list: string | null) => setPlace((p) => ({ ...p, list }))
  const [draggedTasks, setDraggedTasks] = useState<Task[] | null>(null)
  const [fetched, setTaskData] = useState<TaskData | null>(null)
  const listOrder = settings.sidebar?.order?.taskLists
  const taskData = useMemo(() => fetched && { ...fetched, lists: inOrder(fetched.lists, (l) => l.id, listOrder) }, [fetched, listOrder])
  const tasksView = useRef<TasksHandle | null>(null)
  const tasksOn = sectionOn(settings, 'tasks')
  const all = accounts ?? []

  const [renamed, setRenamed] = useState<Record<string, string>>({})
  const refreshTasks = (moved?: Record<string, string>) =>
    call('GET /api/tasks')
      .then((data) => (setTaskData(data), moved && setRenamed(moved)))
      .catch(() => {})
  useEffect(() => {
    if (taskFocus && taskData && !taskData.lists.some((l) => l.id === taskFocus)) setTaskFocus(null)
  }, [taskFocus, taskData])
  useEffect(() => {
    if (tasksOn) refreshTasks()
  }, [tasksOn])

  function openTasks() {
    if (tasksOn) showSection('tasks')
  }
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
  const showMode = (mode: TaskMode) => showing((view) => view.setMode(mode))
  const showList = (id: string | null) => showing((view) => view.showList(id))
  const showTask = (id: string) => showing((view) => view.show(id))

  const taskDialogs = useTaskActions({
    data: taskData,
    setData: (change) => setTaskData((d) => (d ? change(d) : d)),
    reload: () => refreshTasks(),
    accounts: all,
    notify: (text, undo) => notify(text, undo, 6000),
    remember: (run) => remember({ run }),
    onShow: showTask,
  })
  const taskActions: typeof taskDialogs.actions = { ...taskDialogs.actions, pickList: (tasks) => chooseTaskList(tasks), openMail: (mail) => openTaskMail(mail) }
  const hiddenLists = settings.calendarTasksHidden ?? []
  const doneHidden = settings.calendarDoneHidden !== false
  const calendarData = useMemo(
    () => taskData && { ...taskData, tasks: taskData.tasks.filter((task) => !hiddenLists.includes(task.list) && !(doneHidden && task.done)) },
    [taskData, hiddenLists.join(), doneHidden],
  )
  const calendarTasks = tasksOn ? { data: calendarData, actions: taskActions, onOpen: (task: Task) => showTask(task.id) } : undefined
  const mailTasks = useMemo(() => tasksByMail(tasksOn ? (taskData?.tasks ?? []) : []), [taskData, tasksOn])
  const taskOf = (thread: Thread): Task | undefined => thread.messages.map((m) => m.messageId && mailTasks.get(m.messageId)).find(Boolean) || undefined
  const stripOf = (thread: Thread) => {
    const task = taskOf(thread)
    return task && <TaskStrip task={task} lists={taskData?.lists ?? []} actions={taskActions} onOpen={() => showTask(task.id)} />
  }
  const suggestedFor = (thread: Thread) =>
    tasksOn && settings.ai?.ready && !isFeed(thread)
      ? {
          make: async (s: TaskSuggestion) => void (await taskActions.make({ title: s.title, due: s.due }, mailOf(thread))),
          edit: (s: TaskSuggestion) => taskActions.create({ text: s.title, due: s.due, mail: mailOf(thread) }),
        }
      : undefined

  const ownLists = () => (taskData?.lists ?? []).filter((l) => l.source === 'local')

  function chooseList(lists: TaskList[], placeholder: string, onPick: (list: TaskList) => void) {
    if (lists.length === 1) return onPick(lists[0])
    setOverlay({ name: 'palette', commands: lists.map((l) => ({ id: `list:${l.id}`, label: listName(l, all), group: t('Lists'), swatch: colorOf(l, all), run: () => onPick(l) })), placeholder })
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

  function renameTaskList(list?: TaskList) {
    if (!list) return chooseList(taskData?.lists ?? [], t('Rename task list…'), renameTaskList)
    askRename(setOverlay, listName(list, all), t('Tasks'), (name, done) => changeTaskList(list, { name }, done))
  }

  const hideTaskList = (list: TaskList, hidden: boolean) =>
    changeTaskList(list, { hidden }, hidden ? t('Hid {list}', { list: listName(list, all) }) : t('Showing {list}', { list: listName(list, all) }))

  function colorTaskList(list?: TaskList) {
    if (!list) return chooseList(taskData?.lists ?? [], t('Color for which list…'), colorTaskList)
    askColorFor(setOverlay, listName(list, all), (chosen, done) => changeTaskList(list, { color: chosen && chosen.shown }, done))
  }

  function deleteTaskList(list?: TaskList) {
    if (!list) return chooseList(ownLists(), t('Delete task list…'), deleteTaskList)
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

  const tasksIn = (list: TaskList) => (taskData?.tasks ?? []).filter((task) => task.list === list.id && !task.parent).length

  function taskListMenu(list: TaskList): Command[] {
    const [adding, changing] = listCommands(list)
    return [
      ...adding,
      { id: 'menu:new', label: t('New list…'), group: '', run: newTaskList },
      ...changing,
      { id: 'menu:hide', label: list.hidden ? t('Show') : t('Hide'), group: '', run: () => hideTaskList(list, !list.hidden) },
      ...(list.source === 'local' && ownLists().length > 1 ? [{ id: 'menu:delete', label: t('Delete…'), group: '', danger: true, run: () => deleteTaskList(list) }] : []),
    ]
  }

  function listCommands(list: TaskList): [Command[], Command[]] {
    return [
      list.writable ? [{ id: 'menu:task', label: t('New task in it…'), group: '', run: () => taskActions.create({ list: list.id }) }] : [],
      [
        { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameTaskList(list) },
        { id: 'menu:color', label: t('Color…'), group: '', run: () => colorTaskList(list) },
      ],
    ]
  }

  function newTaskList() {
    askName(setOverlay, {
      placeholder: computer(t('Name of the new list on this Mac…')),
      group: t('Tasks'),
      label: (name) => named('New list {name}', { name }),
      onName: async (name) => {
        try {
          const list = await call('POST /api/tasks/lists', { name })
          await refreshTasks()
          notify(t('Made the list {name}', { name: list.name }))
          showMode('lists')
        } catch (e) {
          notify((e as Error).message)
        }
      },
    })
  }

  const openTaskMail = (mail: TaskMail) => openMail(mail.messageId, mail.accountId ?? undefined)

  function taskFrom(thread: Thread | undefined, markDone: (list: Thread[]) => void) {
    if (!tasksOn || !thread || isFeed(thread)) return false
    const mail = mailOf(thread)
    if (!mail) return notify(t('That message has no Message-ID to link a task to.')), true
    taskActions.create({ text: bareSubject(thread.subject || ''), mail, andDone: { label: t('and mark the conversation Done'), run: () => markDone([thread]) } })
    return true
  }

  function chooseTaskList(tasks: Task[]) {
    const lists = (taskData?.lists ?? []).filter((l) => movableTo(tasks, l))
    if (!lists.length) return notify(t('There is no other list to move it to.'))
    setOverlay({
      name: 'palette',
      placeholder: tasks.length > 1 ? tn(tasks.length, 'Move {n} task to…', 'Move {n} tasks to…') : t('Move “{title}” to…', { title: tasks[0].title }),
      commands: lists.map((l) => ({ id: `task-list ${l.id}`, label: listName(l, all), group: t('Lists'), swatch: colorOf(l, all), run: () => void moveTasks(tasks, l) })),
    })
  }

  async function moveTasks(tasks: Task[], list: TaskList) {
    const moved = await Promise.all(tasks.filter((task) => task.list !== list.id).map((task) => taskActions.change(task, { list: list.id })))
    if (moved.some(Boolean)) notify(t('Moved to {list}', { list: listName(list, all) }))
  }

  function openLink(link: Extract<AppLink, { action: 'tasks' | 'task' }>) {
    if (link.action === 'tasks') {
      setOverlay(null)
      showMode(link.view ?? 'today')
      return
    }
    const lists = taskData?.lists ?? []
    const isNamed = (l: TaskList) => [l.id, l.name, listName(l, all)].some((n) => sameName(n, link.list))
    const list = link.list ? lists.find(isNamed) : undefined
    if (link.list && !list) notify(t('There is no list {list}; the task goes in the one shown.', { list: link.list }), false, 6000)
    return taskActions.create({ text: link.title, due: link.due, notes: link.notes, list: list?.id })
  }

  const taskCommands = (suggest?: () => void): Command[] => [
    ...(suggest ? [{ id: 'ai-tasks', label: t('Suggest tasks from this conversation'), group: t('Tasks'), run: suggest }] : []),
    { id: 'task-lists', label: t('Manage task lists'), group: t('Tasks'), run: () => openSettings('tasks') },
    { id: 'new-task-list', label: t('New task list'), group: t('Tasks'), run: newTaskList },
    { id: 'rename-task-list', label: t('Rename task list'), group: t('Tasks'), run: () => renameTaskList() },
    { id: 'task-list-color', label: t('Task list color'), group: t('Tasks'), run: () => colorTaskList() },
    ...(ownLists().length > 1 ? [{ id: 'delete-task-list', label: t('Delete task list'), group: t('Tasks'), run: () => deleteTaskList() }] : []),
    { id: 'tasks-refresh', label: t('Fetch tasks again'), group: t('Tasks'), run: () => void call('POST /api/tasks/refresh').then(() => refreshTasks()).catch((e) => notify((e as Error).message)) },
  ]

  return {
    tasksOn,
    taskData,
    tasksView,
    refreshTasks,
    renamed,
    dialogs: taskDialogs,
    actions: taskActions,
    calendarTasks,
    doneHidden,
    taskOf,
    stripOf,
    suggestedFor,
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
    listCommands,
    newTaskList,
    tasksIn,
    confirmDeleteTaskList,
    openTaskMail,
    taskFrom,
    chooseTaskList,
    moveTasks,
    openLink,
    commands: taskCommands,
  }
}
