import { CalendarClock, Settings2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { accountName, type Account, type CalendarInfo, type TaskList } from '../api'
import { MonthGrid } from '../components/DatePicker'
import { CheckDot, NavGroup, NavItem, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { useKey } from '../keys'
import { AccountBadge } from '../mail/Sidebar'
import { listColor, listGroups, ownName, soleList } from '../tasks/tasks'
import { colorOf } from './Calendars'

/** Subscriptions' group among what `collapsed` keeps folded away; each account's is its ID. */
const SUBSCRIPTIONS = 'calendar:subscriptions'

/**
 * The calendar's sidebar: a month to go to a day in, then the calendars by account and the subscriptions, and the task
 * lists as calendars of their tasks, round where a calendar is square; each shown or hidden by a click. At its foot,
 * booking links and the calendars' settings.
 */
export function CalendarSidebar({
  calendars,
  accounts,
  collapsed,
  onCollapse,
  onDay,
  onShown,
  onBookingLink,
  onManage,
  onHide,
  taskLists = [],
  tasksHidden = [],
  onTasksShown,
}: {
  calendars: CalendarInfo[]
  accounts: Account[]
  /** Tasks' lists, while Tasks are on, and those whose tasks the calendar leaves out, by ID. */
  taskLists?: TaskList[]
  tasksHidden?: string[]
  onTasksShown: (list: TaskList, shown: boolean) => void
  collapsed: string[]
  onCollapse: (id: string) => void
  onDay: (day: Date) => void
  /** A calendar shown, or hidden. */
  onShown: (calendar: CalendarInfo, shown: boolean) => void
  onBookingLink?: () => void
  onManage: () => void
  onHide: () => void
}) {
  const key = useKey()
  const [chosen, setChosen] = useState(() => new Date())
  const [focus, setFocus] = useState(() => new Date())
  const row = (calendar: CalendarInfo) => (
    <NavItem
      key={calendar.id}
      icon={<CheckDot color={colorOf(calendar, accounts)} on={!calendar.hidden} />}
      label={calendar.name}
      aria-pressed={!calendar.hidden}
      title={calendar.error ?? (calendar.hidden ? t('Show {name}', { name: calendar.name }) : t('Hide {name}', { name: calendar.name }))}
      onClick={() => onShown(calendar, Boolean(calendar.hidden))}
    />
  )
  // A task list is a calendar of its tasks, each on its day.
  const taskRow = (list: TaskList) => {
    const on = !tasksHidden.includes(list.id)
    const name = ownName(list)
    return (
      <NavItem
        key={`tasks ${list.id}`}
        icon={<CheckDot color={listColor(list, accounts)} on={on} round />}
        label={name}
        aria-pressed={on}
        title={on ? t('Hide the tasks of {name}', { name }) : t('Show the tasks of {name}', { name })}
        onClick={() => onTasksShown(list, !on)}
      />
    )
  }
  const group = (id: string, name: string, list: CalendarInfo[], badge?: ReactNode, lists: TaskList[] = []) =>
    list.length + lists.length > 0 && (
      <NavGroup key={id} name={name} badge={badge} open={!collapsed.includes(id)} flat={!list.length && soleList({ name, lists })} onToggle={() => onCollapse(id)}>
        {list.map(row)}
        {lists.map(taskRow)}
      </NavGroup>
    )
  const shownLists = taskLists.filter((l) => !l.hidden)
  return (
    <SideNav
      label={t('Calendar')}
      hideKey={key('sidebar')}
      onHide={onHide}
      foot={
        <>
          {onBookingLink && <NavItem icon={CalendarClock} label={t('Get a booking link')} onClick={onBookingLink} />}
          <NavItem icon={Settings2} label={t('Manage calendars')} onClick={onManage} />
        </>
      }
    >
      <MonthGrid className="sidebar-month" chosen={chosen} focus={focus} onFocus={setFocus} onPick={(day) => (setChosen(day), setFocus(day), onDay(day))} />
      {accounts.map((a) => group(a.id, accountName(a), calendars.filter((c) => c.source === a.id), <AccountBadge account={a} />, shownLists.filter((l) => l.source === a.id)))}
      {group(SUBSCRIPTIONS, t('Subscriptions'), calendars.filter((c) => c.source === 'subscription'))}
      {/* The contacts' birthdays, of every account, a section of its own. */}
      {calendars
        .filter((c) => c.source === 'birthdays')
        .map((c) => (
          <NavGroup key={c.id} name={c.name} open flat onToggle={() => {}}>
            {row(c)}
          </NavGroup>
        ))}
      {listGroups(shownLists, accounts)
        .filter((g) => !g.account)
        .map((g) => group(g.id, g.name, [], undefined, g.lists))}
    </SideNav>
  )
}
