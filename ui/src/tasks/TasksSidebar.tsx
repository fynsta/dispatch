import { CalendarDays, Check, Layers, ListTodo, Plus, Settings2, Star, Sun, type LucideIcon } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { useContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { ColorDot, NavGroup, NavItem, NavRows, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { labelOf, titled, useKey } from '../keys'
import { AccountBadge } from '../components/AccountBadge'
import { colorOf } from '../placing'
import { dueCount, groupsOf, listGroups, listName, movableTo, ownName, soleList, TASK_MODES, topLevel, type TaskMode } from './tasks'
import type { TaskData } from './taskActions'
import type { Account } from '../../../server/api/accounts.js'
import type { Task, TaskList } from '../../../server/api/tasks.js'
import type { SidebarOrder } from '../../../server/api/settings.js'
import { inOrder, spotIn, useOrders } from '../order'

const ICONS: Partial<Record<TaskMode, LucideIcon>> = { today: Sun, upcoming: CalendarDays, anytime: Layers, starred: Star, done: Check }

/**
 * Tasks sidebar: the view modes (Today with its due and overdue count, starred with its count), all lists, then lists
 * under their accounts with open-task counts; clicking one shows it alone. Hidden lists appear faint. Right-click opens
 * a list's menu (a mode's opens it in a new window; elsewhere New list and list settings), and dropping tasks on a list moves them there; lists and their groups are dragged into another order. The
 * foot has New list and list settings.
 */
export function TasksSidebar({
  data,
  accounts,
  mode,
  focus,
  dragged,
  groupOrder,
  onOrder,
  collapsed,
  onCollapse,
  onMode,
  onList,
  onMoveTo,
  onNewList,
  listMenu,
  newWindow,
  onManage,
  onHide,
}: {
  data: TaskData | null
  accounts: Account[]
  mode: TaskMode
  focus: string | null
  /** Tasks being dragged in Tasks; a list they aren't in accepts them as a drop. */
  dragged: Task[] | null
  /** The order the groups were dragged into (the lists come in theirs), and saving either. */
  groupOrder?: string[]
  onOrder: (name: keyof SidebarOrder, keys: string[]) => void
  collapsed: string[]
  onCollapse: (id: string) => void
  onMode: (mode: TaskMode) => void
  /** Shows one list alone by ID, or all lists with null. */
  onList: (id: string | null) => void
  onMoveTo: (tasks: Task[], list: TaskList) => void
  onNewList: () => void
  listMenu: (list: TaskList) => Command[]
  /** Opening a mode, or all lists, in a new window; undefined where there are no windows. */
  newWindow?: (mode: TaskMode) => (() => void) | undefined
  onManage: () => void
  onHide: () => void
}) {
  const key = useKey()
  const [over, setOver] = useState<string | null>(null)
  const { open: openMenu, menu } = useContextMenu()
  const inWindow = (to: TaskMode) => (e: MouseEvent) => {
    const opening = newWindow?.(to)
    openMenu(e, opening ? [{ id: 'menu:window', label: t('Open in a new window'), group: '', run: opening }] : [])
  }
  const all = data?.tasks ?? []
  const lists = data?.lists ?? []
  const now = new Date()
  const counts: Partial<Record<TaskMode, number>> = { today: dueCount(all, now), starred: groupsOf('starred', all, lists, now)[0].tasks.length }
  const open = topLevel(all).filter((task) => !task.done)
  const takes = (list: TaskList) => Boolean(dragged && movableTo(dragged, list))
  const groups = inOrder(listGroups(lists, accounts), (g) => g.id, groupOrder)
  const reorder = useOrders<'taskGroups' | 'taskLists'>(
    (name) => (name === 'taskGroups' ? groups.map((g) => g.id) : groups.flatMap((g) => g.lists.map((l) => l.id))),
    onOrder,
  )

  return (
    <SideNav
      label={t('Tasks')}
      hideKey={key('sidebar')}
      onHide={onHide}
      {...reorder.nowhere}
      onContextMenu={(e) =>
        openMenu(e, [
          { id: 'menu:new', label: t('New list…'), group: '', run: onNewList },
          { id: 'menu:manage', label: t('Manage task lists'), group: '', run: onManage },
        ])
      }
      foot={
        <>
          <NavItem icon={Plus} label={t('New list')} onClick={onNewList} />
          <NavItem icon={Settings2} label={t('Manage task lists')} onClick={onManage} />
        </>
      }
    >
      {TASK_MODES.filter((m) => m.mode !== 'lists').map((m) => (
        <NavItem
          key={m.mode}
          icon={ICONS[m.mode]!}
          label={labelOf(`tasks-${m.mode}`)}
          count={counts[m.mode]}
          current={mode === m.mode}
          title={titled(labelOf(`tasks-${m.mode}`), key(`tasks-${m.mode}`))}
          onClick={() => onMode(m.mode)}
          onContextMenu={inWindow(m.mode)}
        />
      ))}
      <NavItem icon={ListTodo} label={t('All lists')} count={open.length} current={mode === 'lists' && focus === null} title={titled(t('All lists'), key('tasks-lists'))} onClick={() => onList(null)} onContextMenu={inWindow('lists')} />
      {groups.map((g) => {
        const { head, ...headed } = reorder.headed(spotIn('taskGroups', '', g.id))
        const rows = g.lists.map((list) => {
            const moving = reorder.row(spotIn('taskLists', g.id, list.id), [over === list.id && takes(list) && 'drop-into', list.hidden && 'sidebar-left-out'].filter(Boolean).join(' '))
            return (
              <NavItem
                key={list.id}
                icon={<ColorDot color={colorOf(list, accounts)} />}
                label={ownName(list)}
                count={open.filter((task) => task.list === list.id).length}
                current={mode === 'lists' && focus === list.id}
                title={list.hidden ? t('{name}, hidden', { name: listName(list, accounts) }) : listName(list, accounts)}
                onClick={() => onList(list.id)}
                onContextMenu={(e) => openMenu(e, listMenu(list))}
                {...moving}
                onDragOver={(e) => (moving.onDragOver(e), takes(list) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'move'), setOver(list.id)))}
                onDragLeave={() => setOver((o) => (o === list.id ? null : o))}
                onDrop={(e) => (reorder.dragging.current ? moving.onDrop(e) : (e.preventDefault(), setOver(null), takes(list) && dragged && onMoveTo(dragged, list)))}
              />
            )
          })
        return soleList(g) ? (
          <NavRows key={g.id} {...headed}>
            {rows}
          </NavRows>
        ) : (
          <NavGroup key={g.id} {...headed} head={head} name={g.name} badge={g.account && <AccountBadge account={g.account} />} open={!collapsed.includes(g.id)} onToggle={() => onCollapse(g.id)}>
            {rows}
          </NavGroup>
        )
      })}
      {menu}
    </SideNav>
  )
}
