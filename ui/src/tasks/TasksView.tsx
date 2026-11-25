import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import { forwardRef, useEffect, type ComponentProps, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react'
import { Sash } from '../components/Sash'
import { SectionHead } from '../components/SectionHead'
import type { Command } from '../components/Palette'
import { below, ContextMenu } from '../components/ContextMenu'
import { Empty } from '../components/EmptyArt'
import { useEmptied } from '../useEmptied'
import { useSettling } from './useSettling'
import { useReorderDrag } from './useReorderDrag'
import { t, tn } from '../i18n'
import { fixedDay } from '../times'
import { labelOf, useKey } from '../keys'
import { EntryList, type Between } from '../list/EntryList'
import { taskEntry, taskId, tasksIn, type Entry } from '../list/entries'
import { useEntries } from '../list/useEntries'
import { listStyle, Picked, TaskPage, TaskTools } from './TaskPage'
import { TaskRow, type RowDrag } from './TaskRow'
import { groupsOf, listName, reordered, stepsOf, WAITING, type TaskGroup, type TaskMode } from './tasks'
import type { TaskActions, TaskData } from './taskActions'
import { onTasks, TaskMenu } from './TaskMenu'
import { colorOf } from '../placing'
import type { Account } from '../../../server/api/accounts.js'
import type { Task, TaskList, TaskMail } from '../../../server/api/tasks.js'
import { dayKey } from '../../../server/text/dates.ts'
import { phrase } from '../../../server/text/i18n.ts'


export type TasksHandle = { act: (id: string) => boolean; show: (id: string) => void; setMode: (mode: TaskMode) => void; showList: (id: string | null) => void }

const EMPTY: Record<TaskMode, string> = {
  today: phrase('Nothing is due today.'),
  upcoming: phrase('Nothing is due from tomorrow on.'),
  anytime: phrase('Every task has a day.'),
  lists: phrase('There are no tasks.'),
  starred: phrase('No task is starred.'),
  done: phrase('No task is done yet.'),
}

export const TasksView = forwardRef<
  TasksHandle,
  {
    data: TaskData | null
    renamed?: Record<string, string>
    accounts: Account[]
    actions: TaskActions
    mode: TaskMode
    onMode: (mode: TaskMode) => void
    focus: string | null
    onFocus: (id: string | null) => void
    onDragging: (tasks: Task[] | null) => void
    onOpenMail: (mail: TaskMail) => void
    onPickList: (tasks: Task[]) => void
    listMenu: (list: TaskList) => Command[]
    sash?: Pick<ComponentProps<typeof Sash>, 'min' | 'max' | 'onSize' | 'onDone'>
    onPerson?: (address: string) => void
  }
>(function TasksView({ data, renamed, accounts, actions, mode, onMode, focus, onFocus, onDragging, onOpenMail, onPickList, listMenu, sash, onPerson }, ref) {
  const key = useKey()
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [listAt, setListAt] = useState<{ list: TaskList; x: number; y: number } | null>(null)
  const { dragging, row: dragRow } = useReorderDrag(actions.order)
  const titleField = useRef<HTMLInputElement | null>(null)
  const list = useRef<HTMLDivElement | null>(null)
  const all = useMemo(() => data?.tasks ?? [], [data])
  const lists = data?.lists ?? []
  const now = new Date()
  const { grouped, settling } = useSettling(all)

  const groups: TaskGroup[] = useMemo(() => groupsOf(mode, grouped, lists).filter((g) => mode !== 'lists' || !focus || g.key === focus), [mode, grouped, lists, focus])
  const shownOf = (g: TaskGroup) => ({ later: unfolded.has(`${g.key}:later`) ? (g.later ?? []) : [], done: unfolded.has(g.key) ? (g.done ?? []) : [] })
  const rows = useMemo(() => groups.flatMap((g) => [...g.tasks, ...shownOf(g).later, ...shownOf(g).done]), [groups, unfolded])
  const entries = useMemo(() => rows.map(taskEntry), [rows])
  const renamedEntries = useMemo(() => Object.fromEntries(Object.entries(renamed ?? {}).map(([was, is]) => [taskId(was), taskId(is)])), [renamed])
  const selection = useEntries(entries, { renamed: renamedEntries })
  const { selected, selectedId, select, checked, check, uncheckAll } = selection
  const selectedTask = selected?.kind === 'task' ? selected.task : null
  const at = selection.index
  const [shut, setShut] = useState(false)
  useEffect(() => setShut(false), [selected?.id])

  const actedOn = tasksIn(selection.actedOn)
  const withPickers: TaskActions = { ...actions, pickList: onPickList, openMail: onOpenMail }

  const openPicked = () => (setShut(false), setTimeout(() => titleField.current?.focus()))
  function switchTo(next: TaskMode) {
    onMode(next)
    onFocus(null)
    selection.reset()
  }

  function pick(id: string, range?: boolean) {
    if (range === undefined) return uncheckAll(), select(id)
    if (!checked.size && selected && selected.id !== id) check(selected.id)
    check(id, range)
    select(id)
  }

  const draggedTasks = dragging ? (checked.has(taskId(dragging.id)) ? actedOn : all.filter((t) => t.id === dragging.id)) : null
  const draggedIds = draggedTasks?.map((t) => t.id).join() ?? ''
  useEffect(() => onDragging(draggedTasks), [draggedIds])

  function shift(task: Task, by: number) {
    const group = groups.find((g) => g.tasks.some((t) => t.id === task.id))
    const ids = group && reordered(group.tasks, task.id, { by }, mode)
    if (ids) actions.order(ids)
  }

  function dragFor(group: TaskGroup, task: Task): RowDrag {
    if (task.done) return {}
    const { over, dragged, grip, target } = dragRow(group, task, mode)
    return { over, dragged, handlers: { ...grip, ...target } }
  }

  function makeStep(task: Task): boolean {
    if (lists.find((l) => l.id === task.list)?.keeps.steps === false) return false
    const above = rows.slice(0, at).findLast((t) => !t.parent && t.list === task.list && t.id !== task.id)
    if (!above || above.id === task.parent || all.some((t) => t.parent === task.id)) return false
    actions.change(task, { parent: above.id })
    return true
  }

  useImperativeHandle(ref, () => ({
    act(id) {
      const task = selectedTask
      switch (id) {
        case 'task-next':
        case 'task-previous':
          return selection.step(id === 'task-next' ? 1 : -1), true
        case 'task-open':
          openPicked()
          return Boolean(task)
        case 'task-select':
          if (selected) check(selected.id)
          return Boolean(task)
        case 'task-select-next':
        case 'task-select-previous':
          selection.extend(id === 'task-select-next' ? 1 : -1)
          return true
        case 'task-select-all':
          selection.checkAll()
          return true
        case 'task-done':
        case 'task-due':
        case 'task-remind':
        case 'task-repeat':
        case 'task-list':
        case 'task-delete':
        case 'task-important':
        case 'task-mail': {
          const action = onTasks(actedOn, lists, withPickers)[id]
          if (action.available) action.run()
          else if (action.why) actions.notify(action.why)
          return actedOn.length > 0
        }
        case 'task-menu': {
          const title = list.current?.querySelector('[data-selected] .task-title')
          if (task) setMenu(title ? below(title) : { x: 0, y: 0 })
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
        case 'task-close':
          if (checked.size) return uncheckAll(), true
          if (shut || !selectedTask) return false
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
      uncheckAll()
      select(taskId(id))
    },
    setMode: switchTo,
    showList(id) {
      switchTo('lists')
      onFocus(id)
    },
  }))

  const fold = (key: string) => setUnfolded((u) => (u.has(key) ? new Set([...u].filter((k) => k !== key)) : new Set([...u, key])))
  const alone = mode === 'lists' && focus ? lists.find((l) => l.id === focus) : undefined
  const heading = alone ? listName(alone, accounts) : labelOf(`tasks-${mode}`)
  const subtitle =
    mode === 'today' ? fixedDay(now)
    : mode === 'upcoming' ? t('from tomorrow')
    : mode === 'anytime' ? t('without a day')
    : alone ? null
    : mode === 'lists' ? tn(lists.length, '{n} list', '{n} lists')
    : null
  const shownCount = groups.reduce((n, g) => n + g.tasks.length, 0)
  const cleared = useEmptied(`${mode} ${focus}`, shownCount, !data)
  // Where each task shown is: its group, and whether it is folded away until asked for.
  const placeOf = new Map(
    groups.flatMap((g) => [
      ...g.tasks.map((task): [string, { g: TaskGroup; folded: boolean }] => [task.id, { g, folded: false }]),
      ...[...shownOf(g).later, ...shownOf(g).done].map((task): [string, { g: TaskGroup; folded: boolean }] => [task.id, { g, folded: true }]),
    ]),
  )
  const row = (entry: Entry) => {
    if (entry.kind !== 'task') return null
    const { task, id } = entry
    const { g, folded } = placeOf.get(task.id)!
    return (
      <TaskRow
        id={id}
        task={settling.has(task.id) ? all.find((t) => t.id === task.id)! : task}
        steps={stepsOf(all, task.id)}
        lists={lists}
        accounts={accounts}
        showList={mode !== 'lists'}
        selected={id === selected?.id}
        checked={checked.has(id)}
        selecting={checked.size > 0}
        onClick={() => pick(id)}
        onCheck={(range) => pick(id, range)}
        onOpen={() => (pick(id), setShut(false), folded || setTimeout(() => titleField.current?.focus()))}
        onToggle={() => actions.toggleDone(task)}
        onStar={() => actions.star([task], !task.important)}
        onMenu={(x, y) => (checked.has(id) || pick(id), setMenu({ x, y }))}
        drag={folded ? undefined : dragFor(g, task)}
      />
    )
  }
  const between = (key: string, node: ReactNode): Between[] => (node ? [{ key, between: node }] : [])
  const items = groups.flatMap((g): (Entry | Between)[] => [
    ...between(
      `${g.key} heading`,
      (groups.length > 1 || mode !== 'anytime') && (
        <GroupHeading group={g} accounts={accounts} onMenu={g.list ? (x, y) => setListAt({ list: g.list!, x, y }) : undefined} onToday={() => actions.setDue(g.tasks, dayKey(now))} />
      ),
    ),
    ...g.tasks.map(taskEntry),
    ...between(
      `${g.key} later`,
      g.later && g.later.length > 0 && (
        <Folded open={unfolded.has(`${g.key}:later`)} onFold={() => fold(`${g.key}:later`)}>
          {tn(g.later.length, '{n} without a day, to plan in', '{n} without a day, to plan in')}
        </Folded>
      ),
    ),
    ...shownOf(g).later.map(taskEntry),
    ...between(`${g.key} none`, !g.tasks.length && rows.length > 0 && mode === 'lists' && <div className="task-none muted">{t('Nothing to do here.')}</div>),
    ...between(
      `${g.key} done`,
      g.done && g.done.length > 0 && (
        <Folded open={unfolded.has(g.key)} onFold={() => fold(g.key)}>
          {mode === 'today' ? tn(g.done.length, '{n} done today', '{n} done today') : tn(g.done.length, '{n} done', '{n} done')}
        </Folded>
      ),
    ),
    ...shownOf(g).done.map(taskEntry),
  ])

  return (
    <div className="tasks-view">
      <SectionHead title={heading} subtitle={subtitle} />
      {!data ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : (
        <div className="tasks-body">
          <EntryList className="tasks-list" listRef={list} items={items} row={row} selectedId={selected?.id} label={t('Tasks')} multiselectable motion={groups}>
            {!shownCount && !rows.length && (
              <Empty
                kind="tasks"
                emptied={cleared}
                action={
                  <button className="ghost" onClick={() => actions.create()}>
                    <Plus size={14} /> {t('New task')} {key('task-new') && <kbd>{key('task-new')}</kbd>}
                  </button>
                }
              >
                {cleared && mode === 'today' ? t('All done for today.') : t(EMPTY[mode])}
              </Empty>
            )}
          </EntryList>
          {sash && <Sash label="tasks" sizes="before" {...sash} />}
          {listAt && <ContextMenu x={listAt.x} y={listAt.y} items={listMenu(listAt.list)} onClose={() => setListAt(null)} />}
          {menu && <TaskMenu {...menu} tasks={actedOn} lists={lists} actions={withPickers} onClose={() => setMenu(null)} />}
          <div className="tasks-detail">
            {actedOn.length > 0 && !(shut && !checked.size) && (
              <TaskTools tasks={actedOn} lists={lists} actions={withPickers} onClose={() => (checked.size ? uncheckAll() : setShut(true))} />
            )}
            {actedOn.length > 1 ? (
              <Picked tasks={actedOn} />
            ) : (
              selectedTask && !shut && <TaskPage key={selectedTask.id} task={selectedTask} all={all} lists={lists} accounts={accounts} actions={actions} titleField={titleField} onOpenMail={onOpenMail} onPickList={onPickList} onPerson={onPerson} />
            )}
          </div>
        </div>
      )}
    </div>
  )
})

/** A group's heading: its day or list, how many it holds, and for overdue tasks a button to move them all to today. */
function GroupHeading({ group: g, accounts, onMenu, onToday }: { group: TaskGroup; accounts: Account[]; onMenu?: (x: number, y: number) => void; onToday: () => void }) {
  return (
    <div className={g.late ? 'task-group late' : 'task-group'} onContextMenu={onMenu && ((e) => (e.preventDefault(), onMenu(e.clientX, e.clientY)))}>
      {g.list ? (
        <span className="list-tag" style={listStyle(colorOf(g.list, accounts))}>
          {listName(g.list, accounts)}
        </span>
      ) : (
        g.label
      )}{' '}
      <span className="muted">{g.detail ?? (g.tasks.length || '')}</span>
      {g.list?.waiting ? (
        <span className="muted" title={t(WAITING)}>
          {' '}
          {t('changes waiting')}
        </span>
      ) : (
        g.list?.error && <span className="danger" title={g.list.error}> {t('could not be fetched')}</span>
      )}
      {g.key === 'overdue' && ' '}
      {g.key === 'overdue' && (
        <button className="link task-group-action" onClick={onToday}>
          {t('Move all to today')}
        </button>
      )}
    </div>
  )
}

/** The button that shows or hides a group's later or done tasks. */
function Folded({ open, onFold, children }: { open: boolean; onFold: () => void; children: ReactNode }) {
  return (
    <button className="task-folded" aria-expanded={open} onClick={onFold}>
      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      {children}
    </button>
  )
}
