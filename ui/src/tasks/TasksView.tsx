import { CalendarDays, ChevronDown, ChevronRight, Clock, ListChecks, Mail, Paperclip, Plus, Repeat, Search, Settings2, Star, X } from 'lucide-react'
import { forwardRef, useEffect, type ComponentProps, useImperativeHandle, useMemo, useRef, useState, type HTMLAttributes } from 'react'
import type { Account, Task, TaskFields, TaskFile, TaskList, TaskMail } from '../api'
import { Sash } from '../components/Sash'
import type { Command } from '../components/Palette'
import { ContextMenu } from '../components/ContextMenu'
import { dayKey, startOfDay } from '../calendar/calendar'
import { locale, phrase, t, tn } from '../i18n'
import { titled, useKey } from '../keys'
import { ListColumn } from './ListColumn'
import { listStyle, Picked, starrable, TaskPage, TaskTools, Tick } from './TaskPage'
import { dueCount, dueDay, dueText, groupsOf, late, listColor, listName, matches, notesLine, reordered, repeatText, snoozes, stepsOf, TASK_MODES, tasksOnDay, type TaskGroup, type TaskMode } from './tasks'

/*
 * Tasks (see TASKS.md and design/tasks.html): the view that takes the list's and the reader's place, the task picked on
 * its page, the line that makes one, the picker for its day, and the strip above a conversation that has one.
 * `useTaskActions` holds what changes them, for the view, the reader and the palette to share.
 */

export type TaskData = { lists: TaskList[]; tasks: Task[] }

/**
 * What a new task starts from: a line already typed, the conversation it is made from, the list, what ⌘↵ does too, and
 * as a link gives them, when it is due (unless the line says) and its notes.
 */
export type NewTask = { text?: string; mail?: TaskMail; list?: string; andDone?: { label: string; run: () => void }; due?: string | null; notes?: string }

export type TaskActions = {
  /** Opens the line that makes a task. */
  create: (from?: NewTask) => void
  change: (task: Task, patch: TaskFields) => Promise<Task | null>
  /** Done, or not done where all of them are. */
  toggleDone: (tasks: Task | Task[]) => void
  remove: (tasks: Task | Task[]) => void
  /** Stars tasks, or takes their stars off. */
  star: (tasks: Task[], on: boolean) => void
  /** Gives tasks another day, as the picker does, at once. */
  setDue: (tasks: Task[], due: string | null) => void
  /** Opens the picker for when tasks are due. */
  pickDue: (tasks: Task | Task[]) => void
  /** Opens the picker for when to remind of a task. */
  pickRemind: (task: Task) => void
  /** Opens the picker for how a task repeats. */
  pickRepeat: (task: Task) => void
  /** Makes a step of a task at once, from its page. */
  addStep: (task: Task, title: string) => Promise<void>
  /** Adds files to a task, from its page, and takes one away. */
  attach: (task: Task, files: File[]) => Promise<void>
  detach: (task: Task, file: TaskFile) => Promise<void>
  /** Makes a task at once, in the list of the account `mail` came from or the one last used, as a suggestion is made. */
  make: (fields: TaskFields, mail?: TaskMail) => Promise<Task>
  /** Puts tasks in the order `ids` gives among themselves, as reordered in tasks.ts says, and Z puts them back. */
  order: (ids: string[], undoable?: boolean) => Promise<void>
  /** Picks another list for tasks, where the app offers it. */
  pickList?: (tasks: Task[]) => void
  /** Opens the conversation a task came from, where the app offers it. */
  openMail?: (mail: TaskMail) => void
}

/**
 * What can be done with a task, as a right-click on it, or `.`, shows it: wherever it shows, in Tasks, the calendar, the
 * day beside the mail and the strip above its conversation, each with its key. `onOpen` shows it in Tasks, from elsewhere.
 */
export function TaskMenu({ task, lists, actions, x, y, onOpen, onClose }: { task: Task; lists: TaskList[]; actions: TaskActions; x: number; y: number; onOpen?: () => void; onClose: () => void }) {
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

/** What dragging a row to put it in another order takes, and where a task dragged over it would go. */
type RowDrag = { handlers?: Pick<HTMLAttributes<HTMLDivElement>, 'draggable' | 'onDragStart' | 'onDragOver' | 'onDragLeave' | 'onDrop' | 'onDragEnd'>; over?: 'above' | 'below'; dragged?: boolean }

/**
 * A task as a row: its ring, its title and star, the first line of its notes, and under it when it is due, its list, its
 * steps and the mail it came from. A click picks it alone, ⌘ adds it to those picked, ⇧ those up to it.
 */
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

/** What the view does with keys, by shortcut, as keys.ts names them; and a task to pick and show. */
export type TasksHandle = { act: (id: string) => boolean; show: (id: string) => void; setMode: (mode: TaskMode) => void }

const EMPTY: Record<TaskMode, string> = {
  today: phrase('Nothing is due today.'),
  upcoming: phrase('Nothing is due from tomorrow on.'),
  anytime: phrase('Every task has a day.'),
  lists: phrase('There are no tasks.'),
  starred: phrase('No task is starred.'),
  done: phrase('No task is done yet.'),
}

/**
 * The Tasks view: a head that switches between its ways of showing them and finds tasks by their words, the tasks shown
 * in groups on the left, with Lists' column beside them, and on the right the buttons over the tasks picked and the one
 * picked on its page.
 */
export const TasksView = forwardRef<
  TasksHandle,
  {
    data: TaskData | null
    /** The IDs tasks had until their server made them, and those they have now, for the one picked to follow. */
    renamed?: Record<string, string>
    accounts: Account[]
    actions: TaskActions
    onOpenMail: (mail: TaskMail) => void
    onPickList: (tasks: Task[]) => void
    onMoveTo: (tasks: Task[], list: TaskList) => void
    onRenameList: (list: TaskList, name: string) => void
    onManage: () => void
    onNewList: () => void
    /** What a right-click on a list's heading offers, as a folder's does in the sidebar. */
    listMenu: (list: TaskList) => Command[]
    /** What sizes the list by its edge (see `sash` in App). */
    sash?: Pick<ComponentProps<typeof Sash>, 'min' | 'max' | 'onSize' | 'onDone'>
  }
>(function TasksView({ data, renamed, accounts, actions, onOpenMail, onPickList, onMoveTo, onRenameList, onManage, onNewList, listMenu, sash }, ref) {
  const key = useKey()
  const [mode, setMode] = useState<TaskMode>('today')
  const [selected, setSelected] = useState<string | null>(null)
  // Tasks picked beside the one the keys are at, with X, ⇧J and ⇧K, ⌘A, or a click with ⌘ or ⇧.
  const [marked, setMarked] = useState<Set<string>>(new Set())
  // In Lists, the list shown alone.
  const [focus, setFocus] = useState<string | null>(null)
  const [finding, setFinding] = useState<string | null>(null)
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null)
  const [listAt, setListAt] = useState<{ list: TaskList; x: number; y: number } | null>(null)
  // The task dragged to put it in another order, in its group, and the task it is over.
  const [dragging, setDragging] = useState<{ id: string; group: string; over: string | null } | null>(null)
  const titleField = useRef<HTMLInputElement | null>(null)
  const findField = useRef<HTMLInputElement | null>(null)
  const list = useRef<HTMLDivElement | null>(null)
  const all = data?.tasks ?? []
  const lists = data?.lists ?? []
  const now = new Date()

  const groups: TaskGroup[] = useMemo(() => {
    const shown = groupsOf(finding?.trim() ? 'lists' : mode, all, lists).filter((g) => finding?.trim() || mode !== 'lists' || !focus || g.key === focus)
    if (!finding?.trim()) return shown
    return shown.map((g) => ({ ...g, tasks: g.tasks.filter((t) => matches(t, finding)), done: g.done?.filter((t) => matches(t, finding)) })).filter((g) => g.tasks.length || g.done?.length)
  }, [mode, all, lists, finding, focus])
  // The rows the keys go through: each group's tasks, and its done ones while unfolded.
  const rows = groups.flatMap((g) => [...g.tasks, ...(unfolded.has(`${g.key}:later`) ? (g.later ?? []) : []), ...(unfolded.has(g.key) || finding?.trim() ? (g.done ?? []) : [])])
  // A task picked as it was made stays picked once its server made it, under the ID it has there: as the tasks come with
  // the new IDs, so the screen never shows them with none picked.
  const pickedId = (selected && renamed?.[selected]) || selected
  const at = rows.findIndex((t) => t.id === pickedId)
  const picked = at >= 0 ? rows[at] : null
  useEffect(() => {
    if (renamed) setSelected((id) => (id && renamed[id]) ?? id)
  }, [renamed])
  // A task that leaves what is shown, done or moved, leaves the one after it picked, where it was.
  const lastAt = useRef(0)
  useEffect(() => {
    if (at >= 0) lastAt.current = at
    else if (rows.length) setSelected((id) => (rows.some((r) => r.id === id) ? id : rows[Math.min(lastAt.current, rows.length - 1)].id))
  }, [at, rows])
  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  // What the keys and buttons act on: the tasks picked, in their order, else the one the keys are at.
  const chosen = marked.size ? rows.filter((r) => marked.has(r.id)) : picked ? [picked] : []
  useEffect(() => {
    if ([...marked].some((id) => !rows.some((r) => r.id === id))) setMarked((m) => new Set([...m].filter((id) => rows.some((r) => r.id === id))))
  }, [rows, marked])

  const move = (by: number) => rows.length && setSelected(rows[Math.max(0, Math.min(rows.length - 1, (at < 0 ? 0 : at) + by))].id)
  const switchTo = (next: TaskMode) => (setMode(next), setFinding(null), (lastAt.current = 0), setSelected(null), setMarked(new Set()))

  /** A click on a row: it alone; with ⌘ added to those picked or taken from them; with ⇧ every row from the one at to it. */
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

  /** ⇧J and ⇧K: the task at picked too, and the next or previous with it. */
  function pickOn(by: number) {
    if (!picked) return move(by)
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + by))]
    setMarked((m) => new Set([...m, picked.id, next.id]))
    setSelected(next.id)
  }

  /** The tasks dragged: those picked, where the row dragged is one, else the row alone. */
  const draggedTasks = dragging ? (marked.has(dragging.id) ? chosen : all.filter((t) => t.id === dragging.id)) : null

  /** ⌥↑ and ⌥↓: the task picked goes up or down its group, but past a task of another day where tasks go by their day. */
  function shift(task: Task, by: number) {
    const group = !finding?.trim() && groups.find((g) => g.tasks.some((t) => t.id === task.id))
    const ids = group && reordered(group.tasks, task.id, { by }, mode)
    if (ids) actions.order(ids)
  }

  /** What a row needs to be dragged to another place in its group, and to have one dropped on it. */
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

  /** Tab: the task picked becomes a step of the task above it, in its list, where the list keeps steps. */
  function makeStep(task: Task) {
    if (lists.find((l) => l.id === task.list)?.keeps.steps === false) return
    const above = rows.slice(0, at).findLast((t) => !t.parent && t.list === task.list && t.id !== task.id)
    if (!above) return
    if (all.some((t) => t.parent === task.id)) return
    actions.change(task, { parent: above.id })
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
          titleField.current?.focus()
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
          // At the task picked, below its title, as a right-click on it would be.
          const at = list.current?.querySelector('[data-selected] .task-title')?.getBoundingClientRect()
          if (task) setMenu({ task, x: at ? at.left : 0, y: at ? at.bottom : 0 })
          return Boolean(task)
        }
        case 'task-step':
          if (task) makeStep(task)
          return Boolean(task)
        case 'task-up':
        case 'task-down':
          if (task && !task.done) shift(task, id === 'task-up' ? -1 : 1)
          return Boolean(task)
        case 'task-new':
          actions.create(mode === 'lists' && task ? { list: task.list } : {})
          return true
        case 'task-find':
          setFinding((f) => f ?? '')
          setTimeout(() => findField.current?.focus())
          return true
        case 'task-close':
          if (marked.size) return setMarked(new Set()), true
          if (finding === null) return false
          setFinding(null)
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
      if (task && !groups.some((g) => g.tasks.some((t) => t.id === id))) (setMode('lists'), setFocus(null))
      setMarked(new Set())
      setSelected(id)
    },
    setMode: switchTo,
  }))

  const fold = (key: string) => setUnfolded((u) => (u.has(key) ? new Set([...u].filter((k) => k !== key)) : new Set([...u, key])))
  const heading = finding !== null ? t('Find') : t(TASK_MODES.find((m) => m.mode === mode)!.label)
  const subtitle =
    finding !== null ? null
    : mode === 'today' ? now.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })
    : mode === 'upcoming' ? t('from tomorrow')
    : mode === 'anytime' ? t('without a day')
    : mode === 'lists' ? tn(lists.length, '{n} list', '{n} lists')
    : null
  const shownCount = groups.reduce((n, g) => n + g.tasks.length, 0)
  // How many each way shows, beside its name: Today's due and overdue, and those starred.
  const counts: Partial<Record<TaskMode, number>> = { today: dueCount(all, now), starred: groupsOf('starred', all, lists, now)[0].tasks.length }
  const row = (g: TaskGroup, task: Task, done = false) => (
    <TaskRow
      key={task.id}
      task={task}
      steps={stepsOf(all, task.id)}
      lists={lists}
      accounts={accounts}
      showList={mode !== 'lists' && !finding}
      selected={task.id === pickedId}
      marked={marked.has(task.id)}
      onSelect={(how) => pick(task.id, how)}
      onOpen={() => (pick(task.id, 'one'), done || setTimeout(() => titleField.current?.focus()))}
      onToggle={() => actions.toggleDone(task)}
      onStar={() => actions.star([task], !task.important)}
      onMenu={(x, y) => setMenu({ task, x, y })}
      drag={done ? undefined : dragFor(g, task)}
    />
  )

  return (
    <div className="tasks-view">
      <header className="tasks-head">
        <h1>
          {heading} {subtitle && <span className="muted">{subtitle}</span>}
        </h1>
        {finding !== null ? (
          <label className="search tasks-find">
            <Search size={15} />
            <input
              ref={findField}
              autoFocus
              aria-label={t('Find tasks')}
              placeholder={t('Find tasks by their words')}
              value={finding}
              onChange={(e) => setFinding(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), setFinding(null))
                else if (e.key === 'Enter' || e.key === 'ArrowDown') (e.preventDefault(), e.currentTarget.blur())
              }}
            />
            <button className="icon small" title={titled(t('Close'), 'Esc')} aria-label={t('Close')} onClick={() => setFinding(null)}>
              <X size={14} />
            </button>
          </label>
        ) : (
          <div className="segmented" role="group" aria-label={t('Show')}>
            {TASK_MODES.map((m) => (
              <button key={m.mode} aria-pressed={mode === m.mode} title={titled(t(m.label), key(`tasks-${m.mode}`))} onClick={() => switchTo(m.mode)}>
                {t(m.label)}
                {Boolean(counts[m.mode]) && <span className="tasks-count">{counts[m.mode]}</span>}
              </button>
            ))}
          </div>
        )}
        {finding === null && (
          <button className="icon" title={titled(t('Find tasks'), key('task-find'))} aria-label={t('Find tasks')} onClick={() => (setFinding(''), setTimeout(() => findField.current?.focus()))}>
            <Search size={16} />
          </button>
        )}
        <button className="icon" title={t('Manage task lists')} aria-label={t('Manage task lists')} onClick={onManage}>
          <Settings2 size={16} />
        </button>
      </header>
      {!data ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : (
        <div className="tasks-body">
          {mode === 'lists' && !finding && (
            <ListColumn
              lists={lists}
              accounts={accounts}
              tasks={all}
              focus={focus}
              dragged={draggedTasks}
              onFocus={(id) => (setFocus(id), setMarked(new Set()))}
              onMenu={(l, x, y) => setListAt({ list: l, x, y })}
              onRename={onRenameList}
              onDrop={(l) => (draggedTasks && onMoveTo(draggedTasks, l), setDragging(null))}
              onNewList={onNewList}
            />
          )}
          <div className="tasks-list" ref={list} role="listbox" aria-label={t('Tasks')} aria-multiselectable>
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
                {!g.tasks.length && mode === 'lists' && !finding && <div className="task-none muted">{t('Nothing to do here.')}</div>}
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
              <div className="tasks-empty">
                <p>{finding?.trim() ? t('No task has those words.') : t(EMPTY[mode])}</p>
                {!finding && (
                  <button className="ghost" onClick={() => actions.create()}>
                    <Plus size={14} /> {t('New task')} {key('task-new') && <kbd>{key('task-new')}</kbd>}
                  </button>
                )}
              </div>
            )}
          </div>
          {sash && <Sash label="tasks" sizes="before" {...sash} />}
          {listAt && <ContextMenu x={listAt.x} y={listAt.y} items={listMenu(listAt.list)} onClose={() => setListAt(null)} />}
          {menu && <TaskMenu {...menu} lists={lists} actions={{ ...actions, pickList: onPickList, openMail: onOpenMail }} onClose={() => setMenu(null)} />}
          <div className="tasks-detail">
            {chosen.length > 0 && <TaskTools tasks={chosen} lists={lists} actions={actions} onPickList={onPickList} onOpenMail={onOpenMail} />}
            {chosen.length > 1 ? (
              <Picked tasks={chosen} />
            ) : (
              picked && <TaskPage key={picked.id} task={picked} all={all} lists={lists} accounts={accounts} actions={actions} titleField={titleField} onOpenMail={onOpenMail} onPickList={onPickList} />
            )}
          </div>
        </div>
      )}
    </div>
  )
})

/** Above a conversation with a task: a ring to tick it off, the task and when it is due, and the way to it in Tasks. */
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


/** What a task dragged carries, its ID, for a day to take it. */
const TASK_DRAGGED = 'application/x-dispatch-task'

/** What a day in the calendar takes a task dropped on it by: it is due that day then, at the time it had. */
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

/**
 * A day's tasks in the calendar or the day beside the mail, above its hours with the events of the whole day: each with
 * its ring to tick it off, and a click shows it in Tasks. Dragged to another day (see `takesTasks`), it is due then.
 */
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
