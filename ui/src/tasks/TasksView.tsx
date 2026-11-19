import { CalendarDays, ChevronDown, ChevronRight, Clock, ListChecks, Mail, Paperclip, Plus, Repeat, Star } from 'lucide-react'
import { forwardRef, useEffect, type ComponentProps, useImperativeHandle, useMemo, useRef, useState, type HTMLAttributes } from 'react'
import { FindButton, FindField } from '../components/FindField'
import { Sash } from '../components/Sash'
import { SectionHead } from '../components/SectionHead'
import type { Command } from '../components/Palette'
import { ContextMenu } from '../components/ContextMenu'
import { Empty } from '../components/EmptyArt'
import { useEmptied } from '../useEmptied'
import { useRowMotion } from '../useRowMotion'
import { useSettling } from './useSettling'
import { repeatText, startOfDay } from '../calendar/calendar'
import { locale, t, tn } from '../i18n'
import { titled, useKey } from '../keys'
import { useSelectedInView } from '../listKeys'
import { listStyle, Picked, starrable, TaskPage, TaskTools, Tick } from './TaskPage'
import { dueDay, dueText, groupsOf, late, listColor, listName, matches, notesLine, reordered, snoozes, stepsOf, TASK_MODES, tasksOnDay, type TaskGroup, type TaskMode } from './tasks'
import type { Account } from '../../../server/api/accounts.js'
import type { Task, TaskFields, TaskFile, TaskList, TaskMail } from '../../../server/api/tasks.js'
import { dayKey } from '../../../server/text/dates.ts'
import { phrase } from '../../../server/text/i18n.ts'

/*
 * Tasks (see TASKS.md and design/tasks.html): the view that replaces the list and reader, the selected task's page, the
 * quick-entry line, the due-date picker, and the strip above a conversation that has a task. `useTaskActions` holds the
 * operations, shared by the view, the reader and the palette.
 */

export type TaskData = { lists: TaskList[]; tasks: Task[] }

/** Prefill for a new task: typed text, the source conversation, the list, what ⌘↵ also does (`andDone`), and, from a link, the due date (unless the text sets one) and notes. */
export type NewTask = { text?: string; mail?: TaskMail; list?: string; andDone?: { label: string; run: () => void }; due?: string | null; notes?: string }

export type TaskActions = {
  /** Opens the quick-entry line. */
  create: (from?: NewTask) => void
  change: (task: Task, patch: TaskFields) => Promise<Task | null>
  /** Marks tasks done, or not done when all are already done. */
  toggleDone: (tasks: Task | Task[]) => void
  remove: (tasks: Task | Task[]) => void
  /** Stars tasks, or removes their stars. */
  star: (tasks: Task[], on: boolean) => void
  /** Sets the due date immediately, without the picker. */
  setDue: (tasks: Task[], due: string | null) => void
  /** Opens the due-date picker. */
  pickDue: (tasks: Task | Task[]) => void
  /** Opens the reminder picker. */
  pickRemind: (task: Task) => void
  /** Opens the repeat picker. */
  pickRepeat: (task: Task) => void
  /** Creates a step from the task's page. */
  addStep: (task: Task, title: string) => Promise<void>
  /** Adds or removes a file on a task's page. */
  attach: (task: Task, files: File[]) => Promise<void>
  detach: (task: Task, file: TaskFile) => Promise<void>
  /** Creates a task immediately, in the list of the account `mail` came from or else the last used list (used for suggestions). */
  make: (fields: TaskFields, mail?: TaskMail) => Promise<Task>
  /** Reorders `ids` among themselves (see `reordered` in tasks.ts); Z undoes it. */
  order: (ids: string[], undoable?: boolean) => Promise<void>
  /** Opens the list picker, where the app offers it. */
  pickList?: (tasks: Task[]) => void
  /** Opens the conversation a task came from, where the app offers it. */
  openMail?: (mail: TaskMail) => void
}

/** Task context menu (right-click or `.`) wherever a task appears (Tasks, calendar, day panel, conversation strip), each item with its key. `onOpen` shows the task in Tasks from elsewhere. */
function TaskMenu({ task, lists, actions, x, y, onOpen, onClose }: { task: Task; lists: TaskList[]; actions: TaskActions; x: number; y: number; onOpen?: () => void; onClose: () => void }) {
  const key = useKey()
  const list = lists.find((l) => l.id === task.list)
  const own = !task.parent
  const item = (id: string, label: string, run: () => void, keyOf?: string, group = 'Task'): Command => ({ id, label, group, keys: keyOf && key(keyOf), run })
  const items: Command[] = [
    ...(onOpen ? [item('task-show', t('Open in Tasks'), onOpen)] : []),
    item('task-done', task.done ? t('Not done') : t('Done'), () => actions.toggleDone(task), 'task-done'),
    ...(task.done ? [] : snoozes(new Date()).filter((s) => s.due !== task.due).map((s) => item(`task-snooze-${s.label}`, s.label, () => actions.setDue([task], s.due), undefined, 'Snooze'))),
    item('task-due', t('Another day…'), () => actions.pickDue(task), 'task-due', 'Snooze'),
    ...(own && list?.keeps.reminder !== false ? [item('task-remind', t('Remind…'), () => actions.pickRemind(task), 'task-remind')] : []),
    ...(own && list?.keeps.repeat !== false ? [item('task-repeat', t('Repeat…'), () => actions.pickRepeat(task), 'task-repeat')] : []),
    ...(own && list?.keeps.important !== false ? [item('task-important', task.important ? t('Unstar') : t('Star'), () => actions.star([task], !task.important), 'task-important')] : []),
    ...(own && actions.pickList ? [item('task-list', t('Move to another list…'), () => actions.pickList!([task]), 'task-list')] : []),
    ...(task.mail && actions.openMail ? [item('task-mail', t('Open the conversation'), () => actions.openMail!(task.mail!), 'task-mail')] : []),
    item('task-delete', t('Delete'), () => actions.remove(task), 'task-delete'),
  ]
  return <ContextMenu x={x} y={y} items={items} withKeys onClose={onClose} />
}

/** Drag-to-reorder state of a row: its drag handlers, and where a task dragged over it would land. */
type RowDrag = { handlers?: Pick<HTMLAttributes<HTMLDivElement>, 'draggable' | 'onDragStart' | 'onDragOver' | 'onDragLeave' | 'onDrop' | 'onDragEnd'>; over?: 'above' | 'below'; dragged?: boolean }

/** A task row: tick ring, title and star, the first line of the notes, and below it the due date, list, steps and source mail. A click selects it alone, ⌘ adds it to the selection, ⇧ extends the selection to it. */
function TaskRow({
  task,
  steps,
  lists,
  accounts,
  showList,
  selected,
  marked,
  onSelect,
  onOpen,
  onToggle,
  onStar,
  onMenu,
  drag = {},
}: {
  task: Task
  steps: Task[]
  lists: TaskList[]
  accounts: Account[]
  showList: boolean
  selected: boolean
  marked: boolean
  onSelect: (how: 'one' | 'add' | 'range') => void
  onOpen: () => void
  onToggle: () => void
  onStar: () => void
  onMenu: (x: number, y: number) => void
  drag?: RowDrag
}) {
  const key = useKey()
  const list = lists.find((l) => l.id === task.list)
  const now = new Date()
  const today = dueDay(task)?.getTime() === startOfDay(now).getTime()
  const doneSteps = steps.filter((s) => s.done).length
  const line = notesLine(task.notes)
  return (
    <div
      className="task"
      role="option"
      aria-selected={selected || marked}
      data-selected={selected || undefined}
      data-marked={marked || undefined}
      data-done={task.done ? '' : undefined}
      data-id={task.id}
      data-over={drag.over}
      data-dragging={drag.dragged || undefined}
      onClick={(e) => onSelect(e.shiftKey ? 'range' : e.metaKey || e.ctrlKey ? 'add' : 'one')}
      onDoubleClick={onOpen}
      onContextMenu={(e) => (e.preventDefault(), marked || onSelect('one'), onMenu(e.clientX, e.clientY))}
      {...drag.handlers}
    >
      <Tick task={task} onToggle={onToggle} />
      <span className="task-title">{task.title}</span>
      {starrable([task], lists) && !task.done && (
        <button className="task-row-star" aria-pressed={task.important} aria-label={t('Star')} title={titled(task.important ? t('Unstar') : t('Star'), key('task-important'))} onClick={(e) => (e.stopPropagation(), onStar())}>
          <Star size={14} className={task.important ? 'star' : undefined} />
        </button>
      )}
      {line && <span className="task-notes-line">{line}</span>}
      <span className="task-about">
        {task.done ? (
          <span>{t('Done {when}', { when: dueText(dayKey(new Date(task.done)), now, { inSentence: true }) })}</span>
        ) : (
          task.due && (
            <span className={['due', late(task, now) && 'late', today && !late(task, now) && 'today'].filter(Boolean).join(' ')}>
              {task.due.length > 10 ? <Clock size={12} /> : <CalendarDays size={12} />}
              {dueText(task.due, now)}
            </span>
          )
        )}
        {showList && (
          <span className="list-tag" style={listStyle(listColor(list, accounts))}>
            {listName(list, accounts)}
          </span>
        )}
        {task.repeat && !task.done && (
          <span title={repeatText(task.repeat)}>
            <Repeat size={12} />
          </span>
        )}
        {steps.length > 0 && (
          <span title={t('Steps done')}>
            <ListChecks size={12} />
            {doneSteps}/{steps.length}
          </span>
        )}
        {task.attachments.length > 0 && (
          <span title={tn(task.attachments.length, '{n} file', '{n} files')}>
            <Paperclip size={12} />
          </span>
        )}
        {task.mail && (
          <span className="from" title={task.mail.subject ?? undefined}>
            <Mail size={12} />
            {task.mail.subject || t('From mail')}
          </span>
        )}
      </span>
    </div>
  )
}

/** Imperative handle: `act` runs a shortcut by its keys.ts ID; `show` selects a task; `setMode` and `showList` switch the view. */
export type TasksHandle = { act: (id: string) => boolean; show: (id: string) => void; setMode: (mode: TaskMode) => void; showList: (id: string | null) => void }

const EMPTY: Record<TaskMode, string> = {
  today: phrase('Nothing is due today.'),
  upcoming: phrase('Nothing is due from tomorrow on.'),
  anytime: phrase('Every task has a day.'),
  lists: phrase('There are no tasks.'),
  starred: phrase('No task is starred.'),
  done: phrase('No task is done yet.'),
}

/** The Tasks view: title, actions for the selected tasks and a search in the window head; grouped tasks on the left, the selected task's page on the right. The sidebar picks the mode and, in Lists, the list shown alone. */
export const TasksView = forwardRef<
  TasksHandle,
  {
    data: TaskData | null
    /** Maps the temporary IDs of just-created tasks to their server IDs, so the selection follows the change. */
    renamed?: Record<string, string>
    accounts: Account[]
    actions: TaskActions
    mode: TaskMode
    onMode: (mode: TaskMode) => void
    /** In Lists mode, the list shown alone; null for all. */
    focus: string | null
    onFocus: (id: string | null) => void
    /** Tasks being dragged, which a sidebar list accepts; null once released. */
    onDragging: (tasks: Task[] | null) => void
    onOpenMail: (mail: TaskMail) => void
    onPickList: (tasks: Task[]) => void
    /** Commands for a right-click on a list heading, as for a folder in the sidebar. */
    listMenu: (list: TaskList) => Command[]
    /** Resizes the task list by its edge (see `sash` in App). */
    sash?: Pick<ComponentProps<typeof Sash>, 'min' | 'max' | 'onSize' | 'onDone'>
    /** Searches all mail and events for the typed text (⌘↵ in the search). */
    onSearchAll?: (text: string) => void
    /** Shows a task's mail sender in People. */
    onPerson?: (address: string) => void
  }
>(function TasksView({ data, renamed, accounts, actions, mode, onMode, focus, onFocus, onDragging, onOpenMail, onPickList, listMenu, sash, onSearchAll, onPerson }, ref) {
  const key = useKey()
  const [selected, setSelected] = useState<string | null>(null)
  // Tasks selected besides the focused one: with X, ⇧J, ⇧K, ⌘A, or a ⌘/⇧-click.
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const [finding, setFinding] = useState<string | null>(null)
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null)
  const [listAt, setListAt] = useState<{ list: TaskList; x: number; y: number } | null>(null)
  // The task being dragged to reorder within its group, and the task it is over.
  const [dragging, setDragging] = useState<{ id: string; group: string; over: string | null } | null>(null)
  const titleField = useRef<HTMLInputElement | null>(null)
  const findField = useRef<HTMLInputElement | null>(null)
  const list = useRef<HTMLDivElement | null>(null)
  const ghosts = useRef<HTMLDivElement | null>(null)
  const all = useMemo(() => data?.tasks ?? [], [data])
  const lists = data?.lists ?? []
  const now = new Date()
  const { grouped, settling } = useSettling(all)

  const groups: TaskGroup[] = useMemo(() => {
    const shown = groupsOf(finding?.trim() ? 'lists' : mode, grouped, lists).filter((g) => finding?.trim() || mode !== 'lists' || !focus || g.key === focus)
    if (!finding?.trim()) return shown
    return shown.map((g) => ({ ...g, tasks: g.tasks.filter((t) => matches(t, finding)), done: g.done?.filter((t) => matches(t, finding)) })).filter((g) => g.tasks.length || g.done?.length)
  }, [mode, grouped, lists, finding, focus])
  useRowMotion(list, ghosts, groups)
  // Keyboard-navigable rows: each group's tasks, plus its later and done tasks while unfolded.
  const rows = groups.flatMap((g) => [...g.tasks, ...(unfolded.has(`${g.key}:later`) ? (g.later ?? []) : []), ...(unfolded.has(g.key) || finding?.trim() ? (g.done ?? []) : [])])
  // A just-created task stays selected under its server ID (`renamed`), so no render shows tasks with nothing selected.
  const pickedId = (selected && renamed?.[selected]) || selected
  const at = rows.findIndex((t) => t.id === pickedId)
  const picked = at >= 0 ? rows[at] : null
  useEffect(() => {
    if (renamed) setSelected((id) => (id && renamed[id]) ?? id)
  }, [renamed])
  // When the selected task leaves the list (done or moved), select the one that takes its place, and the task again if
  // it comes back (undone) while that one is still selected.
  const lastAt = useRef(0)
  const left = useRef<{ gone: string; instead: string } | null>(null)
  useEffect(() => {
    if (left.current && pickedId === left.current.instead && rows.some((r) => r.id === left.current!.gone)) setSelected(left.current.gone)
    else if (at >= 0) lastAt.current = at
    else if (rows.length) {
      const instead = rows[Math.min(lastAt.current, rows.length - 1)].id
      left.current = pickedId ? { gone: pickedId, instead } : null
      setSelected(instead)
    }
  }, [at, rows])
  useSelectedInView(list, selected)
  // The selected task's page was closed (Esc or Close); it stays closed until another task is selected or it is reopened.
  const [shut, setShut] = useState(false)
  useEffect(() => setShut(false), [pickedId])

  // What keys and buttons act on: the marked tasks in row order, else the focused task.
  const chosen = marked.size ? rows.filter((r) => marked.has(r.id)) : picked ? [picked] : []
  useEffect(() => {
    if ([...marked].some((id) => !rows.some((r) => r.id === id))) setMarked((m) => new Set([...m].filter((id) => rows.some((r) => r.id === id))))
  }, [rows, marked])

  const move = (by: number) => rows.length && setSelected(rows[Math.max(0, Math.min(rows.length - 1, (at < 0 ? 0 : at) + by))].id)
  function switchTo(next: TaskMode) {
    onMode(next)
    onFocus(null)
    setFinding(null)
    lastAt.current = 0
    setSelected(null)
    setMarked(new Set())
  }

  /** Click on a row: selects it alone; with ⌘ toggles it in the selection; with ⇧ selects every row from the focused one to it. */
  function pick(id: string, how: 'one' | 'add' | 'range') {
    if (how === 'one') return setMarked(new Set()), setSelected(id)
    const base = new Set(marked.size ? marked : picked ? [picked.id] : [])
    if (how === 'add') base.has(id) ? base.delete(id) : base.add(id)
    else {
      const [from, to] = [Math.max(0, at), rows.findIndex((r) => r.id === id)].sort((a, b) => a - b)
      for (const r of rows.slice(from, to + 1)) base.add(r.id)
    }
    setMarked(base)
    setSelected(id)
  }

  /** ⇧J and ⇧K: marks the focused task and moves to the next or previous one, marking it too. */
  function pickOn(by: number) {
    if (!picked) return move(by)
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + by))]
    setMarked((m) => new Set([...m, picked.id, next.id]))
    setSelected(next.id)
  }

  /** The tasks being dragged: the marked ones if the dragged row is marked, else just that row. */
  const draggedTasks = dragging ? (marked.has(dragging.id) ? chosen : all.filter((t) => t.id === dragging.id)) : null
  const draggedIds = draggedTasks?.map((t) => t.id).join() ?? ''
  useEffect(() => onDragging(draggedTasks), [draggedIds])

  /** ⌥↑ and ⌥↓: moves the task up or down its group, but not past a task of another day in day-ordered modes. */
  function shift(task: Task, by: number) {
    const group = !finding?.trim() && groups.find((g) => g.tasks.some((t) => t.id === task.id))
    const ids = group && reordered(group.tasks, task.id, { by }, mode)
    if (ids) actions.order(ids)
  }

  /** Drag handlers for a row, for dragging it to another place in its group and dropping a task on it. */
  function dragFor(group: TaskGroup, task: Task): RowDrag {
    if (finding?.trim() || task.done) return {}
    const target = dragging && dragging.group === group.key && dragging.id !== task.id ? reordered(group.tasks, dragging.id, { to: task.id }, mode) : null
    const from = group.tasks.findIndex((t) => t.id === dragging?.id)
    const at = group.tasks.findIndex((t) => t.id === task.id)
    return {
      over: dragging?.over === task.id && target ? (from > at ? 'above' : 'below') : undefined,
      dragged: dragging?.id === task.id,
      handlers: {
        draggable: true,
        onDragStart: (e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', task.title)
          setDragging({ id: task.id, group: group.key, over: null })
        },
        onDragOver: (e) => {
          if (!target) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          if (dragging?.over !== task.id) setDragging((d) => d && { ...d, over: task.id })
        },
        onDragLeave: () => setDragging((d) => (d?.over === task.id ? { ...d, over: null } : d)),
        onDrop: (e) => {
          e.preventDefault()
          if (target) actions.order(target)
          setDragging(null)
        },
        onDragEnd: () => setDragging(null),
      },
    }
  }

  /** Tab: makes the selected task a step of the task above it, where its list supports steps. */
  function makeStep(task: Task): boolean {
    if (lists.find((l) => l.id === task.list)?.keeps.steps === false) return false
    const above = rows.slice(0, at).findLast((t) => !t.parent && t.list === task.list && t.id !== task.id)
    if (!above || above.id === task.parent || all.some((t) => t.parent === task.id)) return false
    actions.change(task, { parent: above.id })
    return true
  }

  useImperativeHandle(ref, () => ({
    act(id) {
      const task = picked
      switch (id) {
        case 'task-next':
          return move(1), true
        case 'task-previous':
          return move(-1), true
        case 'task-open':
          setShut(false)
          setTimeout(() => titleField.current?.focus())
          return Boolean(task)
        case 'task-select':
          if (task) pick(task.id, 'add')
          return Boolean(task)
        case 'task-select-next':
        case 'task-select-previous':
          pickOn(id === 'task-select-next' ? 1 : -1)
          return true
        case 'task-select-all':
          setMarked(new Set(rows.map((r) => r.id)))
          return true
        case 'task-done':
          if (chosen.length) actions.toggleDone(chosen)
          return Boolean(chosen.length)
        case 'task-due':
          if (chosen.length) actions.pickDue(chosen)
          return Boolean(chosen.length)
        case 'task-remind':
          if (task && !task.parent && lists.find((l) => l.id === task.list)?.keeps.reminder !== false) actions.pickRemind(task)
          return Boolean(task)
        case 'task-repeat':
          if (task && !task.parent && lists.find((l) => l.id === task.list)?.keeps.repeat !== false) actions.pickRepeat(task)
          return Boolean(task)
        case 'task-list':
          if (chosen.length && chosen.every((t) => !t.parent)) onPickList(chosen)
          return Boolean(chosen.length)
        case 'task-delete':
          if (chosen.length) actions.remove(chosen)
          return Boolean(chosen.length)
        case 'task-important':
          if (starrable(chosen, lists)) actions.star(chosen, !chosen.every((t) => t.important))
          return Boolean(chosen.length)
        case 'task-mail':
          if (task?.mail) onOpenMail(task.mail)
          return Boolean(task?.mail)
        case 'task-menu': {
          // Below the selected task's title, where a right-click would open it.
          const at = list.current?.querySelector('[data-selected] .task-title')?.getBoundingClientRect()
          if (task) setMenu({ task, x: at ? at.left : 0, y: at ? at.bottom : 0 })
          return Boolean(task)
        }
        case 'task-step':
          return Boolean(task && makeStep(task))
        case 'task-up':
        case 'task-down':
          if (task && !task.done) shift(task, id === 'task-up' ? -1 : 1)
          return Boolean(task)
        case 'task-new':
          actions.create(mode === 'lists' ? { list: task?.list ?? focus ?? undefined } : {})
          return true
        case 'task-find':
          setFinding((f) => f ?? '')
          setTimeout(() => findField.current?.focus())
          return true
        // Esc clears the selection first, then closes the search, then the task's page.
        case 'task-close':
          if (marked.size) return setMarked(new Set()), true
          if (finding !== null) return setFinding(null), true
          if (shut || !picked) return false
          setShut(true)
          return true
        case 'tasks-today':
        case 'tasks-upcoming':
        case 'tasks-anytime':
        case 'tasks-lists':
        case 'tasks-starred':
        case 'tasks-done':
          switchTo(id.slice(6) as TaskMode)
          return true
      }
      return false
    },
    show(id) {
      const task = all.find((t) => t.id === id)
      if (task && !groups.some((g) => g.tasks.some((t) => t.id === id))) (onMode('lists'), onFocus(null))
      setMarked(new Set())
      setSelected(id)
    },
    setMode: switchTo,
    showList(id) {
      switchTo('lists')
      onFocus(id)
    },
  }))

  const fold = (key: string) => setUnfolded((u) => (u.has(key) ? new Set([...u].filter((k) => k !== key)) : new Set([...u, key])))
  // A list shown alone is headed by its name.
  const alone = mode === 'lists' && focus ? lists.find((l) => l.id === focus) : undefined
  const heading = finding?.trim() ? t('Tasks') : alone ? listName(alone, accounts) : t(TASK_MODES.find((m) => m.mode === mode)!.label)
  const subtitle =
    finding?.trim() ? tn(groups.reduce((n, g) => n + g.tasks.length + (g.done?.length ?? 0), 0), '{n} found', '{n} found')
    : mode === 'today' ? now.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })
    : mode === 'upcoming' ? t('from tomorrow')
    : mode === 'anytime' ? t('without a day')
    : alone ? null
    : mode === 'lists' ? tn(lists.length, '{n} list', '{n} lists')
    : null
  const shownCount = groups.reduce((n, g) => n + g.tasks.length, 0)
  const cleared = useEmptied(`${mode} ${focus} ${finding}`, shownCount, !data) && !finding?.trim()
  const row = (g: TaskGroup, task: Task, done = false) => (
    <TaskRow
      key={task.id}
      task={settling.has(task.id) ? all.find((t) => t.id === task.id)! : task}
      steps={stepsOf(all, task.id)}
      lists={lists}
      accounts={accounts}
      showList={mode !== 'lists' && !finding}
      selected={task.id === pickedId}
      marked={marked.has(task.id)}
      onSelect={(how) => pick(task.id, how)}
      onOpen={() => (pick(task.id, 'one'), setShut(false), done || setTimeout(() => titleField.current?.focus()))}
      onToggle={() => actions.toggleDone(task)}
      onStar={() => actions.star([task], !task.important)}
      onMenu={(x, y) => setMenu({ task, x, y })}
      drag={done ? undefined : dragFor(g, task)}
    />
  )

  return (
    <div className="tasks-view">
      <SectionHead title={heading} subtitle={subtitle} />
      {finding !== null ? (
        <FindField
          text={finding}
          onText={setFinding}
          label={t('Search tasks')}
          placeholder={t('Search tasks by their words')}
          field={findField}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === 'ArrowDown') && (e.currentTarget.blur(), true)}
          onClose={() => setFinding(null)}
          onSearchAll={onSearchAll}
        />
      ) : (
        <FindButton keys={key('task-find')} onOpen={() => setFinding('')} />
      )}
      {!data ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : (
        <div className="tasks-body">
          <div className="tasks-list" ref={list} role="listbox" aria-label={t('Tasks')} aria-multiselectable>
            <div className="row-ghosts" ref={ghosts} aria-hidden />
            {groups.map((g) => (
              <div key={g.key} className="task-group-block">
                {(groups.length > 1 || mode !== 'anytime') && (
                  <div className={g.late ? 'task-group late' : 'task-group'} onContextMenu={g.list ? (e) => (e.preventDefault(), setListAt({ list: g.list!, x: e.clientX, y: e.clientY })) : undefined}>
                    {g.list ? (
                      <span className="list-tag" style={listStyle(listColor(g.list, accounts))}>
                        {listName(g.list, accounts)}
                      </span>
                    ) : (
                      g.label
                    )}{' '}
                    <span className="muted">{g.detail ?? (g.tasks.length || '')}</span>
                    {g.list?.waiting ? (
                      <span className="muted" title={t('What you change in it waits until its server can be reached.')}>
                        {' '}
                        {t('changes waiting')}
                      </span>
                    ) : (
                      g.list?.error && <span className="danger" title={g.list.error}> {t('could not be fetched')}</span>
                    )}
                    {g.key === 'overdue' && ' '}
                    {g.key === 'overdue' && (
                      <button className="link task-group-action" onClick={() => actions.setDue(g.tasks, dayKey(now))}>
                        {t('Move all to today')}
                      </button>
                    )}
                  </div>
                )}
                {g.tasks.map((task) => row(g, task))}
                {g.later && g.later.length > 0 && !finding?.trim() && (
                  <button className="task-folded" aria-expanded={unfolded.has(`${g.key}:later`)} onClick={() => fold(`${g.key}:later`)}>
                    {unfolded.has(`${g.key}:later`) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    {tn(g.later.length, '{n} without a day, to plan in', '{n} without a day, to plan in')}
                  </button>
                )}
                {unfolded.has(`${g.key}:later`) && g.later?.map((task) => row(g, task, true))}
                {!g.tasks.length && rows.length > 0 && mode === 'lists' && !finding && <div className="task-none muted">{t('Nothing to do here.')}</div>}
                {g.done && g.done.length > 0 && !finding?.trim() && (
                  <button className="task-folded" aria-expanded={unfolded.has(g.key)} onClick={() => fold(g.key)}>
                    {unfolded.has(g.key) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    {mode === 'today' ? tn(g.done.length, '{n} done today', '{n} done today') : tn(g.done.length, '{n} done', '{n} done')}
                  </button>
                )}
                {(unfolded.has(g.key) || finding?.trim()) && g.done?.map((task) => row(g, task, true))}
              </div>
            ))}
            {!shownCount && !rows.length && (
              <Empty
                kind={finding?.trim() ? 'search' : 'tasks'}
                emptied={cleared}
                action={
                  !finding && (
                    <button className="ghost" onClick={() => actions.create()}>
                      <Plus size={14} /> {t('New task')} {key('task-new') && <kbd>{key('task-new')}</kbd>}
                    </button>
                  )
                }
              >
                {finding?.trim() ? t('No task has those words.') : cleared && mode === 'today' ? t('All done for today.') : t(EMPTY[mode])}
              </Empty>
            )}
          </div>
          {sash && <Sash label="tasks" sizes="before" {...sash} />}
          {listAt && <ContextMenu x={listAt.x} y={listAt.y} items={listMenu(listAt.list)} onClose={() => setListAt(null)} />}
          {menu && <TaskMenu {...menu} lists={lists} actions={{ ...actions, pickList: onPickList, openMail: onOpenMail }} onClose={() => setMenu(null)} />}
          <div className="tasks-detail">
            {chosen.length > 0 && !(shut && !marked.size) && (
              <TaskTools tasks={chosen} lists={lists} actions={actions} onPickList={onPickList} onOpenMail={onOpenMail} onClose={() => (marked.size ? setMarked(new Set()) : setShut(true))} />
            )}
            {chosen.length > 1 ? (
              <Picked tasks={chosen} />
            ) : (
              picked && !shut && <TaskPage key={picked.id} task={picked} all={all} lists={lists} accounts={accounts} actions={actions} titleField={titleField} onOpenMail={onOpenMail} onPickList={onPickList} onPerson={onPerson} />
            )}
          </div>
        </div>
      )}
    </div>
  )
})

/** Strip above a conversation that has a task: tick ring, the task with its due date, and a link to it in Tasks. */
export function TaskStrip({ task, lists, actions, onOpen }: { task: Task; lists: TaskList[]; actions: TaskActions; onOpen: () => void }) {
  const key = useKey()
  const now = new Date()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  return (
    <div className="task-strip" role="note" aria-label={t('Task: {title}', { title: task.title })} onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY }))}>
      {menu && <TaskMenu task={task} lists={lists} actions={actions} {...menu} onOpen={onOpen} onClose={() => setMenu(null)} />}
      <Tick task={task} onToggle={() => actions.toggleDone(task)} />
      <span className="what">
        <strong>{task.title}</strong>
        {task.due && <span className={late(task, now) ? 'due late' : 'due'}>{t('due {when}', { when: dueText(task.due, now, { full: true, inSentence: true }) })}</span>}
      </span>
      <button className="ghost" title={titled(t('Open in Tasks'), key('tasks'))} onClick={onOpen}>
        {t('Open in Tasks')}
      </button>
    </div>
  )
}


/** Drag data type carrying a task's ID, for a calendar day to accept the drop. */
const TASK_DRAGGED = 'application/x-dispatch-task'

/** Drop handlers for a calendar day: a dropped task becomes due that day, keeping its time of day. */
export function takesTasks(day: Date, data: TaskData | null, actions: TaskActions): Pick<HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDrop'> {
  return {
    onDragOver: (e) => e.dataTransfer.types.includes(TASK_DRAGGED) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'move')),
    onDrop: (e) => {
      const task = data?.tasks.find((t) => t.id === e.dataTransfer.getData(TASK_DRAGGED))
      if (!task) return
      e.preventDefault()
      e.stopPropagation()
      const at = task.due && task.due.length > 10 ? new Date(task.due) : null
      const due = at ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), at.getHours(), at.getMinutes()).toISOString() : dayKey(day)
      if (due !== task.due) actions.setDue([task], due)
    },
  }
}

/** A day's tasks in the calendar or the day panel, above the hours next to the all-day events: each has a tick ring, a click shows it in Tasks, and dragging it to another day (see `takesTasks`) makes it due then. */
export function DayTasks({ day, data, accounts, actions, onOpen }: { day: Date; data: TaskData | null; accounts: Account[]; actions: TaskActions; onOpen: (task: Task) => void }) {
  const now = new Date()
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null)
  const shown = tasksOnDay(data?.tasks ?? [], day, now)
  if (!shown.length) return null
  return (
    <>
      {menu && <TaskMenu {...menu} lists={data?.lists ?? []} actions={actions} onOpen={() => onOpen(menu.task)} onClose={() => setMenu(null)} />}
      {shown.map((task) => (
        <div
          key={task.id}
          className="day-task"
          data-done={task.done ? '' : undefined}
          draggable={!task.done}
          onDragStart={(e) => (e.stopPropagation(), e.dataTransfer.setData(TASK_DRAGGED, task.id), (e.dataTransfer.effectAllowed = 'move'))}
          style={listStyle(listColor(data?.lists.find((l) => l.id === task.list), accounts))}
          onContextMenu={(e) => (e.preventDefault(), e.stopPropagation(), setMenu({ task, x: e.clientX, y: e.clientY }))}
        >
          <Tick task={task} onToggle={() => actions.toggleDone(task)} size="step" />
          <button className={late(task, now) ? 'day-task-title late' : 'day-task-title'} title={task.due ? `${task.title} · ${dueText(task.due, now, { full: true })}` : task.title} onClick={() => onOpen(task)}>
            {task.due && task.due.length > 10 && !late(task, now) && <span className="muted">{dueText(task.due, now)} </span>}
            {task.title}
          </button>
        </div>
      ))}
    </>
  )
}
