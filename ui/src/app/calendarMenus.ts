import { call } from '../api'
import { named, type Command } from '../components/Palette'
import { t } from '../i18n'
import { computer } from '../platform'
import { askColor, askName } from './shared'
import type { SidebarScope } from './sidebars'
import type { CalendarInfo } from '../../../server/api/calendar.js'
import type { TaskList } from '../../../server/api/tasks.js'

/** What was right-clicked in the calendar sidebar; nothing for the space around the calendars. */
export type CalendarSpot = { calendar: CalendarInfo } | { list: TaskList } | { account: string } | { subscriptions: true } | Record<string, never>

/** The calendar sidebar's right-click menus, and showing a task list's tasks in the calendar. */
export function calendarSidebar({ calendar, tasks, data, screen }: Pick<SidebarScope, 'calendar' | 'tasks' | 'data' | 'screen'>) {
  const { settings, saveSettings, notify } = data
  const { setOverlay, openSettings } = screen
  const { calendars, changeCalendar, showCalendars, refreshCalendars } = calendar
  const lists = tasks.tasksOn ? (tasks.taskData?.lists ?? []).filter((l) => !l.hidden) : []
  const listsHidden = settings.calendarTasksHidden ?? []

  const showTasks = (list: TaskList, shown: boolean) => {
    const hidden = listsHidden.filter((id) => id !== list.id)
    saveSettings({ calendarTasksHidden: shown ? hidden : [...hidden, list.id] })
  }

  const fetchNow = (among: CalendarInfo[]): Command => ({
    id: 'menu:fetch',
    label: t('Fetch now'),
    group: 'fetch',
    run: () =>
      void Promise.all(among.map((c) => call('POST /api/calendars/refresh', { id: c.id })))
        .then(() => refreshCalendars())
        .catch((e) => notify((e as Error).message)),
  })

  /** Show only this, or Show all once it is the only calendar or task list shown; nothing when there is nothing else. */
  const only = (id: string): Command[] => {
    if (calendars.length + lists.length < 2) return []
    const alone = calendars.every((c) => c.id === id || c.hidden) && lists.every((l) => l.id === id || listsHidden.includes(l.id))
    const showOnly = (keep: (item: { id: string }) => boolean) => {
      void showCalendars(calendars.filter(keep), true)
      void showCalendars(calendars.filter((c) => !keep(c)), false)
      saveSettings({ calendarTasksHidden: lists.filter((l) => !keep(l)).map((l) => l.id) })
    }
    return [
      alone
        ? { id: 'menu:all', label: t('Show all'), group: 'only', run: () => showOnly(() => true) }
        : { id: 'menu:only', label: t('Show only this'), group: 'only', run: () => showOnly((item) => item.id === id) },
    ]
  }

  const rename = (c: CalendarInfo) =>
    askName(setOverlay, {
      placeholder: t('New name for {list}…', { list: c.name }),
      group: computer(t('On this Mac')),
      initial: c.name,
      label: (to) => named('Rename {list} to {name}', { list: c.name, name: to }),
      onName: (to) => changeCalendar(c, { name: to }, t('Renamed {list} to {name}', { list: c.name, name: to })),
    })

  const color = (c: CalendarInfo) =>
    askColor(setOverlay, t('Color for {list}…', { list: c.name }), computer(t('On this Mac')), (picked) =>
      changeCalendar(c, { color: picked && picked.shown }, picked ? t('Colored {list}', { list: c.name }) : t('Took the color off {list}', { list: c.name })),
    )

  /** Unsubscribing forgets the calendar's events, so it asks first in the palette, as a feed's does. */
  const unsubscribe = (c: CalendarInfo) =>
    setOverlay({
      name: 'palette',
      placeholder: t('Unsubscribe from {feed}?', { feed: c.name }),
      commands: [
        {
          id: 'unsubscribe',
          label: t('Unsubscribe'),
          group: c.name,
          danger: true,
          run: () =>
            void call('DELETE /api/calendars/:id', { id: c.id })
              .then(() => refreshCalendars())
              .then(() => notify(t('Unsubscribed from {feed}', { feed: c.name })))
              .catch((e) => notify((e as Error).message)),
        },
      ],
    })

  const calendarMenu = (c: CalendarInfo): Command[] => [
    ...(c.writable ? [{ id: 'menu:event', label: t('New event in it…'), group: '', run: () => calendar.dialogs.actions.create({ calendar: c.id }) }] : []),
    ...only(c.id),
    { id: 'menu:rename', label: t('Rename…'), group: 'change', run: () => rename(c) },
    { id: 'menu:color', label: t('Color…'), group: 'change', run: () => color(c) },
    { id: 'menu:hide', label: c.hidden ? t('Show') : t('Hide'), group: 'change', run: () => showCalendars([c], Boolean(c.hidden)) },
    fetchNow([c]),
    ...(c.source === 'subscription' ? [{ id: 'menu:unsubscribe', label: t('Unsubscribe…'), group: 'fetch', danger: true, run: () => unsubscribe(c) }] : []),
  ]

  const listMenu = (list: TaskList): Command[] => {
    const [adding, changing] = tasks.listCommands(list)
    const shown = !listsHidden.includes(list.id)
    return [
      ...adding,
      ...only(list.id),
      ...changing.map((command) => ({ ...command, group: 'change' })),
      { id: 'menu:hide', label: shown ? t('Hide from calendar') : t('Show in calendar'), group: 'change', run: () => showTasks(list, !shown) },
      { id: 'menu:tasks', label: t('Show in Tasks'), group: 'tasks', run: () => tasks.showList(list.id) },
    ]
  }

  const subscribe: Command = { id: 'menu:subscribe', label: t('Subscribe to a calendar…'), group: '', run: () => setOverlay({ name: 'subscribe-calendar' }) }

  /** An account's or the subscriptions' calendars, shown or hidden together. */
  const groupMenu = (among: CalendarInfo[]): Command[] =>
    among.length
      ? [
          among.some((c) => c.hidden)
            ? { id: 'menu:all', label: t('Show all'), group: 'only', run: () => void showCalendars(among, true) }
            : { id: 'menu:none', label: t('Hide all'), group: 'only', run: () => void showCalendars(among, false) },
          fetchNow(among),
        ]
      : []

  const menu = (spot: CalendarSpot): Command[] =>
    'calendar' in spot
      ? calendarMenu(spot.calendar)
      : 'list' in spot
        ? listMenu(spot.list)
        : 'account' in spot
          ? groupMenu(calendars.filter((c) => c.source === spot.account))
          : 'subscriptions' in spot
            ? [subscribe, ...groupMenu(calendars.filter((c) => c.source === 'subscription'))]
            : [subscribe, { id: 'menu:manage', label: t('Manage calendars'), group: '', run: () => openSettings('calendars') }]

  return { menu, showTasks }
}
