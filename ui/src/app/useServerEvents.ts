import { useEffect, useRef } from 'react'
import * as v from 'valibot'
import { ServerEvent } from '../../../server/events.ts'
import { events } from '../api'
import { fileOf } from '../files'
import { t } from '../i18n'
import { shown } from '../keys'
import { askGroupAddressesAgain } from '../people/groups'
import { useData } from './data'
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
  const { accounts, settingsLoaded, foldersLoaded, setDesktop, notify, bodies, conversations, refreshUnread, refreshScheduled, refreshOutbox, refreshAccounts, refreshFolders, refreshMuted, refreshSettings } = useData()
  const { setOverlay } = useScreen()
  const waiting = useRef<ServerEvent[]>([])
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
        setDesktop((d) => ({ ...d, updates: event.update }))
        if (event.update.status === 'ready') notify(shown(t('Dispatch {version} is ready: ⌘K → Restart to update, or it installs when you quit.', { version: event.update.next ?? '' })), false, 8 * SECOND_MS)
        else if (event.update.status === 'current') notify(t('Dispatch is up to date.'))
        else if (event.update.status === 'error') notify(t('Couldn’t look for a new version: {error}', { error: event.update.error ?? '' }), false, 6 * SECOND_MS)
        return
      case 'link-safety':
        return recheckSafety()
      case 'mail':
        mailArrived()
        people.mailChanged()
        return mailChanged()
      case 'open': {
        setOverlay(null)
        lists.mail.setReading(false)
        const accountId = event.accountId ?? accountOfListed(event.id)
        if (event.messageId) return openMail(event.messageId, accountId, event.split)
        const where = inboxFor(accountId)
        lists.mail.pendingOpen.current = { id: event.id, where: listKey(where, '') }
        return show(where)
      }
      case 'calendar':
        bodies.outdateCalendared()
        return calendar.refreshCalendars(event.renamed)
      case 'plan':
        return void refreshSettings('planCalendar', 'planBatches').catch(() => {})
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
      case 'folders':
        return void refreshFolders().catch(() => {})
      case 'accounts':
        return refreshAccounts()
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
  calendar: Pick<ReturnType<typeof useCalendar>, 'refreshCalendars' | 'showEvent' | 'importEvents'>
  tasks: Pick<ReturnType<typeof useTasks>, 'refreshTasks' | 'showTask' | 'showMode'>
  inboxFor: (accountId?: string) => View
  people: Pick<ReturnType<typeof usePeople>, 'peopleChanged' | 'addressBooksChanged' | 'mailChanged'>
  booking: Pick<ReturnType<typeof useBooking>, 'refreshBooking'>
}
