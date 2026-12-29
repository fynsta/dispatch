import { useEffect, useMemo, useRef, useState } from 'react'
import { inOrder } from '../order'
import { call } from '../api'
import type { Command } from '../components/Palette'
import type { Mode } from '../calendar/calendar'
import { SECOND_MS, startOfDay } from '../../../server/text/dates.ts'
import type { CalendarHandle, CalendarShown } from '../calendar/CalendarView'
import { useEventActions } from '../calendar/Events'
import { t } from '../i18n'
import type { AppLink } from './links'
import { useData } from './data'
import { useScreen } from './screen'
import { usePlace } from './places'
import { useView } from './view'
import { sectionOn } from '../../../server/sections.ts'
import type { CalendarChange, CalendarInfo, Invite, Occurrence } from '../../../server/api/calendar.ts'
import { startDate } from '../times'
import { useFilePicker } from '../useFilePicker'
import { CALENDAR_ACCEPT } from '../../../server/mail/filekinds.ts'
import type { Message } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'
import { bareSubject } from '../../../server/mail/subjects.ts'
import { defaultCalendar } from '../calendar/eventDrafts'
import type { Thread } from '../mail/threads'
import { before } from '../undoing'

export function useCalendar() {
  const { section, showSection } = useView()
  const { accounts, settings, saveSettings, notify, k } = useData()
  const { setOverlay, openSettings, undoable, cannotUndo } = useScreen()
  const calendarOpen = section === 'calendar'
  const [fetched, setCalendars] = useState<CalendarInfo[]>([])
  const calendarOrder = settings.sidebar.order.calendars
  const calendars = useMemo(() => inOrder(fetched, (c) => c.id, calendarOrder), [fetched, calendarOrder])
  const [calendarVersion, setCalendarVersion] = useState(0)
  const calendarView = useRef<CalendarHandle | null>(null)
  const [viewed, setViewed] = useState<CalendarShown>(() => ({ day: startOfDay(new Date()), marked: [] }))
  const [dayShown, setDayShown] = useState<Date | null>(null)
  const [invited, setInvited] = useState<{ threadId: string; start: string; end: string; summary: string } | null>(null)
  const [eventRead, setEventRead] = useState<{ threadId: string; id: string; color?: string } | null>(null)
  const calendarOn = sectionOn(settings, 'calendar')
  const declinedHidden = settings.calendarDeclinedHidden
  const doneHidden = settings.calendarDoneHidden
  const showsTasks = sectionOn(settings, 'tasks')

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

  useEffect(() => {
    if (!calendarOn) setDayShown(null)
  }, [calendarOn])

  const eventDialogs = useEventActions({
    calendars,
    accounts: accounts ?? [],
    notify: (text, undo) => notify(text, undo, 6 * SECOND_MS),
    undoable,
    cannotUndo,
    palette: k('palette'),
    choose: (commands, placeholder) => setOverlay({ name: 'palette', commands, placeholder }),
  })
  const importEvents = eventDialogs.actions.importEvents
  const importEventFiles = (files: File[]) =>
    Promise.all(files.map((f) => f.text()))
      .then(importEvents)
      .catch((e) => notify((e as Error).message))
  const { open: pickEvents, input: eventsInput } = useFilePicker(importEventFiles, { multiple: true, accept: CALENDAR_ACCEPT, label: t('Events to import') })
  const [calendarMode, setCalendarMode] = usePlace('calendar', 'week')
  const [showInCalendar, setShowInCalendar] = useState<{ day: Date; id?: string; uid?: string } | null>(null)
  useEffect(() => {
    if (!showInCalendar || !calendarOpen || !calendarView.current) return
    calendarView.current.show(showInCalendar.day, showInCalendar.id, showInCalendar.uid)
    setShowInCalendar(null)
  }, [showInCalendar, calendarOpen])

  function showDay(day: Date, { id, uid, mode }: { id?: string; uid?: string; mode?: Mode } = {}) {
    if (!calendarOn) return
    setOverlay(null)
    showSection('calendar')
    if (mode) setCalendarMode(mode)
    setShowInCalendar({ day, id, uid })
  }
  const showEvent = (event: Pick<Occurrence, 'start' | 'id'>) => showDay(startDate(event), { id: event.id })
  const showInvite = (invite: Invite) => showDay(startDate(invite), { uid: invite.uid })

  function inviteRead(threadId: string, invite: Message['invite']) {
    if (invite?.event && !invite.cancelled) setEventRead({ threadId, id: invite.event, color: invite.color })
    if (!invite || invite.allDay || !invite.end || invite.cancelled) return
    setInvited({ threadId, start: invite.start, end: invite.end, summary: invite.summary })
    if (dayShown) setDayShown(startOfDay(new Date(invite.start)))
  }
  const invitedIn = (threadId?: string) => readIn(invited, threadId)
  const eventIn = (threadId?: string) => readIn(eventRead, threadId)

  function toggleDay(threadId?: string) {
    if (dayShown) return setDayShown(null)
    if (!calendarOn) return
    const invite = invitedIn(threadId)
    setDayShown(startOfDay(invite ? new Date(invite.start) : new Date()))
  }

  function eventFrom(thread: Thread, guests: Person[]) {
    const mail = thread.taskMail()
    eventDialogs.actions.create({
      summary: bareSubject(thread.subject),
      guests,
      calendar: defaultCalendar(calendars, thread.accountId)?.id,
      mail: mail && { messageId: mail.messageId, subject: mail.subject },
    })
  }

  function openLink(link: Extract<AppLink, { action: 'calendar' | 'event' | 'subscribe' }>) {
    if (link.action === 'subscribe') return setOverlay({ name: 'subscribe-calendar', url: link.url })
    if (link.action === 'event') return eventDialogs.actions.create(link.draft, true)
    return showDay(link.date ?? new Date(), { mode: link.view ?? undefined })
  }

  const patch = (calendar: CalendarInfo, change: CalendarChange) => call('PATCH /api/calendars/:id', { id: calendar.id }, change)
  const saveCalendar = (calendar: CalendarInfo, change: CalendarChange) => {
    const save = (to: CalendarChange) => patch(calendar, to).then(() => refreshCalendars())
    return undoable(save(change), () => save(before({ ...calendar, name: calendar.named ? calendar.name : '' }, change)))
  }
  const changeCalendar = (calendar: CalendarInfo, change: CalendarChange, done: string) =>
    void saveCalendar(calendar, change)
      .then(() => notify(done, true))
      .catch((e) => notify((e as Error).message))
  function showFollowed(calendar: CalendarInfo) {
    void undoable(Promise.resolve(calendar), ({ id }) => call('DELETE /api/calendars/:id', { id }).then(() => refreshCalendars()))
    void refreshCalendars()
    notify(t('Subscribed to {feed}', { feed: calendar.name }), true)
  }
  function showInCalendars(among: CalendarInfo[], isShown: (calendar: CalendarInfo) => boolean, tasksHidden = settings.calendarTasksHidden) {
    const changing = among.filter((c) => c.hidden === isShown(c))
    const wereHidden = settings.calendarTasksHidden
    const sameTasks = tasksHidden.join() === wereHidden.join()
    if (!changing.length && sameTasks) return
    const show = (hidden: (calendar: CalendarInfo) => boolean, lists: string[]) =>
      Promise.all([!sameTasks && saveSettings({ calendarTasksHidden: lists }), ...changing.map((c) => patch(c, { hidden: hidden(c) }))]).then(() => refreshCalendars())
    undoable(
      show((c) => !isShown(c), tasksHidden),
      () => show((c) => c.hidden, wereHidden),
    ).catch((e) => notify((e as Error).message))
  }

  const calendarCommands = (): Command[] => [
    { id: 'new-event-editor', label: t('New event in the editor…'), group: t('Calendar'), run: () => eventDialogs.actions.create(undefined, true) },
    { id: 'import-events', label: t('Import events…'), group: t('Calendar'), run: pickEvents },
    { id: 'calendar-declined', label: declinedHidden ? t('Show declined events') : t('Hide declined events'), group: t('Calendar'), run: () => saveSettings({ calendarDeclinedHidden: !declinedHidden }) },
    ...(showsTasks ? [{ id: 'calendar-done', label: doneHidden ? t('Show done tasks') : t('Hide done tasks'), group: t('Calendar'), run: () => saveSettings({ calendarDoneHidden: !doneHidden }) }] : []),
    { id: 'manage-calendars', label: t('Manage calendars'), group: t('Calendar'), run: () => openSettings('calendars') },
  ]

  return {
    calendarOn,
    declinedHidden,
    doneHidden,
    showsTasks,
    calendars,
    calendarVersion,
    calendarView,
    calendarMode,
    setCalendarMode,
    viewed,
    setViewed,
    refreshCalendars,
    saveCalendar,
    changeCalendar,
    showFollowed,
    showInCalendars,
    renamed,
    dayShown,
    setDayShown,
    invitedIn,
    eventIn,
    inviteRead,
    dialogs: eventDialogs,
    showDay,
    eventFrom,
    showEvent,
    showInvite,
    toggleDay,
    openLink,
    commands: calendarCommands,
    importEvents,
    importEventFiles,
    eventsInput,
  }
}

const readIn =<Read extends { threadId: string }>(read: Read | null, threadId?: string) => (read && threadId === read.threadId ? read : null)
