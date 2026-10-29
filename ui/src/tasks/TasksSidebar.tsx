import { CalendarDays, Check, Layers, ListTodo, Plus, Settings2, Star, Sun, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import type { Account, Task, TaskList } from '../api'
import { ContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { ColorDot, NavGroup, NavItem, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { titled, useKey } from '../keys'
import { dueCount, groupsOf, listColor, listName, TASK_MODES, topLevel, type TaskMode } from './tasks'
import type { TaskData } from './TasksView'

const ICONS: Partial<Record<TaskMode, LucideIcon>> = { today: Sun, upcoming: CalendarDays, anytime: Layers, starred: Star, done: Check }
/** Lists' group among what `collapsed` keeps folded away. */
export const TASK_LISTS = 'tasks:lists'

/**
 * Tasks' sidebar: the ways they show, Today's due and overdue and those starred counted beside them, then the lists,
 * each with its open tasks, to show it alone. A double-click renames a list on this Mac, a right-click shows its menu,
 * and tasks dropped on a list move there.
 */
export function TasksSidebar({
  data,
  accounts,
  mode,
  focus,
  dragged,
  collapsed,
  onCollapse,
  onMode,
  onList,
  onMoveTo,
  onRename,
  onNewList,
  listMenu,
  onManage,
  onHide,
}: {
  data: TaskData | null
  accounts: Account[]
  mode: TaskMode
  focus: string | null
  /** The tasks being dragged in Tasks, which a list they aren't in takes. */
  dragged: Task[] | null
  collapsed: string[]
  onCollapse: (id: string) => void
  onMode: (mode: TaskMode) => void
  /** Lists, with the list shown alone, or all of them with null. */
  onList: (id: string | null) => void
  onMoveTo: (tasks: Task[], list: TaskList) => void
  onRename: (list: TaskList, name: string) => void
  onNewList: () => void
  listMenu: (list: TaskList) => Command[]
  onManage: () => void
  onHide: () => void
}) {
  const key = useKey()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  const all = data?.tasks ?? []
  const lists = data?.lists ?? []
  const now = new Date()
  const counts: Partial<Record<TaskMode, number>> = { today: dueCount(all, now), starred: groupsOf('starred', all, lists, now)[0].tasks.length }
  const open = topLevel(all).filter((task) => !task.done)
  const takes = (list: TaskList) => Boolean(dragged?.length && list.writable && dragged.some((task) => task.list !== list.id && !task.parent))

  return (
    <SideNav label={t('Tasks')} hideKey={key('sidebar')} onHide={onHide}>
      {TASK_MODES.filter((m) => m.mode !== 'lists').map((m) => (
        <NavItem
          key={m.mode}
          icon={ICONS[m.mode]!}
          label={t(m.label)}
          count={counts[m.mode]}
          current={mode === m.mode}
          title={titled(t(m.label), key(`tasks-${m.mode}`))}
          onClick={() => onMode(m.mode)}
        />
      ))}
      <NavGroup
        name={t('Lists')}
        open={!collapsed.includes(TASK_LISTS)}
        onToggle={() => onCollapse(TASK_LISTS)}
        actions={
          <>
            <button className="icon small" title={t('New list')} aria-label={t('New list')} onClick={onNewList}>
              <Plus size={13} />
            </button>
            <button className="icon small" title={t('Manage task lists')} aria-label={t('Manage task lists')} onClick={onManage}>
              <Settings2 size={13} />
            </button>
          </>
        }
      >
        <NavItem icon={ListTodo} label={t('All lists')} count={open.length} current={mode === 'lists' && focus === null} title={titled(t('All lists'), key('tasks-lists'))} onClick={() => onList(null)} />
        {lists
          .filter((l) => !l.hidden)
          .map((list) => {
            const name = listName(list, accounts)
            const dot = <ColorDot color={listColor(list, accounts)} />
            return renaming === list.id ? (
              <form
                key={list.id}
                className="item sidebar-rename"
                onSubmit={(e) => {
                  e.preventDefault()
                  const to = (new FormData(e.currentTarget).get('name') as string).trim()
                  if (to && to !== list.name) onRename(list, to)
                  setRenaming(null)
                }}
              >
                {dot}
                <input
                  name="name"
                  aria-label={t('New name for {list}…', { list: name })}
                  defaultValue={list.name}
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => e.currentTarget.form?.requestSubmit()}
                  onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), setRenaming(null))}
                />
              </form>
            ) : (
              <NavItem
                key={list.id}
                icon={dot}
                label={name}
                count={open.filter((task) => task.list === list.id).length}
                current={mode === 'lists' && focus === list.id}
                className={over === list.id && takes(list) ? 'drop-into' : undefined}
                title={name}
                onClick={() => onList(list.id)}
                onDoubleClick={() => list.source === 'local' && setRenaming(list.id)}
                onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, items: listMenu(list) }))}
                onDragOver={(e) => takes(list) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'move'), setOver(list.id))}
                onDragLeave={() => setOver((o) => (o === list.id ? null : o))}
                onDrop={(e) => (e.preventDefault(), setOver(null), takes(list) && dragged && onMoveTo(dragged, list))}
              />
            )
          })}
      </NavGroup>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </SideNav>
  )
}
