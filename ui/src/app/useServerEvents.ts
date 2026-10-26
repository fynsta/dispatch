import type * as React from 'react'
import { useEffect, useRef } from 'react'
import { events, type Account, type Draft, type itemOf, type Updates } from '../api'
import { t } from '../i18n'
import { shown } from '../keys'
import type { Bodies } from '../mail/bodies'
import type { View } from '../mail/Sidebar'
import { askGroupAddressesAgain } from '../people/groups'
import type { Desktop, Overlay } from './shared'
import { useBooking } from './useBooking'
import { useCalendar } from './useCalendar'
import { useCompose } from './useCompose'
import { listKey, useMailList } from './useMailList'
import { usePeople } from './usePeople'
import { useTasks } from './useTasks'

/** What the server tells the window, on /api/events. */
export type ServerEvent =
  | { type: 'link-safety' }
  | { type: 'mail'; accountId: string }
  // A notification clicked: its message, and the split of the inbox it went to, if any.
  | { type: 'open'; id: string; accountId?: string; messageId?: string | null; split?: string }
  | { type: 'scheduled' }
  | { type: 'outbox' }
  // An account's folders changed: made, renamed, deleted or colored, here or in another window.
  | { type: 'folders'; accountId: string }
  // An account changed by itself, as a shared mailbox when sending from it was refused.
  | { type: 'accounts' }
  | { type: 'notice'; text: string }
  // The Dispatch server answered, or didn't, as this Mac handed it what changed: booking may have come or gone.
  | { type: 'server' }
  | { type: 'update'; update: Updates }
  // `renamed`: the IDs events made had while their server made them, and those they have now.
  | { type: 'calendar'; renamed?: Record<string, string> }
  | { type: 'address-books' }
  // Someone blocked or unblocked, saved to contacts or put in a group, or the server refused one of these.
  | { type: 'people' }
  // `renamed`: the IDs tasks made had while their server made them, and those they have now.
  | { type: 'tasks'; renamed?: Record<string, string> }
  // A task's notification clicked: that task in Tasks, or without one, Today.
  | { type: 'task'; id?: string }
  | { type: 'event'; id: string; start: string }
  // From a draft's window of its own: what it sends, now or at `at`, and that it closed with the draft in Drafts.
  | { type: 'send'; draft: Draft; at?: string }
  | { type: 'drafts' }
  // Drafts kept on this Mac changed: one went to Drafts, or could not.
  | { type: 'kept' }
  // From the Mac app: a mail link or dispatch: link opened, a reply typed into a notification, and a command picked in the menu bar.
  | { type: 'mailto'; url: string }
  | { type: 'link'; url: string }
  | { type: 'reply'; item: ReturnType<typeof itemOf>; text: string }
  | { type: 'command'; id: string }

/** What the server tells, done once the window is ready for it: links and replies from the Mac app wait for the accounts. */
export function useServerEvents(scope: UseServerEventsScope) {
  const {
    accounts, settingsLoaded, foldersLoaded, writeTo, openLink, replyFromNotification, runCommand, sendLater,
    openWindow, send, viewRole, load, setDesktop, notify, bodies, setSafetyVersion, refreshUnread, reading,
    setConversationAsked, listKept, search, setOverlay, setReading, openMail, calendar, tasks, inboxFor,
    pendingOpen, setSearch, setSearchText, setView, people, refreshScheduled, refreshOutbox, refreshAccounts,
    refreshFolders, booking
  } = scope
  // What the Mac app asks for waits until there are accounts to write from, their signatures and their folders.
  const waiting = useRef<ServerEvent[]>([])
  const ready = Boolean(accounts?.length) && settingsLoaded && foldersLoaded
  const onEvent = useRef<(event: ServerEvent) => void>(() => {})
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
      // Undone, or not sent, it goes back to a window of its own.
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
      bodies.forgetSafety()
      setSafetyVersion((n) => n + 1)
    } else if (event.type === 'mail') {
      refreshUnread()
      // New mail may show a group it came through.
      askGroupAddressesAgain()
      // The open conversation as the copy has it now: with a message sent from it in Sent, or a draft saved again.
      if (reading) setConversationAsked((n) => n + 1)
      if ((!reading || listKept) && !search) load('merge')
    } else if (event.type === 'open') {
      // A notification was clicked: its message, found by itself, as a dispatch: link finds one, over its account's inbox
      // or the split it went to, whatever list shows and in whichever order.
      setOverlay(null)
      setReading(false)
      const accountId = event.accountId ?? event.id.split(':')[0]
      if (event.messageId) return openMail(event.messageId, accountId, event.split)
      calendar.close()
      tasks.close()
      const where = inboxFor(accountId)
      pendingOpen.current = { id: event.id, where: listKey(where, '') }
      setSearch('')
      setSearchText(null)
      setView(where)
    } else if (event.type === 'calendar') {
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
      // A reminder was clicked: its event, in the calendar.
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
    return () => source.close()
  }, [])
  useEffect(() => {
    if (ready) waiting.current.splice(0).forEach((event) => onEvent.current(event))
  }, [ready])
}

export type UseServerEventsScope = {
  accounts: Account[] | null
  settingsLoaded: boolean
  foldersLoaded: boolean
  writeTo: ReturnType<typeof useCompose>['writeTo']
  openLink: (url: string) => void
  replyFromNotification: ReturnType<typeof useCompose>['replyFromNotification']
  runCommand: (id: string) => void
  sendLater: ReturnType<typeof useCompose>['sendLater']
  openWindow: ReturnType<typeof useCompose>['openWindow']
  send: ReturnType<typeof useCompose>['send']
  viewRole: string | null
  load: ReturnType<typeof useMailList>['load']
  setDesktop: React.Dispatch<React.SetStateAction<Desktop>>
  notify: (text: string, undo?: boolean, duration?: number) => void
  bodies: Bodies
  setSafetyVersion: React.Dispatch<React.SetStateAction<number>>
  refreshUnread: () => void
  reading: ReturnType<typeof useMailList>['reading']
  setConversationAsked: ReturnType<typeof useMailList>['setConversationAsked']
  listKept: boolean
  search: string
  setOverlay: React.Dispatch<React.SetStateAction<Overlay>>
  setReading: ReturnType<typeof useMailList>['setReading']
  openMail: (messageId: string, accountId?: string, split?: string) => void
  calendar: ReturnType<typeof useCalendar>
  tasks: ReturnType<typeof useTasks>
  inboxFor: (accountId?: string) => View
  pendingOpen: ReturnType<typeof useMailList>['pendingOpen']
  setSearch: React.Dispatch<React.SetStateAction<string>>
  setSearchText: React.Dispatch<React.SetStateAction<string | null>>
  setView: React.Dispatch<React.SetStateAction<View>>
  people: ReturnType<typeof usePeople>
  refreshScheduled: () => void
  refreshOutbox: () => void
  refreshAccounts: () => Promise<void>
  refreshFolders: () => Promise<unknown>
  booking: ReturnType<typeof useBooking>
}
