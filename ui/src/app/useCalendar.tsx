import { useEffect, useRef, useState } from 'react'
import { call, type CalendarInfo, type Invite, type Message } from '../api'
import { startOfDay, type Mode } from '../calendar/calendar'
import type { CalendarHandle } from '../calendar/CalendarView'
import { useEventActions } from '../calendar/Events'
import { t } from '../i18n'
import type { AppLink } from '../links'
import type { Command } from '../components/Palette'
import { useData } from './data'
import { useScreen } from './screen'
import { useView } from './view'

/**
 * The calendar, shown in place of the list; the calendars, loaded again with `calendarVersion` when the server says they
 * changed; the day shown beside the mail with 0, or null; and the invitation last read, whose time that day shows. Events
 * are made, changed and answered here, from the calendar, the day beside the mail or the palette. `leave` makes way for
 * the calendar: the conversation read, and Tasks.
 */
export function useCalendar({ leave }: { leave: () => void }) {
  const { viewKey } = useView()
  const { accounts, settings, saveSettings, notify, k } = useData()
  const { setOverlay, openSettings } = useScreen()
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [calendars, setCalendars] = useState<CalendarInfo[]>([])
  const [calendarVersion, setCalendarVersion] = useState(0)
  const calendarView = useRef<CalendarHandle | null>(null)
  const [dayShown, setDayShown] = useState<Date | null>(null)
  const [invited, setInvited] = useState<{ threadId: string; start: string; end: string; summary: string } | null>(null)
  // Calendar is on unless turned off in Settings → Views.
  const calendarOn = settings.calendar !== false
  // As Outlook and Apple's Calendar do, events you declined are left out unless Settings → Calendars shows them.
  const declinedHidden = settings.calendarDeclinedHidden !== false

  // The events a stand-in's ID became once their server made them (server/calendar/writing.ts), for the one open to follow.
  const [renamed, setRenamed] = useState<Record<string, string>>({})
  const refreshCalendars = (moved?: Record<string, string>) => {
    if (moved) setRenamed(moved)
    return call('GET /api/calendars')
      .then((list) => (setCalendars(list), setCalendarVersion((v) => v + 1)))
      .catch(() => {})
  }
  useEffect(() => {
    refreshCalendars()
  }, [])

  // Turned off in Settings, the calendar leaves the screen, and the day beside the mail with it.
  useEffect(() => {
    if (!calendarOn) (setCalendarOpen(false), setDayShown(null))
  }, [calendarOn])
  // Another view, picked anywhere, takes the calendar's place.
  useEffect(() => setCalendarOpen(false), [viewKey])

  // Events made, changed and answered, from the calendar, the day beside the mail or the palette; and the day and event
  // a reminder or a link shows, once the calendar is there to show it.
  const eventDialogs = useEventActions({ calendars, accounts: accounts ?? [], notify: (text) => notify(text, false, 6000) })
  const [showInCalendar, setShowInCalendar] = useState<{ day: Date; id?: string; mode?: Mode; uid?: string } | null>(null)
  useEffect(() => {
    if (!showInCalendar || !calendarOpen || !calendarView.current) return
    if (showInCalendar.mode) calendarView.current.setMode(showInCalendar.mode)
    calendarView.current.show(showInCalendar.day, showInCalendar.id, showInCalendar.uid)
    setShowInCalendar(null)
  }, [showInCalendar, calendarOpen])

  function openCalendar() {
    if (!calendarOn) return
    leave()
    setCalendarOpen(true)
  }

  function showEvent(day: Date, id?: string, mode?: Mode, uid?: string) {
    if (!calendarOn) return
    setOverlay(null)
    openCalendar()
    setShowInCalendar({ day, id, mode, uid })
  }
  /** An invitation in a message, in the calendar: its day, with the event open once it is in one. */
  const showInvite = (invite: Invite) => showEvent(new Date(invite.allDay ? `${invite.start.slice(0, 10)}T00:00:00` : invite.start), undefined, undefined, invite.uid)

  /** An invitation read in the conversation `threadId`: its time shows in the day beside the mail, and the day goes to it. */
  function inviteRead(threadId: string, invite: Message['invite']) {
    if (!invite || invite.allDay || !invite.end || invite.cancelled) return
    setInvited({ threadId, start: invite.start, end: invite.end, summary: invite.summary })
    if (dayShown) setDayShown(startOfDay(new Date(invite.start)))
  }
  /** The invitation read in the conversation `threadId`, whose time the day beside the mail shows. */
  const invitedIn = (threadId?: string) => (invited && threadId === invited.threadId ? invited : null)

  /** Shows the day beside the mail, or hides it: today's, or that of the invitation being read in `threadId`. */
  function toggleDay(threadId?: string) {
    if (dayShown) return setDayShown(null)
    if (!calendarOn) return
    const invite = invitedIn(threadId)
    setDayShown(startOfDay(invite ? new Date(invite.start) : new Date()))
  }

  /** A dispatch: link to the calendar: a new event, or a day on one of its views. */
  function openLink(asked: Extract<AppLink, { action: 'calendar' | 'event' }>) {
    if (asked.action === 'event') return eventDialogs.actions.create(asked.draft, true)
    return showEvent(asked.date ?? new Date(), undefined, asked.view ?? undefined)
  }

  /**
   * The calendar's commands, while it is on: what moves about it while it shows, and the day beside the mail otherwise;
   * `doneHidden`, while Tasks are on, whether done tasks are left off their days.
   */
  const calendarCommands = (threadId?: string, doneHidden?: boolean): Command[] => [
    ...(calendarOpen
      ? [
          { id: 'calendar-today', label: t('Today'), group: t('Calendar'), keys: k('calendar-today'), run: () => calendarView.current?.today() },
          { id: 'calendar-day', label: t('Day'), group: t('Calendar'), keys: k('calendar-day'), run: () => calendarView.current?.setMode('day') },
          { id: 'calendar-week', label: t('Week'), group: t('Calendar'), keys: k('calendar-week'), run: () => calendarView.current?.setMode('week') },
          { id: 'calendar-month', label: t('Month'), group: t('Calendar'), keys: k('calendar-month'), run: () => calendarView.current?.setMode('month') },
          { id: 'calendar-agenda', label: t('Agenda'), group: t('Calendar'), keys: k('calendar-agenda'), run: () => calendarView.current?.setMode('agenda') },
        ]
      : [{ id: 'day-panel', label: dayShown ? t('Hide the day') : t('Show the day'), group: t('Calendar'), keys: k('day-panel'), run: () => toggleDay(threadId) }]),
    { id: 'new-event', label: t('New event'), group: t('Calendar'), keys: k('new-event'), run: () => eventDialogs.actions.create() },
    { id: 'new-event-editor', label: t('New event in the editor'), group: t('Calendar'), run: () => eventDialogs.actions.create(undefined, true) },
    { id: 'calendar-declined', label: declinedHidden ? t('Show declined events') : t('Hide declined events'), group: t('Calendar'), run: () => saveSettings({ calendarDeclinedHidden: !declinedHidden }) },
    ...(doneHidden !== undefined ? [{ id: 'calendar-done', label: doneHidden ? t('Show done tasks') : t('Hide done tasks'), group: t('Calendar'), run: () => saveSettings({ calendarDoneHidden: !doneHidden }) }] : []),
    { id: 'subscribe-calendar', label: t('Subscribe to a calendar'), group: t('Calendar'), run: () => setOverlay({ name: 'subscribe-calendar' }) },
    { id: 'manage-calendars', label: t('Manage calendars'), group: t('Calendar'), run: () => openSettings('calendars') },
  ]

  return {
    calendarOn,
    declinedHidden,
    calendarOpen,
    close: () => setCalendarOpen(false),
    calendars,
    calendarVersion,
    calendarView,
    refreshCalendars,
    renamed,
    dayShown,
    setDayShown,
    invitedIn,
    inviteRead,
    dialogs: eventDialogs,
    openCalendar,
    showEvent,
    showInvite,
    toggleDay,
    openLink,
    commands: calendarCommands,
  }
}
