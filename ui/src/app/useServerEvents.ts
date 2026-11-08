import { useEffect, useRef } from 'react'
import type { ServerEvent as Event } from '../../../server/events.js'
import { events } from '../api'
import { t } from '../i18n'
import { shown } from '../keys'
import type { View } from '../mail/Sidebar'
import { askGroupAddressesAgain } from '../people/groups'
import { useData } from './data'
import { useList, useLists } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import { useBooking } from './useBooking'
import { useCalendar } from './useCalendar'
import { useCompose } from './useCompose'
import { listKey } from './useMailList'
import { usePeople } from './usePeople'
import { useTasks } from './useTasks'
import type { Draft } from '../../../server/api/compose.js'

/** An event from /api/events, with `Draft` as the window's own draft type. */
export type ServerEvent = Event<Draft>

/** Handles server events. Links, replies and commands from the Mac app are queued until accounts, settings and folders have loaded. */
export function useServerEvents(scope: UseServerEventsScope) {
  const {
    writeTo, openLink, replyFromNotification, runCommand, sendLater, openWindow, send,
    recheckSafety, openMail, show, calendar, tasks, inboxFor, people, booking,
  } = scope
  const lists = useLists()
  const { load, reading, setConversationAsked } = useList()
  const { viewRole, search } = useView()
  const { accounts, settingsLoaded, foldersLoaded, setDesktop, notify, bodies, conversations, refreshUnread, refreshScheduled, refreshOutbox, refreshAccounts, refreshFolders, refreshMuted } = useData()
  const { setOverlay } = useScreen()
  // Events from the Mac app wait until there are accounts to write from, with their signatures and folders.
  const waiting = useRef<ServerEvent[]>([])
  const ready = Boolean(accounts?.length) && settingsLoaded && foldersLoaded
  const onEvent = useRef<(event: ServerEvent) => void>(() => {})
  const draftsChanged = () => {
    refreshUnread()
    if (viewRole === 'drafts') load()
  }
  const mailChanged = () => {
    refreshUnread()
    // New mail may reveal a group it came through.
    askGroupAddressesAgain()
    conversations.forget()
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
    if (fromTheMac(event) && !ready) return void waiting.current.push(event)
    switch (event.type) {
      case 'mailto':
        return writeTo(event.url)
      case 'link':
        return openLink(event.url)
      case 'reply':
        return replyFromNotification(event.item, event.text)
      case 'command':
        return runCommand(event.id)
      case 'send':
        // If the send is undone or fails, the draft reopens in a window of its own.
        if (event.at) sendLater(event.draft, new Date(event.at), openWindow)
        else send(event.draft, openWindow)
        return
      case 'drafts':
        return draftsChanged()
      case 'update':
        setDesktop((d) => ({ ...d, updates: event.update }))
        if (event.update.status === 'ready') notify(shown(t('Dispatch {version} is ready: ⌘K → Restart to update, or it installs when you quit.', { version: event.update.next ?? '' })), false, 8000)
        else if (event.update.status === 'current') notify(t('Dispatch is up to date.'))
        else if (event.update.status === 'error') notify(t('Could not look for a new version: {error}', { error: event.update.error ?? '' }), false, 6000)
        return
      case 'link-safety':
        return recheckSafety()
      case 'mail':
        return mailChanged()
      case 'open': {
        // A notification was clicked: find its message by ID (like a dispatch: link does) in its account's inbox or the
        // split it went to, whatever list is shown and in whatever order.
        setOverlay(null)
        lists.mail.setReading(false)
        const accountId = event.accountId ?? event.id.split(':')[0]
        if (event.messageId) return openMail(event.messageId, accountId, event.split)
        const where = inboxFor(accountId)
        lists.mail.pendingOpen.current = { id: event.id, where: listKey(where, '') }
        return show(where)
      }
      case 'calendar':
        bodies.forgetCalendared()
        return calendar.refreshCalendars(event.renamed)
      case 'tasks':
        return tasks.refreshTasks(event.renamed)
      case 'address-books':
        return people.addressBooksChanged()
      case 'people':
        return people.peopleChanged()
      case 'task':
        setOverlay(null)
        if (event.id) tasks.showTask(event.id)
        else tasks.showMode('today')
        return
      case 'event':
        // A reminder was clicked: show its event in the calendar.
        return calendar.showEvent(new Date(event.start), event.id)
      case 'scheduled':
        return refreshScheduled()
      case 'kept':
        refreshScheduled()
        return draftsChanged()
      case 'outbox':
        return refreshOutbox()
      case 'folders':
        return void refreshFolders().catch(() => {})
      case 'accounts':
        return refreshAccounts()
      case 'notice':
        return notify(event.text, false, 6000)
      case 'server':
        return booking.refreshBooking()
      case 'demo-window':
        return
      default:
        return event satisfies never
    }
  }
  useEffect(() => {
    const source = events()
    source.onmessage = (e) => void onEvent.current(JSON.parse(e.data))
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

/** Links, replies, commands and sends from the Mac app, which wait until the window can act on them. */
const fromTheMac = (event: ServerEvent) => event.type === 'mailto' || event.type === 'link' || event.type === 'reply' || event.type === 'command' || event.type === 'send'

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
  /** Shows a view, ending its list's search. */
  show: (view: View) => void
  calendar: Pick<ReturnType<typeof useCalendar>, 'refreshCalendars' | 'showEvent'>
  tasks: Pick<ReturnType<typeof useTasks>, 'refreshTasks' | 'showTask' | 'showMode'>
  inboxFor: (accountId?: string) => View
  people: Pick<ReturnType<typeof usePeople>, 'peopleChanged' | 'addressBooksChanged'>
  booking: Pick<ReturnType<typeof useBooking>, 'refreshBooking'>
}
