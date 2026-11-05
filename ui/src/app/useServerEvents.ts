import { useEffect, useRef } from 'react'
import type { ServerEvent as Event } from '../../../server/events.js'
import { events, type Draft } from '../api'
import { t } from '../i18n'
import { shown } from '../keys'
import type { View } from '../mail/Sidebar'
import { askGroupAddressesAgain } from '../people/groups'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import { useBooking } from './useBooking'
import { useCalendar } from './useCalendar'
import { useCompose } from './useCompose'
import { listKey } from './useMailList'
import { usePeople } from './usePeople'
import { useTasks } from './useTasks'

/** An event from /api/events, with `Draft` as the window's own draft type. */
export type ServerEvent = Event<Draft>

/** Handles server events. Links, replies and commands from the Mac app are queued until accounts, settings and folders have loaded. */
export function useServerEvents(scope: UseServerEventsScope) {
  const {
    writeTo, openLink, replyFromNotification, runCommand, sendLater, openWindow, send,
    recheckSafety, openMail, calendar, tasks, inboxFor, people, booking,
  } = scope
  const { load, reading, setConversationAsked, setReading, pendingOpen } = useList()
  const { viewRole, search, setSearch, setSearchText, setView, closeApart } = useView()
  const { accounts, settingsLoaded, foldersLoaded, setDesktop, notify, bodies, refreshUnread, refreshScheduled, refreshOutbox, refreshAccounts, refreshFolders, refreshMuted } = useData()
  const { setOverlay } = useScreen()
  // Events from the Mac app wait until there are accounts to write from, with their signatures and folders.
  const waiting = useRef<ServerEvent[]>([])
  const ready = Boolean(accounts?.length) && settingsLoaded && foldersLoaded
  const onEvent = useRef<(event: ServerEvent) => void>(() => {})
  const mailChanged = () => {
    refreshUnread()
    // New mail may reveal a group it came through.
    askGroupAddressesAgain()
    // Reloads the open conversation, e.g. to pick up a reply now in Sent or a re-saved draft.
    if (reading) setConversationAsked((n) => n + 1)
    if (!search) load('merge')
  }
  // After the event stream dropped (sleep, server restart) events were missed, so refresh everything.
  const catchUp = useRef(() => {})
  catchUp.current = () => {
    refreshAccounts()
    refreshScheduled()
    refreshOutbox()
    refreshMuted()
    mailChanged()
    calendar.refreshCalendars()
    tasks.refreshTasks()
    people.peopleChanged()
    booking.refreshBooking()
  }
  onEvent.current = (event) => {
    if ((event.type === 'mailto' || event.type === 'link' || event.type === 'reply' || event.type === 'command' || event.type === 'send') && !ready) {
      waiting.current.push(event)
    } else if (event.type === 'mailto') {
      writeTo(event.url)
    } else if (event.type === 'link') {
      openLink(event.url)
    } else if (event.type === 'reply') {
      replyFromNotification(event.item, event.text)
    } else if (event.type === 'command') {
      runCommand(event.id)
    } else if (event.type === 'send') {
      // If the send is undone or fails, the draft reopens in a window of its own.
      if (event.at) sendLater(event.draft, new Date(event.at), openWindow)
      else send(event.draft, openWindow)
    } else if (event.type === 'drafts') {
      if (viewRole === 'drafts') load()
    } else if (event.type === 'update') {
      setDesktop((d) => ({ ...d, updates: event.update }))
      if (event.update.status === 'ready') notify(shown(t('Dispatch {version} is ready: ⌘K → Restart to update, or it installs when you quit.', { version: event.update.next ?? '' })), false, 8000)
      else if (event.update.status === 'current') notify(t('Dispatch is up to date.'))
      else if (event.update.status === 'error') notify(t('Could not look for a new version: {error}', { error: event.update.error ?? '' }), false, 6000)
    } else if (event.type === 'link-safety') {
      recheckSafety()
    } else if (event.type === 'mail') {
      mailChanged()
    } else if (event.type === 'open') {
      // A notification was clicked: find its message by ID (like a dispatch: link does) in its account's inbox or the
      // split it went to, whatever list is shown and in whatever order.
      setOverlay(null)
      setReading(false)
      const accountId = event.accountId ?? event.id.split(':')[0]
      if (event.messageId) return void openMail(event.messageId, accountId, event.split)
      closeApart()
      const where = inboxFor(accountId)
      pendingOpen.current = { id: event.id, where: listKey(where, '') }
      setSearch('')
      setSearchText(null)
      setView(where)
    } else if (event.type === 'calendar') {
      bodies.forgetCalendared()
      calendar.refreshCalendars(event.renamed)
    } else if (event.type === 'tasks') {
      tasks.refreshTasks(event.renamed)
    } else if (event.type === 'address-books') {
      people.addressBooksChanged()
    } else if (event.type === 'people') {
      people.peopleChanged()
    } else if (event.type === 'task') {
      setOverlay(null)
      if (event.id) tasks.showTask(event.id)
      else tasks.showMode('today')
    } else if (event.type === 'event') {
      // A reminder was clicked: show its event in the calendar.
      calendar.showEvent(new Date(event.start), event.id)
    } else if (event.type === 'scheduled' || event.type === 'kept') {
      refreshScheduled()
      if (event.type === 'kept' && viewRole === 'drafts') load()
    } else if (event.type === 'outbox') {
      refreshOutbox()
    } else if (event.type === 'folders') {
      refreshFolders().catch(() => {})
    } else if (event.type === 'accounts') {
      refreshAccounts()
    } else if (event.type === 'notice') {
      notify(event.text, false, 6000)
    } else if (event.type === 'server') {
      booking.refreshBooking()
    }
  }
  useEffect(() => {
    const source = events()
    source.onmessage = (e) => onEvent.current(JSON.parse(e.data))
    let dropped = false
    source.onerror = () => void (dropped = true)
    source.onopen = () => {
      if (!dropped) return
      dropped = false
      catchUp.current()
    }
    return () => source.close()
  }, [])
  useEffect(() => {
    if (ready) waiting.current.splice(0).forEach((event) => onEvent.current(event))
  }, [ready])
}

export type UseServerEventsScope = {
  writeTo: ReturnType<typeof useCompose>['writeTo']
  openLink: (url: string) => void
  replyFromNotification: ReturnType<typeof useCompose>['replyFromNotification']
  runCommand: (id: string) => void
  sendLater: ReturnType<typeof useCompose>['sendLater']
  openWindow: ReturnType<typeof useCompose>['openWindow']
  send: ReturnType<typeof useCompose>['send']
  recheckSafety: () => void
  openMail: (messageId: string, accountId?: string, split?: string) => void
  calendar: Pick<ReturnType<typeof useCalendar>, 'refreshCalendars' | 'showEvent'>
  tasks: Pick<ReturnType<typeof useTasks>, 'refreshTasks' | 'showTask' | 'showMode'>
  inboxFor: (accountId?: string) => View
  people: Pick<ReturnType<typeof usePeople>, 'peopleChanged' | 'addressBooksChanged'>
  booking: Pick<ReturnType<typeof useBooking>, 'refreshBooking'>
}
