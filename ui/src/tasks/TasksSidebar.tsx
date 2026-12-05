import { CalendarDays, Check, Layers, ListTodo, Plus, Settings2, Star, Sun, type LucideIcon } from 'lucide-react'
import { classes } from '../classes'
import { useContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { ColorDot, folding, NavGroupUnlessFlat, NavItem, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { labelOf, titled, useKey } from '../keys'
import { AccountMark } from '../components/AccountMark'
import { colorOf } from '../placing'
import { openHereOrInWindow, windowItem } from '../app/windows'
import { dueTasks, groupsOf, listGroups, listName, movableTo, ownName, soleList, TASK_MODES, topLevel, type TaskMode } from './tasks'
import type { TaskData } from './taskActions'
import type { Account } from '../../../server/api/accounts.js'
import type { Task, TaskList } from '../../../server/api/tasks.js'
import { inOrder, spotIn, useDropInto, useOrders, type OrderName } from '../order'

const ICONS: Partial<Record<TaskMode, LucideIcon>> = { today: Sun, upcoming: CalendarDays, anytime: Layers, starred: Star, done: Check }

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
  inWindow,
  onManage,
}: {
  data: TaskData | null
  accounts: Account[]
  mode: TaskMode
  focus: string | null
  dragged: Task[] | null
  groupOrder?: string[]
  onOrder: (name: OrderName, keys: string[]) => void
  collapsed: string[]
  onCollapse: (id: string) => void
  onMode: (mode: TaskMode) => void
  onList: (id: string | null) => void
  onMoveTo: (tasks: Task[], list: TaskList) => void
  onNewList: () => void
  listMenu: (list: TaskList) => Command[]
  inWindow: (mode: TaskMode) => (() => void) | undefined
  onManage: () => void
}) {
  const key = useKey()
  const { open: openMenu, menu } = useContextMenu()
  const dropInto = useDropInto()
  const fold = folding(collapsed, onCollapse)
  const all = data?.tasks ?? []
  const lists = data?.lists ?? []
  const now = new Date()
  const counts: Partial<Record<TaskMode, number>> = { today: dueTasks(all, now).length, starred: groupsOf('starred', all, lists, now)[0].tasks.length }
  const undone = topLevel(all).filter((task) => !task.done)
  const listed = listGroups(lists, accounts)
  const others = inOrder(listed.filter((g) => !g.account), (g) => g.id, groupOrder)
  const groups = [...listed.filter((g) => g.account), ...others]
  const reorder = useOrders<'accounts' | 'taskGroups' | 'taskLists'>(
    (name) => (name === 'accounts' ? accounts : name === 'taskGroups' ? others : groups.flatMap((g) => g.lists)).map((item) => item.id),
    onOrder,
  )
  const modeRow = (m: TaskMode, icon: LucideIcon, label: string, show: () => void, row: { count?: number; current: boolean }) => (
    <NavItem
      key={m}
      icon={icon}
      label={label}
      {...row}
      title={titled(label, key(`tasks-${m}`))}
      onClick={(e) => openHereOrInWindow(e, show, inWindow(m))}
      onContextMenu={(e) => openMenu(e, windowItem(inWindow(m)))}
    />
  )
  const listRow = (list: TaskList, groupId: string) => {
    const moving = reorder.row(spotIn('taskLists', groupId, list.id))
    const drop = dropInto(list.id, () => Boolean(dragged && movableTo(dragged, list)), () => onMoveTo(dragged!, list))
    return (
      <NavItem
        key={list.id}
        icon={<ColorDot color={colorOf(list, accounts)} />}
        label={ownName(list)}
        count={undone.filter((task) => task.list === list.id).length}
        current={mode === 'lists' && focus === list.id}
        title={list.hidden ? t('{name}, hidden', { name: listName(list, accounts) }) : listName(list, accounts)}
        onClick={() => onList(list.id)}
        onContextMenu={(e) => openMenu(e, listMenu(list))}
        {...moving}
        className={classes(moving.className, drop.className, list.hidden && 'sidebar-left-out')}
        onDragOver={(e) => (moving.onDragOver(e), drop.onDragOver(e))}
        onDragLeave={drop.onDragLeave}
        onDrop={(e) => (moving.onDrop(e), drop.onDrop(e))}
      />
    )
  }

  return (
    <SideNav
      label={t('Tasks')}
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
      {TASK_MODES.filter((m) => m !== 'lists').map((m) => modeRow(m, ICONS[m]!, labelOf(`tasks-${m}`), () => onMode(m), { count: counts[m], current: mode === m }))}
      {modeRow('lists', ListTodo, t('All lists'), () => onList(null), { count: undone.length, current: mode === 'lists' && focus === null })}
      {groups.map((g) => (
        <NavGroupUnlessFlat
          key={g.id}
          flat={soleList(g)}
          {...reorder.headed(g.account ? spotIn('accounts', '', g.account.id) : spotIn('taskGroups', '', g.id))}
          name={g.name}
          mark={g.account && <AccountMark account={g.account} />}
          {...fold(g.id)}
        >
          {g.lists.map((list) => listRow(list, g.id))}
        </NavGroupUnlessFlat>
      ))}
      {menu}
    </SideNav>
  )
}
