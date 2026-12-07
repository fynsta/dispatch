import { useEffect, useMemo, useRef, useState } from 'react'
import { Accounts } from './settings/Accounts'
import { t } from './i18n'
import { call, focusedWindow } from './api'
import { FEEDS } from '../../server/mail/listed.ts'
import { isFeed } from './mail/threadFacts'
import { folderAt } from './mail/folders'
import { focusBack } from './focusBack'
import type { ReaderControl } from './mail/Reader'
import { useImages } from './mail/reading'
import { Kbd } from './components/Kbd'
import { sizeKey, subjectOf, type Thread } from './mail/threads'
import { feedActions } from './app/feeds'
import { folderActions } from './app/folders'
import { outboxActions } from './app/outbox'
import { runPressed } from './app/actions'
import { appCommands } from './app/commands'
import { DataProvider, useData } from './app/data'
import { failed, ToastProvider } from './app/toast'
import { ScreenProvider, useScreen, useShared, type Undo } from './app/screen'
import { useView, ViewProvider } from './app/view'
import { shortcut } from './app/shortcuts'
import { useFound } from './search/useFound'
import { useHandoff, useListShown } from './app/frontWindow'
import { useOpenedOut } from './app/useOpenedOut'
import { useRoom } from './app/useRoom'
import { useSidebar } from './app/useSidebar'
import { useHistory } from './app/useHistory'
import { useResults } from './search/useResults'
import { useFoundWhileTyping } from './search/useFoundWhileTyping'
import type { Entry } from './list/entries'
import { useBooking } from './app/useBooking'
import { useExtensions } from './extensions/useExtensions'
import { useCalendar } from './app/useCalendar'
import { useCompose } from './app/useCompose'
import { useMailFiles } from './app/useMailFiles'
import { ListProvider, useLists } from './app/listing'
import { usePeople } from './app/usePeople'
import { useSearches } from './app/useSearches'
import { useTasks } from './app/useTasks'
import { useTriage } from './app/useTriage'
import { windowLinks } from './app/windows'
import { listOf, listTitle, mailAccountOf, sectionsOn, windowTitle } from './app/sections'
import { sectionOn } from '../../server/sections.ts'
import { AppOverlays } from './app/overlays'
import { AppLayout } from './app/layout'
import type { AppScope } from './app/scope'
import { useSettingsActions } from './app/settings'
import { useNavigation } from './app/useNavigation'
import { useLinks } from './app/useLinks'
import { useServerEvents } from './app/useServerEvents'
import { useKeyboard } from './app/useKeyboard'
import { MailList } from './app/list'
import type { Draft, Saved } from '../../server/api/compose.js'
import type { Invite } from '../../server/api/calendar.js'
import { useFileDrop } from './app/useFileDrop'
import { useTour } from './app/useTour'

export function App() {
  return (
    <ToastProvider>
      <DataProvider>
        <ScreenProvider>
          <ViewProvider>
            <ListProvider>
              <Main />
            </ListProvider>
          </ViewProvider>
        </ScreenProvider>
      </DataProvider>
    </ToastProvider>
  )
}

function Main() {
  const data = useData()
  const screen = useScreen()
  const looking = useView()
  const {
    accounts, defaultSendingAccount, refreshAccounts, folders, refreshFolders, nameOf, roleOf, bodies, conversations, settings,
    saveSettings, k, desktop, refreshUnread, scheduled, refreshScheduled, outbox, refreshOutbox, notify,
  } = data
  const { setOverlay } = screen
  const { section, inFeeds, inContacts, view, setView, show, showSection, search } = looking
  const shared = useShared()
  const pane = settings.appearance?.readingPane ?? 'off'
  const listKept = pane !== 'off'
  const room = useRoom({ pane, settings, saveSettings })
  const [safetyVersion, setSafetyVersion] = useState(0)
  const recheckSafety = () => {
    bodies.outdateSafety()
    setSafetyVersion((n) => n + 1)
  }
  const [mailVersion, setMailVersion] = useState(0)
  const mailArrived = () => {
    bodies.outdateCalendared()
    setMailVersion((n) => n + 1)
  }
  const hovered = useRef<Thread | null>(null)
  const reader = useRef<ReaderControl | null>(null)
  const images = useImages(settings.images === 'always', settings.imagesFrom ?? [], data.ownAddresses, trust)

  const lists = useLists()
  const list = lists[listOf(section)]
  const {
    selectThread, reading, setReading, startAt, setStartAt, checked, all, threads, sizes, index, openThread, openConversation,
    current, listBeside, reload, refresh: refreshList,
  } = list
  const appearance = settings.appearance ?? {}
  const openedOut = useOpenedOut({
    on: appearance.listing === 'messages',
    threads,
    selected: current,
    many: (t) => Math.max(sizes[sizeKey(t)] ?? 0, t.messages.length) > 1,
  })

  const calendar = useCalendar()
  const history = useHistory({ calendar: () => calendar.calendarView.current?.today() })
  const booking = useBooking()
  const extensions = useExtensions({ settings, saveSettings, notify, remember: screen.remember, keymap: data.keymap })
  const { dayShown } = calendar
  const accountsOf = (ids: string[]) => (accounts ?? []).filter((a) => ids.includes(a.id))
  const feedIcons = useMemo(() => new Map((folders[FEEDS] ?? []).filter((f) => !f.role).map((f) => [f.path, f.icon])), [folders])
  const elsewhere = section === 'calendar' || section === 'tasks'
  const besideList = listKept && room.paneFits && !elsewhere && !inContacts && !focusedWindow
  listBeside.current = besideList
  const space = { ...room, ...room.panels({ besideList, inContacts, dayShown: Boolean(dayShown) }) }
  const dictating = Boolean(settings.voice?.on && settings.voice.needs !== 'helper')
  const peopleOn = sectionOn(settings, 'people')
  const sections = sectionsOn(settings)
  const together = (accounts?.length ?? 0) > 1 && settings.appearance?.allAccounts !== false
  const writingAccount = () => mailAccountOf(view) ?? defaultSendingAccount

  const nav = useNavigation({ together, sections, besideList, openSection: history.openSection })
  const { searching, searchFor, cycleInbox, inboxFor, openAlone, openMail } = nav
  const tasks = useTasks({ openMail })

  const composer = useCompose({ images, writingAccount })
  const {
    composing, closed, shownConversation, refreshTemplates, editDraft, showDraft, openWindow, writeTo, replyFromNotification,
    send, sendLater, editScheduled,
  } = composer
  const { arrived, lone, openLink } = useLinks({ composer, calendar, tasks, nav, writingAccount })

  const files = useMailFiles({ reader, images })
  const { look, folderShown, pickImport, exportFolder } = files

  const listThread = !openThread && !elsewhere && !inContacts && !besideList && threads[index] && !isFeed(threads[index]) ? threads[index] : null
  const searchedElsewhere = searching && !inFeeds && !inContacts ? search : ''
  const typed = !inFeeds && looking.searchText?.trim() !== search ? (looking.searchText?.trim() ?? '') : ''
  const people = usePeople({
    inContacts,
    everyoneWanted: peopleOn && Boolean(searchedElsewhere || typed),
    elsewhere,
    listThread,
    previewedPerson: besideList && list.selected?.kind === 'person' ? list.selected.person : null,
    dayShown,
    roomForPerson: space.roomForPerson,
    writingAccount,
    write: composer.writeFrom,
    searchFor,
    showView: () => setView({}),
    showPeople: () => showSection('people'),
    openAlone,
    look,
    trust,
  })

  useHandoff(desktop.handoff ? shownConversation : undefined)
  useListShown(section === 'mail' ? { ...view, ...(search && { q: search }) } : null)

  useEffect(focusBack, [])

  useEffect(() => {
    refreshTemplates()
  }, [])

  useEffect(() => {
    const account = mailAccountOf(view)
    if (account && accounts && !accounts.some((a) => a.id === account)) setView({})
    else if (!view.account && !together && accounts && accounts.length > 1) setView({ account: accounts[0].id })
  }, [accounts, view.account, together])

  useEffect(() => {
    const list = folders[FEEDS]
    if (inFeeds && list && view.folder && !list.some((f) => f.path === view.folder)) setView({ account: FEEDS })
  }, [folders, view])

  useEffect(() => {
    const timer = setInterval(() => {
      refreshUnread()
      refreshScheduled()
      if (!search) refreshList()
    }, 60_000)
    return () => clearInterval(timer)
  }, [search, refreshList, refreshUnread, refreshScheduled])

  useServerEvents({
    writeTo, openLink, replyFromNotification, runCommand, sendLater, openWindow, send,
    recheckSafety, mailArrived, openMail, calendar, tasks, inboxFor, people, booking,
  })

  useEffect(() => {
    if (!focusedWindow || !arrived) return
    document.title = lone ? subjectOf(openThread?.subject) : windowTitle(section, placeShown)
  })

  function fetchAhead() {
    const near = [hovered.current, threads[index], threads[index + 1], threads[index - 1], ...threads.slice(0, 5)].filter((t): t is Thread => Boolean(t))
    conversations.ahead(near)
    bodies.ahead(near.flatMap((t) => (t.latest.draft ? [] : t.messages.filter((m) => !m.seen || m === t.latest))))
  }
  useEffect(fetchAhead, [threads, index, bodies])

  const mailSelected = list.selected?.kind === 'mail'
  useEffect(() => {
    if (besideList && mailSelected && !reading) setReading(true)
  }, [besideList, mailSelected, reading])

  function open(i: number, messageId?: string) {
    const thread = threads[i]
    if (!thread) return
    if (messageId && openThread?.id === thread.id) return void reader.current?.show(messageId)
    setStartAt(messageId ? { thread: thread.id, message: messageId } : undefined)
    selectThread(thread)
    if (thread.latest.draft || roleOf(thread.accountId, thread.folder) === 'drafts') return editDraft(thread.latest)
    setReading(true)
  }

  function removeInvite(invite: Invite) {
    if (!invite.event) return
    const thread = openThread
    const done = thread && canMarkDone(thread)
    calendar.dialogs.actions.remove({ id: invite.event, summary: invite.summary, repeats: Boolean(invite.repeat) }, { now: true, then: done ? () => markDone([thread]) : undefined })
  }

  function answeredInvite() {
    const thread = openThread
    if (thread?.messages.length === 1 && canMarkDone(thread)) markDone([thread])
  }

  function showOriginal() {
    const m = (openThread && reader.current?.focused()) || current?.latest
    if (m) setOverlay({ name: 'source', summary: m })
  }

  const fileDrop = useFileDrop({ writingAccount, files, composer })

  function runCommand(id: string) {
    if (id === 'palette') return void runShortcut(id)
    if (composing) return
    setOverlay(null)
    if (!runPressed(id, scope)) appCommands(scope).find((c) => c.id === id)?.run()
  }

  const settingsOps = useSettingsActions({ recheckSafety })

  const side = useSidebar({ alone: focusedWindow, absent: lone || !arrived })

  const feedOps = feedActions({ ...shared, folders, refreshFolders, refreshUnread, refreshSettings: data.refreshSettings, view, inFeeds, setView, show, reload, bodies })

  const triage = useTriage({
    open,
    taskFrom: tasks.tasksOn ? (thread, markDone) => void tasks.taskFrom(thread, markDone) : undefined,
    unfollow: feedOps.confirmUnfollow,
  })
  const { markDone, canMarkDone, hasLabels } = triage

  const answering = () => (openThread ? reader.current?.answering() : undefined)

  function sendAndDone(draft: Draft, saved: Promise<Saved | undefined>, thread: Thread) {
    closed()
    let done: Undo | undefined
    markDone([threads.find((t) => t.id === thread.id) ?? thread], (undo) => (done = undo))
    send(draft, (draft, error) => (done?.run(), showDraft({ draft, error })), saved)
  }

  async function refresh() {
    if (inFeeds) await call('POST /api/refresh', { accountId: FEEDS, folder: view.folder || 'INBOX' }).catch(failed(notify))
    ;(reading ? refreshList : reload)()
    refreshUnread()
    if (inFeeds) refreshFolders().catch(() => {})
  }

  function trust(address: string) {
    data.addToSetting('imagesFrom', address)
    notify(t('Images from {sender} will show', { sender: address.replace(/^@/, '') }))
  }

  const saved = useSearches({ searchFor, markDone })
  const { searches, splitShown } = saved

  const runShortcut = (id: string): boolean => shortcut(id, scope)

  const windows = windowLinks({ ...shared, view, search, current, section, sections, opensWindows: Boolean(desktop.windows) })
  const outboxOps = outboxActions({ ...shared, outbox, scheduled, reminders: data.reminders, refreshOutbox, refreshScheduled, editScheduled, reload: refreshList })

  const folderOps = folderActions({
    ...shared, folders, refreshFolders, makeFolder: data.makeFolder, refreshSettings: data.refreshSettings, section, view, search, setView, show, reload, refresh,
    folderShown, pickImport, exportFolder,
  })

  useKeyboard({ runShortcut, besideList, composing, cycleInbox, calendar, tasks, people })

  const findIn = {
    calendarOn: calendar.calendarOn,
    calendarVersion: calendar.calendarVersion,
    tasksOn: tasks.tasksOn,
    tasks: tasks.taskData?.tasks,
    lists: tasks.taskData?.lists,
    peopleOn,
    everyone: people.everyone,
    directories: people.directories,
  }
  const found = useFound({ ...findIn, searched: searchedElsewhere })
  const openEntry = (e: Entry) =>
    e.kind === 'mail' ? nav.openAlone(e.thread.latest) : e.kind === 'event' ? calendar.showEvent(e.event) : e.kind === 'task' ? tasks.showTask(e.task.id) : people.showPerson(e.person.address, e.person)
  const results = useResults({ list: lists.mail, found, search: searchedElsewhere })
  const typedEntries = useFoundWhileTyping({ typed, findIn, scope: looking.scope, order: settings.searchOrder ?? 'best' })
  const foundWhileTyping = { entries: typedEntries, context: { lists: tasks.taskData?.lists ?? [], accounts: accounts ?? [], isOwn: data.isOwn }, onOpen: openEntry }

  const folderOfView = view.folder ? folderAt(folders, view) : undefined
  const title = listTitle({ searching, inContacts, inFeeds, folder: folderOfView, label: view.label, role: view.role, split: splitShown?.name })
  const subtitle = searching ? t('“{search}”', { search }) : (accounts?.length ?? 0) > 1 && view.account ? nameOf(view.account) : view.role ? t('All accounts') : ''
  const placeShown = elsewhere || (inFeeds && !folderOfView && !searching) ? '' : searching ? subtitle : title
  const picked = openThread ? 0 : all ? all.length : checked.size
  const mailOnly = !elsewhere && (openThread ? !isFeed(openThread) : !inFeeds && !inContacts)
  const labelling = mailOnly && (openThread ? hasLabels(openThread.accountId) : view.account ? hasLabels(view.account) : Boolean(accounts?.some((a) => hasLabels(a.id))))
  const openConversationLength = openThread ? (openConversation ?? openThread.messages).length : 0

  const kb = (id: string) => {
    const keys = k(id)
    return keys ? <Kbd key={id} keys={keys} /> : ''
  }

  const tour = useTour({
    calendars: calendar.calendars.filter((c) => c.writable && !c.hidden).length,
    contacts: people.contacts?.length ?? null,
    search,
    searches: searches.length,
    listing: list.loading,
  })

  const scope: AppScope = {
    data, screen, looking, list, openEntry, composer, triage, files, saved, nav, windows, outboxOps, settingsOps, calendar, tasks,
    people, booking, extensions, feedOps, folderOps, tour, fileDrop, space, side, history, results, foundWhileTyping,
    accounts: accounts ?? [], accountsOf, answering, arrived, besideList, dictating,
    elsewhere, folderOfView, feedIcons, inContacts, inFeeds, kb,
    labelling, lone, mailOnly,
    open, openedOut, openConversationLength, openMail, pane, peopleOn, picked, reader, refresh,
    removeInvite, answeredInvite, safetyVersion, recheckSafety, mailVersion, section, sections, sendAndDone,
    showOriginal, startAt, subtitle, title, together, images,
  }

  if (!accounts) return <div className="app"><div className="empty app-loading"><span className="spinner" /></div></div>
  if (!accounts.length)
    return (
      <div className="app">
        <div className="scrim welcome">
          <div className="sheet">
            <Accounts accounts={[]} onChanged={() => (tour.setTouring('window'), refreshAccounts())} />
          </div>
        </div>
      </div>
    )

  const messageList = <MailList {...scope} hovered={hovered} fetchAhead={fetchAhead} />
  return <AppLayout {...scope} runShortcut={runShortcut} messageList={messageList} overlays={<AppOverlays {...scope} commands={() => appCommands(scope)} />} />
}
