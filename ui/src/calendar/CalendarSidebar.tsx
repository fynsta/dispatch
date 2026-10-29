import { CalendarClock, Settings2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { accountName, type Account, type CalendarInfo } from '../api'
import { MonthGrid } from '../components/DatePicker'
import { CheckDot, NavGroup, NavItem, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { useKey } from '../keys'
import { AccountBadge } from '../mail/Sidebar'
import { colorOf } from './Calendars'

/** Subscriptions' group among what `collapsed` keeps folded away; each account's is its ID. */
const SUBSCRIPTIONS = 'calendar:subscriptions'

/**
 * The calendar's sidebar: a month to go to a day in, then the calendars by account and the subscriptions, each shown or
 * hidden by a click; at its foot, booking links and the calendars' settings.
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
}: {
  calendars: CalendarInfo[]
  accounts: Account[]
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
  const group = (id: string, name: string, list: CalendarInfo[], badge?: ReactNode) =>
    list.length > 0 && (
      <NavGroup key={id} name={name} badge={badge} open={!collapsed.includes(id)} onToggle={() => onCollapse(id)}>
        {list.map(row)}
      </NavGroup>
    )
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
      {accounts.map((a) => group(a.id, accountName(a), calendars.filter((c) => c.source === a.id), <AccountBadge account={a} />))}
      {group(SUBSCRIPTIONS, t('Subscriptions'), calendars.filter((c) => c.source === 'subscription'))}
    </SideNav>
  )
}
