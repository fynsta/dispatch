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
 * Calendar state: the calendar shown in place of the list, the calendars (reloaded, with `calendarVersion` bumped, when
 * the server reports a change), the day panel beside the mail (`dayShown`, null when hidden), and the invitation last
 * read, whose time that panel marks. Events are created, changed and answered here, from the calendar, the day panel
 * or the palette. `leave` closes the open conversation and Tasks to make way for the calendar.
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
  // On unless turned off in Settings → Views.
  const calendarOn = settings.calendar !== false
  // Declined events are hidden (like Outlook and Apple Calendar) unless Settings → Calendars shows them.
  const declinedHidden = settings.calendarDeclinedHidden !== false

  // Maps a placeholder event ID to the real ID once the server created the event (server/calendar/writing.ts), so an open event can follow.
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

  // Turning the calendar off in Settings closes it and the day panel.
  useEffect(() => {
    if (!calendarOn) (setCalendarOpen(false), setDayShown(null))
  }, [calendarOn])
  // Picking any other view closes the calendar.
  useEffect(() => setCalendarOpen(false), [viewKey])

  // Event actions, plus the day and event a reminder or link asks to show, applied once the calendar is open.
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
  /** Shows an invitation's day in the calendar, opening its event once it is in one. */
  const showInvite = (invite: Invite) => showEvent(new Date(invite.allDay ? `${invite.start.slice(0, 10)}T00:00:00` : invite.start), undefined, undefined, invite.uid)

  /** Records an invitation read in conversation `threadId`: its time is marked in the day panel, which moves to its day. */
  function inviteRead(threadId: string, invite: Message['invite']) {
    if (!invite || invite.allDay || !invite.end || invite.cancelled) return
    setInvited({ threadId, start: invite.start, end: invite.end, summary: invite.summary })
    if (dayShown) setDayShown(startOfDay(new Date(invite.start)))
  }
  /** The invitation read in conversation `threadId`, if any. */
  const invitedIn = (threadId?: string) => (invited && threadId === invited.threadId ? invited : null)

  /** Toggles the day panel, at today or at the day of the invitation being read in `threadId`. */
  function toggleDay(threadId?: string) {
    if (dayShown) return setDayShown(null)
    if (!calendarOn) return
    const invite = invitedIn(threadId)
    setDayShown(startOfDay(invite ? new Date(invite.start) : new Date()))
  }

  /** Handles a dispatch: link to the calendar: a new event, or a day in one of its modes. */
  function openLink(link: Extract<AppLink, { action: 'calendar' | 'event' }>) {
    if (link.action === 'event') return eventDialogs.actions.create(link.draft, true)
    return showEvent(link.date ?? new Date(), undefined, link.view ?? undefined)
  }

  /**
   * Palette commands: navigation while the calendar shows, otherwise the day panel toggle. `doneHidden` (passed while
   * Tasks are on) says whether done tasks are hidden from their days.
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
