import { CalendarClock, Settings2 } from 'lucide-react'
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { accountName } from '../api'
import { ContextMenu } from '../components/ContextMenu'
import { MonthGrid } from '../components/DatePicker'
import { CheckDot, NavGroup, NavItem, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { useKey } from '../keys'
import { AccountBadge } from '../mail/Sidebar'
import { inOrder, spotIn, useOrders, type Named } from '../order'
import { listColor, listGroups, ownName, soleList } from '../tasks/tasks'
import { colorOf } from './Calendars'
import type { Command } from '../components/Palette'
import type { CalendarSpot } from '../app/calendarMenus'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo } from '../../../server/api/calendar.js'
import type { SidebarOrder } from '../../../server/api/settings.js'
import type { TaskList } from '../../../server/api/tasks.js'

/** Key of the subscriptions group in `collapsed`; account groups use the account ID. */
const SUBSCRIPTIONS = 'calendar:subscriptions'

/**
 * Calendar sidebar: a month picker, then calendars by account, subscriptions and task lists (drawn round, as calendars
 * of their tasks), each toggled by a click and dragged among those beside it, as the accounts are; right-click opens the
 * menu of what is under it. The foot has booking links and calendar settings.
 */
export function CalendarSidebar({
  calendars,
  accounts,
  accountOrder,
  onOrder,
  collapsed,
  onCollapse,
  day,
  onDay,
  onShown,
  menu: menuOf,
  onBookingLink,
  onManage,
  onHide,
  taskLists = [],
  tasksHidden = [],
  onTasksShown,
}: {
  /** Calendars and task lists come in the order dragged into; accounts in Mail's unless `accountOrder` says otherwise. */
  calendars: CalendarInfo[]
  accounts: Account[]
  accountOrder?: string[]
  /** Saves the order accounts, calendars or task lists were dragged into. */
  onOrder: (name: keyof SidebarOrder, keys: string[]) => void
  /** Task lists (while Tasks are on) and the IDs of those hidden from the calendar. */
  taskLists?: TaskList[]
  tasksHidden?: string[]
  onTasksShown: (list: TaskList, shown: boolean) => void
  collapsed: string[]
  onCollapse: (id: string) => void
  /** The day the calendar shows, which the month marks, and showing one picked there. */
  day: Date
  onDay: (day: Date) => void
  onShown: (calendar: CalendarInfo, shown: boolean) => void
  /** The right-click menu of a calendar, a task list, an account's or the subscriptions' head, or the space around them. */
  menu: (spot: CalendarSpot) => Command[]
  onBookingLink?: () => void
  onManage: () => void
  onHide: () => void
}) {
  const key = useKey()
  const [focus, setFocus] = useState(day)
  useEffect(() => setFocus(day), [day.getTime()])
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  const openMenu = (e: MouseEvent, spot: CalendarSpot) => {
    e.stopPropagation()
    const items = menuOf(spot)
    if (!items.length) return
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  const shownAccounts = inOrder(accounts, (a) => a.id, accountOrder)
  const reorder = useOrders<'calendarAccounts' | 'calendars' | 'taskLists'>(
    (name) => (name === 'calendarAccounts' ? shownAccounts : name === 'calendars' ? calendars : taskLists).map((item) => item.id),
    onOrder,
  )
  const row = (calendar: CalendarInfo) => (
    <NavItem
      key={calendar.id}
      {...reorder.row(spotIn('calendars', calendar.source, calendar.id))}
      icon={<CheckDot color={colorOf(calendar, accounts)} on={!calendar.hidden} />}
      label={calendar.name}
      aria-pressed={!calendar.hidden}
      title={calendar.error ?? (calendar.hidden ? t('Show {name}', { name: calendar.name }) : t('Hide {name}', { name: calendar.name }))}
      onClick={() => onShown(calendar, Boolean(calendar.hidden))}
      onContextMenu={(e) => openMenu(e, { calendar })}
    />
  )
  const taskRow = (list: TaskList) => {
    const on = !tasksHidden.includes(list.id)
    const name = ownName(list)
    return (
      <NavItem
        key={`tasks ${list.id}`}
        {...reorder.row(spotIn('taskLists', list.source, list.id))}
        icon={<CheckDot color={listColor(list, accounts)} on={on} round />}
        label={name}
        aria-pressed={on}
        title={on ? t('Hide the tasks of {name}', { name }) : t('Show the tasks of {name}', { name })}
        onClick={() => onTasksShown(list, !on)}
        onContextMenu={(e) => openMenu(e, { list })}
      />
    )
  }
  /** A group of calendars and task lists; an account's is dragged among the accounts by its head. */
  const group = (id: string, name: string, list: CalendarInfo[], spot: CalendarSpot, badge?: ReactNode, lists: TaskList[] = [], account?: Named<'calendarAccounts'>) => {
    if (!list.length && !lists.length) return null
    const headed = account && reorder.headed(account)
    return (
      <NavGroup
        key={id}
        name={name}
        badge={badge}
        open={!collapsed.includes(id)}
        flat={!list.length && soleList({ name, lists })}
        onToggle={() => onCollapse(id)}
        {...headed}
        head={{ ...headed?.head, onContextMenu: (e) => openMenu(e, spot) }}
      >
        {list.map(row)}
        {lists.map(taskRow)}
      </NavGroup>
    )
  }
  const shownLists = taskLists.filter((l) => !l.hidden)
  return (
    <SideNav
      label={t('Calendar')}
      hideKey={key('sidebar')}
      onHide={onHide}
      {...reorder.nowhere}
      onContextMenu={(e) => openMenu(e, {})}
      foot={
        <>
          {onBookingLink && <NavItem icon={CalendarClock} label={t('Get a booking link')} onClick={onBookingLink} />}
          <NavItem icon={Settings2} label={t('Manage calendars')} onClick={onManage} />
        </>
      }
    >
      <MonthGrid className="sidebar-month" chosen={day} focus={focus} onFocus={setFocus} onPick={onDay} />
      {shownAccounts.map((a) =>
        group(a.id, accountName(a), calendars.filter((c) => c.source === a.id), { account: a.id }, <AccountBadge account={a} />, shownLists.filter((l) => l.source === a.id), spotIn('calendarAccounts', '', a.id)),
      )}
      {group(SUBSCRIPTIONS, t('Subscriptions'), calendars.filter((c) => c.source === 'subscription'), { subscriptions: true })}
      {/* Birthdays from every account's contacts, in their own section. */}
      {calendars
        .filter((c) => c.source === 'birthdays')
        .map((c) => (
          <NavGroup key={c.id} name={c.name} open flat onToggle={() => {}}>
            {row(c)}
          </NavGroup>
        ))}
      {listGroups(shownLists, accounts)
        .filter((g) => !g.account)
        .map((g) => group(g.id, g.name, [], {}, undefined, g.lists))}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </SideNav>
  )
}
