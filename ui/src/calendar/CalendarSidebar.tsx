import { CalendarClock, Settings2 } from 'lucide-react'
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { accountName } from '../../../server/accounts/names.ts'
import { useContextMenu } from '../components/ContextMenu'
import { MonthGrid } from '../components/DatePicker'
import { CheckDot, NavGroup, NavItem, NavRows, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { AccountBadge } from '../components/AccountBadge'
import { inOrder, spotIn, useOrders, type Named } from '../order'
import { listGroups, ownName, soleList } from '../tasks/tasks'
import { colorOf } from '../placing'
import type { Command } from '../components/Palette'
import type { CalendarSpot } from '../app/calendarMenus'
import type { CalendarShown } from './CalendarView'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo } from '../../../server/api/calendar.js'
import type { SidebarOrder } from '../../../server/api/settings.js'
import type { TaskList } from '../../../server/api/tasks.js'

const SUBSCRIPTIONS = 'calendar:subscriptions'

export function CalendarSidebar({
  calendars,
  accounts,
  accountOrder,
  onOrder,
  collapsed,
  onCollapse,
  shown: { day, marked },
  onDay,
  onShown,
  menu: menuOf,
  onBookingLink,
  onManage,
  taskLists = [],
  tasksHidden = [],
  onTasksShown,
}: {
  calendars: CalendarInfo[]
  accounts: Account[]
  accountOrder?: string[]
  onOrder: (name: keyof SidebarOrder, keys: string[]) => void
  taskLists?: TaskList[]
  tasksHidden?: string[]
  onTasksShown: (list: TaskList, shown: boolean) => void
  collapsed: string[]
  onCollapse: (id: string) => void
  shown: CalendarShown
  onDay: (day: Date) => void
  onShown: (calendar: CalendarInfo, shown: boolean) => void
  menu: (spot: CalendarSpot) => Command[]
  onBookingLink?: () => void
  onManage: () => void
}) {
  const [focus, setFocus] = useState(day)
  useEffect(() => setFocus(day), [day.getTime()])
  const { open, menu } = useContextMenu()
  const openMenu = (e: MouseEvent, spot: CalendarSpot) => (e.stopPropagation(), open(e, menuOf(spot)))
  const shownAccounts = inOrder(accounts, (a) => a.id, accountOrder)
  const reorder = useOrders<'calendarAccounts' | 'calendars' | 'taskLists'>(
    (name) => (name === 'calendarAccounts' ? shownAccounts : name === 'calendars' ? calendars : taskLists).map((item) => item.id),
    onOrder,
  )
  const calendarRow = (calendar: CalendarInfo) => (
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
        icon={<CheckDot color={colorOf(list, accounts)} on={on} round />}
        label={name}
        aria-pressed={on}
        title={on ? t('Hide the tasks of {name}', { name }) : t('Show the tasks of {name}', { name })}
        onClick={() => onTasksShown(list, !on)}
        onContextMenu={(e) => openMenu(e, { list })}
      />
    )
  }
  const group = ({ id, name, spot, badge, account, calendars = [], lists = [] }: { id: string; name: string; spot: CalendarSpot; badge?: ReactNode; account?: Named<'calendarAccounts'>; calendars?: CalendarInfo[]; lists?: TaskList[] }) => {
    if (!calendars.length && !lists.length) return null
    const { head, ...headed } = (account && reorder.headed(account)) || {}
    const rows = [...calendars.map(calendarRow), ...lists.map(taskRow)]
    if (!calendars.length && soleList({ name, lists }))
      return (
        <NavRows key={id} {...headed}>
          {rows}
        </NavRows>
      )
    return (
      <NavGroup key={id} name={name} badge={badge} open={!collapsed.includes(id)} onToggle={() => onCollapse(id)} {...headed} head={{ ...head, onContextMenu: (e) => openMenu(e, spot) }}>
        {rows}
      </NavGroup>
    )
  }
  const shownLists = taskLists.filter((l) => !l.hidden)
  return (
    <SideNav
      label={t('Calendar')}
      {...reorder.nowhere}
      onContextMenu={(e) => openMenu(e, {})}
      foot={
        <>
          {onBookingLink && <NavItem icon={CalendarClock} label={t('Get a booking link')} onClick={onBookingLink} />}
          <NavItem icon={Settings2} label={t('Manage calendars')} onClick={onManage} />
        </>
      }
    >
      <MonthGrid className="sidebar-month" chosen={day} marked={marked} focus={focus} onFocus={setFocus} onPick={onDay} />
      {shownAccounts.map((a) =>
        group({
          id: a.id,
          name: accountName(a),
          spot: { account: a.id },
          badge: <AccountBadge account={a} />,
          account: spotIn('calendarAccounts', '', a.id),
          calendars: calendars.filter((c) => c.source === a.id),
          lists: shownLists.filter((l) => l.source === a.id),
        }),
      )}
      {group({ id: SUBSCRIPTIONS, name: t('Subscriptions'), spot: { subscriptions: true }, calendars: calendars.filter((c) => c.source === 'subscription') })}
      {calendars
        .filter((c) => c.source === 'birthdays')
        .map((c) => (
          <NavRows key={c.id}>{calendarRow(c)}</NavRows>
        ))}
      {listGroups(shownLists, accounts)
        .filter((g) => !g.account)
        .map((g) => group({ id: g.id, name: g.name, spot: {}, lists: g.lists }))}
      {menu}
    </SideNav>
  )
}
