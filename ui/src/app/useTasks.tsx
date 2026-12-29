import { useEffect, useMemo, useRef, useState } from 'react'
import { call } from '../api'
import { isFeed } from '../mail/threadFacts'
import { inOrder } from '../order'
import { askColorFor, askName, askRename } from './asking'
import { named, type Command } from '../components/Palette'
import { t, tn } from '../i18n'
import type { AppLink } from './links'
import { computer } from '../platform'
import { listName, ownName, tasksByMail, type TaskMode } from '../tasks/tasks'
import { colorOf } from '../placing'
import type { TasksHandle } from '../tasks/TasksView'
import type { Thread } from '../mail/threads'
import { useData } from './data'
import { useScreen } from './screen'
import { useView } from './view'
import { useTaskActions, type TaskData } from '../tasks/taskActions'
import { usePlace } from './places'
import { sectionOn } from '../../../server/sections.ts'
import { bareSubject } from '../../../server/mail/subjects.ts'
import { sameName } from '../../../server/text/fold.ts'
import { TaskStrip } from '../tasks/TaskStrip'
import { shownInCalendar } from '../tasks/DayTasks'
import type { Task, TaskList, TaskMail } from '../../../server/api/tasks.ts'
import type { TaskSuggestion } from '../../../server/api/ai.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'
import { before } from '../undoing'

export function useTasks({ openMail }: { openMail: (messageId: string, accountId?: string) => void }) {
  const { accounts, settings, notify } = useData()
  const { setOverlay, openSettings, undoable, cannotUndo } = useScreen()
  const { section, showSection } = useView()
  const tasksOpen = section === 'tasks'
  const [place, setPlace] = usePlace('tasks', { mode: 'today', list: null })
  const { mode: taskMode, list: taskFocus } = place
  const setTaskMode = (mode: TaskMode) => setPlace((p) => ({ ...p, mode }))
  const setTaskFocus = (list: string | null) => setPlace((p) => ({ ...p, list }))
  const [draggedTasks, setDraggedTasks] = useState<Task[] | null>(null)
  const [fetched, setTaskData] = useState<TaskData | null>(null)
  const listOrder = settings.sidebar.order.taskLists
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

  const [toShow, setToShow] = useState<{ show: (view: TasksHandle) => void } | null>(null)
  useEffect(() => {
    if (!toShow || !tasksOpen || !taskData || !tasksView.current) return
    toShow.show(tasksView.current)
    setToShow(null)
  }, [toShow, tasksOpen, taskData])
  function showInTasks(show: (view: TasksHandle) => void) {
    if (!tasksOn) return
    showSection('tasks')
    setToShow({ show })
  }
  const showMode = (mode: TaskMode) => showInTasks((view) => view.setMode(mode))
  const showList = (id: string | null) => showInTasks((view) => view.showList(id))
  const showTask = (id: string) => showInTasks((view) => view.show(id))
  const openTaskMail = (mail: TaskMail) => openMail(mail.messageId, mail.accountId ?? undefined)

  const taskDialogs = useTaskActions({
    data: taskData,
    setData: (change) => setTaskData((d) => (d ? change(d) : d)),
    reload: () => refreshTasks(),
    accounts: all,
    notify: (text, undo) => notify(text, undo, 6 * SECOND_MS),
    undoable,
    cannotUndo,
    onShow: showTask,
  })
  const taskActions: typeof taskDialogs.actions = { ...taskDialogs.actions, pickList: chooseTaskList, openMail: openTaskMail }
  const calendarData = useMemo(() => taskData && shownInCalendar(taskData, settings), [taskData, settings.calendarTasksHidden.join(), settings.calendarDoneHidden])
  const calendarTasks = tasksOn ? { data: calendarData, actions: taskActions, onOpen: (task: Task) => showTask(task.id) } : undefined
  const mailTasks = useMemo(() => tasksByMail(tasksOn ? (taskData?.tasks ?? []) : []), [taskData, tasksOn])
  const taskOf = (thread: Thread): Task | undefined => thread.messages.map((m) => m.messageId && mailTasks.get(m.messageId)).find(Boolean) || undefined
  const stripOf = (thread: Thread) => {
    const task = taskOf(thread)
    return task && <TaskStrip task={task} lists={taskData?.lists ?? []} actions={taskActions} onOpen={() => showTask(task.id)} />
  }
  const suggestedFor = (thread: Thread) =>
    tasksOn && settings.ai.ready && !isFeed(thread)
      ? {
          make: async (s: TaskSuggestion) => void (await taskActions.make({ title: s.title, due: s.due }, thread.taskMail())),
          edit: (s: TaskSuggestion) => taskActions.create({ text: s.title, due: s.due, mail: thread.taskMail() }),
        }
      : undefined

  const ownLists = () => (taskData?.lists ?? []).filter((l) => l.isLocal())

  const listPick = (id: string, list: TaskList, run: () => void): Command => ({ id, label: listName(list, all), group: t('Lists'), swatch: colorOf(list, all), run })

  function chooseList(lists: TaskList[], placeholder: string, onPick: (list: TaskList) => void) {
    if (lists.length === 1) return onPick(lists[0])
    setOverlay({ name: 'palette', commands: lists.map((l) => listPick(`list:${l.id}`, l, () => onPick(l))), placeholder })
  }

  const refreshAfter = <T,>(change: Promise<T>, then: (result: T) => void = () => {}) =>
    change
      .then(async (result) => {
        await refreshTasks()
        then(result)
      })
      .catch((e) => notify((e as Error).message))

  const changeTaskList = (list: TaskList, patch: Partial<Pick<TaskList, 'name' | 'color' | 'hidden'>>, done: string) =>
    refreshAfter(
      undoable(call('PATCH /api/tasks/lists/:id', { id: list.id }, patch), () => call('PATCH /api/tasks/lists/:id', { id: list.id }, before(list, patch)).then(() => refreshTasks())),
      () => notify(done, true),
    )

  function renameTaskList(list?: TaskList) {
    if (!list) return chooseList(taskData?.lists ?? [], t('Rename task list…'), renameTaskList)
    askRename(setOverlay, ownName(list), t('Tasks'), (name, done) => changeTaskList(list, { name }, done))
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

  const confirmDeleteTaskList = (list: TaskList) =>
    refreshAfter(cannotUndo(call('DELETE /api/tasks/lists/:id', { id: list.id })), () => notify(t('Deleted {list}', { list: listName(list, all) })))

  const tasksIn = (list: TaskList) => (taskData?.tasks ?? []).filter((task) => task.list === list.id && !task.isStep()).length

  function taskListMenu(list: TaskList): Command[] {
    const [adding, changing] = listCommands(list)
    return [
      ...adding,
      { id: 'menu:new', label: t('New list…'), group: '', run: newTaskList },
      ...changing,
      { id: 'menu:hide', label: list.hidden ? t('Show') : t('Hide'), group: '', run: () => hideTaskList(list, !list.hidden) },
      ...(list.isLocal() && ownLists().length > 1 ? [{ id: 'menu:delete', label: t('Delete…'), group: '', danger: true, run: () => deleteTaskList(list) }] : []),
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
      onName: (name) =>
        void refreshAfter(undoable(call('POST /api/tasks/lists', { name }), (list) => call('DELETE /api/tasks/lists/:id', { id: list.id }).then(() => refreshTasks())), (list) => {
          notify(t('Made the list {name}', { name: list.name }), true)
          showMode('lists')
        }),
    })
  }

  function taskFrom(thread: Thread | undefined, markDone: (list: Thread[]) => void) {
    if (!tasksOn || !thread) return false
    if (isFeed(thread)) return taskActions.create({ text: thread.subject, notes: thread.latest.link ?? undefined }), true
    const mail = thread.taskMail()
    if (!mail) return notify(t('That message has no Message-ID to link a task to.')), true
    taskActions.create({ text: bareSubject(thread.subject || ''), mail, andDone: { label: t('and mark the conversation done'), run: () => markDone([thread]) } })
    return true
  }

  function chooseTaskList(tasks: Task[]) {
    const lists = (taskData?.lists ?? []).filter((l) => l.canMoveInto(tasks))
    if (!lists.length) return notify(t('There is no other list to move it to.'))
    setOverlay({
      name: 'palette',
      placeholder: tasks.length > 1 ? tn(tasks.length, 'Move {n} task to…', 'Move {n} tasks to…') : t('Move “{title}” to…', { title: tasks[0].title }),
      commands: lists.map((l) => listPick(`task-list ${l.id}`, l, () => void moveTasks(tasks, l))),
    })
  }

  async function moveTasks(tasks: Task[], list: TaskList) {
    const moving = tasks.filter((task) => task.list !== list.id)
    if (await taskActions.change(moving, { list: list.id })) notify(t('Moved to {list}', { list: listName(list, all) }), true)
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
    if (link.list && !list) notify(t('There is no list {list}; the task goes in the one shown.', { list: link.list }), false, 6 * SECOND_MS)
    return taskActions.create({ text: link.title, due: link.due, notes: link.notes, list: list?.id })
  }

  const taskCommands = (suggest?: () => void): Command[] => [
    ...(suggest ? [{ id: 'ai-tasks', label: t('Suggest tasks from this conversation'), group: t('Tasks'), run: suggest }] : []),
    { id: 'task-lists', label: t('Manage task lists'), group: t('Tasks'), run: () => openSettings('tasks') },
    { id: 'new-task-list', label: t('New task list…'), group: t('Tasks'), run: newTaskList },
    { id: 'rename-task-list', label: t('Rename task list…'), group: t('Tasks'), run: () => renameTaskList() },
    { id: 'task-list-color', label: t('Task list color…'), group: t('Tasks'), run: () => colorTaskList() },
    ...(ownLists().length > 1 ? [{ id: 'delete-task-list', label: t('Delete task list…'), group: t('Tasks'), run: () => deleteTaskList() }] : []),
    { id: 'tasks-refresh', label: t('Fetch tasks again'), group: t('Tasks'), run: () => void refreshAfter(call('POST /api/tasks/refresh')) },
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
    taskOf,
    stripOf,
    suggestedFor,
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
