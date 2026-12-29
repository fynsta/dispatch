import { useEffect, useRef } from 'react'
import * as v from 'valibot'
import { ServerEvent } from '../../../server/events.ts'
import { events, mailtoAsked } from '../api'
import { fileOf } from '../files'
import { t } from '../i18n'
import { keyOrDash } from '../keys'
import { askGroupAddressesAgain } from '../people/groups'
import { useData } from './data'
import { offerNewerPage } from './newerPage'
import { useList, useLists } from './listing'
import { useScreen } from './screen'
import { listKey, useView } from './view'
import type { View } from '../mail/view'
import { useBooking } from './useBooking'
import { useCalendar } from './useCalendar'
import { useCompose } from './useCompose'
import { usePeople } from './usePeople'
import { useTasks } from './useTasks'
import { accountOfListed } from '../../../server/mail/listed.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

export function useServerEvents(scope: UseServerEventsScope) {
  const {
    writeTo, openLink, openFiles, replyFromNotification, runCommand, sendLater, openWindow, send,
    recheckSafety, mailArrived, openMail, calendar, tasks, inboxFor, people, booking,
  } = scope
  const lists = useLists()
  const { reload, refresh, reading, setConversationAsked } = useList()
  const { viewRole, search, show } = useView()
  const { accounts, settingsLoaded, foldersLoaded, desktop, setDesktop, k, notify, offer, bodies, conversations, refreshUnread, refreshScheduled, refreshOutbox, refreshDownloading, refreshAccounts, refreshFolders, refreshMuted, refreshSettings } = useData()
  const { setOverlay } = useScreen()
  const waiting = useRef<ServerEvent[]>(mailtoAsked ? [{ type: 'mailto', url: mailtoAsked }] : [])
  const ready = Boolean(accounts?.length) && settingsLoaded && foldersLoaded
  const onEvent = useRef<(event: ServerEvent) => void>(() => {})
  const draftsChanged = () => {
    refreshUnread()
    if (viewRole === 'drafts') reload()
  }
  const mailChanged = () => {
    refreshUnread()
    askGroupAddressesAgain()
    conversations.outdate()
    if (reading) setConversationAsked((n) => n + 1)
    if (!search) refresh()
  }
  function updateChanged(update: EventOf<'update'>['update']) {
    setDesktop((d) => ({ ...d, updates: update }))
    if (update.status === 'ready') notify(t('Dispatch {version} is ready: {palette} → Restart to update, or it installs when you quit.', { version: update.next ?? '', palette: keyOrDash(k('palette')) }), false, 8 * SECOND_MS)
    else if (update.status === 'current') notify(t('Dispatch is up to date.'))
    else if (update.status === 'error') notify(t('Couldn’t look for a new version: {error}', { error: update.error ?? '' }), false, 6 * SECOND_MS)
  }
  function openNotified({ id, messageId, accountId = accountOfListed(id), split }: EventOf<'open'>) {
    setOverlay(null)
    lists.mail.setReading(false)
    if (messageId) return openMail(messageId, accountId, split)
    const where = inboxFor(accountId)
    lists.mail.pendingOpen.current = { id, where: listKey(where, '') }
    show(where)
  }
  function showInTab({ id, title, body, silent, onScreen, opens }: EventOf<'notification'>) {
    if (globalThis.Notification?.permission !== 'granted' || (onScreen && document.hasFocus())) return
    new Notification(title, { body, tag: id, silent }).onclick = () => {
      window.focus()
      if (opens) onEvent.current(opens)
    }
  }
  const catchUp = useRef(() => {})
  catchUp.current = () => {
    refreshAccounts()
    refreshSettings()
    refreshScheduled()
    refreshOutbox()
    refreshDownloading()
    refreshMuted()
    mailChanged()
    calendar.refreshCalendars()
    tasks.refreshTasks()
    people.peopleChanged()
    booking.refreshBooking()
    if (desktop.tab) offerNewerPage(offer)
  }
  onEvent.current = (event) => {
    if (fromTheDesktop(event) && !ready) return void waiting.current.push(event)
    switch (event.type) {
      case 'mailto':
        return writeTo(event.url)
      case 'link':
        return openLink(event.url)
      case 'files':
        return openFiles(event.files.map(fileOf))
      case 'reply':
        return replyFromNotification(event.item, event.text)
      case 'command':
        return runCommand(event.id)
      case 'send':
        if (event.at) sendLater(event.draft, new Date(event.at), openWindow)
        else send(event.draft, openWindow)
        return
      case 'drafts':
        return draftsChanged()
      case 'update':
        return updateChanged(event.update)
      case 'link-safety':
        return recheckSafety()
      case 'mail':
        mailArrived()
        people.mailChanged()
        return mailChanged()
      case 'open':
        return openNotified(event)
      case 'notification':
        return showInTab(event)
      case 'calendar':
        bodies.outdateCalendared()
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
        return calendar.showEvent(event)
      case 'scheduled':
        return refreshScheduled()
      case 'kept':
        refreshScheduled()
        return draftsChanged()
      case 'outbox':
        return refreshOutbox()
      case 'downloading':
        return refreshDownloading()
      case 'folders':
        return void refreshFolders().catch(() => {})
      case 'accounts':
        return refreshAccounts()
      case 'settings':
        return void refreshSettings()
      case 'notice':
        return notify(event.text, false, 6 * SECOND_MS)
      case 'server':
        return booking.refreshBooking()
      case 'demo-window':
      case 'demo-notification':
        return
      default:
        return event satisfies never
    }
  }
  useEffect(() => {
    const source = events()
    source.onmessage = (e) => void onEvent.current(v.parse(ServerEvent, JSON.parse(e.data)))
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

const fromTheDesktop = (event: ServerEvent) => ['mailto', 'link', 'files', 'reply', 'command', 'send'].includes(event.type)

type EventOf<T extends ServerEvent['type']> = Extract<ServerEvent, { type: T }>

type UseServerEventsScope = {
  writeTo: ReturnType<typeof useCompose>['writeTo']
  openLink: (url: string) => void
  openFiles: (files: File[]) => void
  replyFromNotification: ReturnType<typeof useCompose>['replyFromNotification']
  runCommand: (id: string) => void
  sendLater: ReturnType<typeof useCompose>['sendLater']
  openWindow: ReturnType<typeof useCompose>['openWindow']
  send: ReturnType<typeof useCompose>['send']
  recheckSafety: () => void
  mailArrived: () => void
  openMail: (messageId: string, accountId?: string, split?: string) => void
  calendar: Pick<ReturnType<typeof useCalendar>, 'refreshCalendars' | 'showEvent'>
  tasks: Pick<ReturnType<typeof useTasks>, 'refreshTasks' | 'showTask' | 'showMode'>
  inboxFor: (accountId?: string) => View
  people: Pick<ReturnType<typeof usePeople>, 'peopleChanged' | 'addressBooksChanged' | 'mailChanged'>
  booking: Pick<ReturnType<typeof useBooking>, 'refreshBooking'>
}
