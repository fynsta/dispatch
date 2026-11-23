import { useEffect, useMemo, useRef, useState } from 'react'
import { inOrder } from '../order'
import { call } from '../api'
import type { Command } from '../components/Palette'
import type { Mode } from '../calendar/calendar'
import { dayOf, startOfDay } from '../../../server/text/dates.ts'
import type { CalendarHandle } from '../calendar/CalendarView'
import { useEventActions } from '../calendar/Events'
import { t } from '../i18n'
import type { AppLink } from '../links'
import { useData } from './data'
import { useScreen } from './screen'
import { usePlace } from './places'
import { useView } from './view'
import { sectionOn } from '../../../server/sections.ts'
import type { CalendarInfo, Invite } from '../../../server/api/calendar.js'
import type { Message } from '../../../server/api/mail.js'

/**
 * Calendar state: the calendar shown in place of the list, the calendars (reloaded, with `calendarVersion` bumped, when
 * the server reports a change), the day panel beside the mail (`dayShown`, null when hidden), and the invitation last
 * read, whose time that panel marks. Events are created, changed and answered here, from the calendar, the day panel
 * or the palette.
 */
export function useCalendar() {
  const { section, showSection } = useView()
  const { accounts, settings, saveSettings, notify } = useData()
  const { setOverlay, openSettings } = useScreen()
  const calendarOpen = section === 'calendar'
  const [fetched, setCalendars] = useState<CalendarInfo[]>([])
  const calendarOrder = settings.sidebar?.order?.calendars
  const calendars = useMemo(() => inOrder(fetched, (c) => c.id, calendarOrder), [fetched, calendarOrder])
  const [calendarVersion, setCalendarVersion] = useState(0)
  const calendarView = useRef<CalendarHandle | null>(null)
  const [viewDay, setViewDay] = useState(() => startOfDay(new Date()))
  const [dayShown, setDayShown] = useState<Date | null>(null)
  const [invited, setInvited] = useState<{ threadId: string; start: string; end: string; summary: string } | null>(null)
  const [eventRead, setEventRead] = useState<{ threadId: string; id: string; color?: string } | null>(null)
  const calendarOn = sectionOn(settings, 'calendar')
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

  // Turning the calendar off in Settings closes its day panel beside the mail too.
  useEffect(() => {
    if (!calendarOn) setDayShown(null)
  }, [calendarOn])

  // Event actions, plus the day and event a reminder or link asks to show, applied once the calendar is open.
  const eventDialogs = useEventActions({
    calendars,
    accounts: accounts ?? [],
    notify: (text) => notify(text, false, 6000),
    choose: (commands, placeholder) => setOverlay({ name: 'palette', commands, placeholder }),
  })
  const [calendarMode, setCalendarMode] = usePlace('calendar', 'week')
  const [showInCalendar, setShowInCalendar] = useState<{ day: Date; id?: string; mode?: Mode; uid?: string } | null>(null)
  useEffect(() => {
    if (!showInCalendar || !calendarOpen || !calendarView.current) return
    if (showInCalendar.mode) setCalendarMode(showInCalendar.mode)
    calendarView.current.show(showInCalendar.day, showInCalendar.id, showInCalendar.uid)
    setShowInCalendar(null)
  }, [showInCalendar, calendarOpen])

  function openCalendar() {
    if (!calendarOn) return
    showSection('calendar')
  }

  function showEvent(day: Date, id?: string, mode?: Mode, uid?: string) {
    if (!calendarOn) return
    setOverlay(null)
    openCalendar()
    setShowInCalendar({ day, id, mode, uid })
  }
  /** Shows an invitation's day in the calendar, opening its event once it is in one. */
  const showInvite = (invite: Invite) => showEvent(invite.allDay ? dayOf(invite.start.slice(0, 10)) : new Date(invite.start), undefined, undefined, invite.uid)

  /**
   * Records an invitation or a guest's answer read in conversation `threadId`: its event shows in the person panel's
   * place, and its time is marked in the day panel, which moves to its day.
   */
  function inviteRead(threadId: string, invite: Message['invite']) {
    if (invite?.event && !invite.cancelled) setEventRead({ threadId, id: invite.event, color: invite.color })
    if (!invite || invite.allDay || !invite.end || invite.cancelled) return
    setInvited({ threadId, start: invite.start, end: invite.end, summary: invite.summary })
    if (dayShown) setDayShown(startOfDay(new Date(invite.start)))
  }
  /** The invitation read in conversation `threadId`, if any. */
  const invitedIn = (threadId?: string) => (invited && threadId === invited.threadId ? invited : null)
  /** The event of the invitation or answer read in conversation `threadId`, if any. */
  const eventIn = (threadId?: string) => (eventRead && threadId === eventRead.threadId ? eventRead : null)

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

  const changeCalendar = (calendar: CalendarInfo, change: { name?: string; color?: string | null; hidden?: boolean }, done?: string) =>
    call('PATCH /api/calendars/:id', { id: calendar.id }, change)
      .then(() => refreshCalendars())
      .then(() => done && notify(done))
      .catch((e) => notify((e as Error).message))

  /** Shows or hides several calendars at once, reloading them once. */
  const showCalendars = (among: CalendarInfo[], shown: boolean) =>
    Promise.all(among.filter((c) => c.hidden === shown).map((c) => call('PATCH /api/calendars/:id', { id: c.id }, { hidden: !shown })))
      .then(() => refreshCalendars())
      .catch((e) => notify((e as Error).message))
  const showCalendar = (calendar: CalendarInfo, shown: boolean) => showCalendars([calendar], shown)

  /**
   * Palette commands without a shortcut (those with one are in `actions.ts`). `doneHidden` (passed while Tasks are on)
   * says whether done tasks are hidden from their days.
   */
  const calendarCommands = (doneHidden?: boolean): Command[] => [
    { id: 'new-event-editor', label: t('New event in the editor'), group: t('Calendar'), run: () => eventDialogs.actions.create(undefined, true) },
    { id: 'calendar-declined', label: declinedHidden ? t('Show declined events') : t('Hide declined events'), group: t('Calendar'), run: () => saveSettings({ calendarDeclinedHidden: !declinedHidden }) },
    ...(doneHidden !== undefined ? [{ id: 'calendar-done', label: doneHidden ? t('Show done tasks') : t('Hide done tasks'), group: t('Calendar'), run: () => saveSettings({ calendarDoneHidden: !doneHidden }) }] : []),
    { id: 'manage-calendars', label: t('Manage calendars'), group: t('Calendar'), run: () => openSettings('calendars') },
  ]

  return {
    calendarOn,
    declinedHidden,
    calendars,
    calendarVersion,
    calendarView,
    calendarMode,
    setCalendarMode,
    viewDay,
    setViewDay,
    refreshCalendars,
    changeCalendar,
    showCalendar,
    showCalendars,
    renamed,
    dayShown,
    setDayShown,
    invitedIn,
    eventIn,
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
