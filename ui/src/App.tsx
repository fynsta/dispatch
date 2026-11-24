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
import { ToastProvider } from './app/toast'
import { ScreenProvider, useScreen, useShared } from './app/screen'
import type { Undo } from './app/shared'
import { useView, ViewProvider } from './app/view'
import { shortcut } from './app/shortcuts'
import { useFound } from './search/useFound'
import { useHandoff } from './app/useHandoff'
import { useOpenedOut } from './app/useOpenedOut'
import { providerOf } from '../../server/mail/providers.ts'
import { useRoom } from './app/useRoom'
import { useSidebar } from './app/useSidebar'
import { useHistory } from './app/useHistory'
import { useResults } from './search/useResults'
import { useLive } from './search/useLive'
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
    accounts, refreshAccounts, folders, refreshFolders, nameOf, roleOf, bodies, conversations, settings,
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
    bodies.forgetSafety()
    setSafetyVersion((n) => n + 1)
  }
  const hovered = useRef<Thread | null>(null)
  const reader = useRef<ReaderControl | null>(null)
  const images = useImages(settings.images === 'always', settings.imagesFrom ?? [], data.ownAddresses, trust)

  const lists = useLists()
  const list = lists[listOf(section)]
  const {
    setSelectedId, reading, setReading, startAt, setStartAt, checked, all, threads, sizes, index, openThread, openConversation,
    current, listBeside, load,
  } = list
  const appearance = settings.appearance ?? {}
  const openedOut = useOpenedOut({
    on: appearance.listing === 'messages',
    threads,
    selected: current,
    many: (t) => Math.max(sizes[sizeKey(t)] ?? 0, t.messages.length) > 1,
  })

  const calendar = useCalendar()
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
  const writingAccount = () => mailAccountOf(view) ?? accounts?.[0]?.id

  const nav = useNavigation({ together, calendar, sections, besideList })
  const { searching, searchFor, cycleInbox, inboxFor, openAlone, openMail } = nav
  const tasks = useTasks({ openMail })

  const composer = useCompose({ images, writingAccount })
  const {
    composing, closed, shownConversation, refreshTemplates, editDraft, showDraft, openWindow, writeTo, replyFromNotification,
    send, sendLater, editScheduled,
  } = composer
  const { arrived, lone, openLink } = useLinks({ composer, calendar, tasks, nav })

  const files = useMailFiles({ reader, images })
  const { look, importFolder, pickImport, exportFolder } = files

  const listThread = !openThread && !elsewhere && !inContacts && !besideList && threads[index] && !isFeed(threads[index]) ? threads[index] : null
  const searchedElsewhere = searching && !inFeeds && !inContacts ? search : ''
  // What the field holds while it differs from the search shown, which the field's suggestions find as it is typed.
  const typed = !inFeeds && looking.searchText?.trim() !== search ? (looking.searchText?.trim() ?? '') : ''
  const people = usePeople({
    inContacts,
    everyoneWanted: peopleOn && Boolean(searchedElsewhere || typed),
    elsewhere,
    listThread,
    dayShown,
    roomForPerson: space.roomForPerson,
    writingAccount,
    write: (accountId, to) => showDraft({ draft: { ...composer.newDraft(accountId), to } }),
    searchFor,
    showView: () => setView({}),
    showPeople: () => showSection('people'),
    openAlone,
    look,
    trust,
  })

  useHandoff(desktop.handoff ? shownConversation : undefined)

  useEffect(() => focusBack(), [])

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
      if (!search) load('merge')
    }, 60_000)
    return () => clearInterval(timer)
  }, [search, load, refreshUnread, refreshScheduled])

  useServerEvents({
    writeTo, openLink, replyFromNotification, runCommand, sendLater, openWindow, send,
    recheckSafety, openMail, calendar, tasks, inboxFor, people, booking,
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

  function open(i: number, messageId?: string) {
    const thread = threads[i]
    if (!thread) return
    if (messageId && openThread?.id === thread.id) return void reader.current?.show(messageId)
    setStartAt(messageId ? { thread: thread.id, message: messageId } : undefined)
    setSelectedId(thread.latest.id)
    if (thread.latest.draft || roleOf(thread.accountId, thread.folder) === 'drafts') return editDraft(thread.latest)
    setReading(true)
  }

  function removeInvite(invite: Invite) {
    if (!invite.event) return
    const thread = openThread
    const done = thread && doable(thread)
    calendar.dialogs.actions.remove({ id: invite.event, summary: invite.summary, repeats: invite.repeats }, { now: true, then: done ? () => markDone([thread]) : undefined })
  }

  function answeredInvite() {
    const thread = openThread
    if (thread?.messages.length === 1 && doable(thread)) markDone([thread])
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
  const history = useHistory()

  const feedOps = feedActions({ ...shared, folders, refreshFolders, refreshUnread, sidebar: side.sidebar, saveSidebar: side.saveSidebar, view, inFeeds, setView, show, load, bodies })

  const triage = useTriage({
    open,
    taskFrom: tasks.tasksOn ? (thread, markDone) => void tasks.taskFrom(thread, markDone) : undefined,
    unfollow: feedOps.confirmUnfollow,
  })
  const { markDone, doable, isGmail } = triage

  const answering = () => (openThread ? reader.current?.answering() : undefined)

  function sendAndDone(draft: Draft, saved: Promise<Saved | undefined>, thread: Thread) {
    closed()
    let done: Undo | undefined
    markDone([threads.find((t) => t.id === thread.id) ?? thread], (undo) => (done = undo))
    send(draft, (draft, error) => (done?.run(), showDraft({ draft, error })), saved)
  }

  async function refresh() {
    if (inFeeds) await call('POST /api/feeds/refresh', { path: view.folder || 'INBOX' }).catch((e) => notify(e.message))
    load(reading ? 'merge' : 'replace')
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

  const windows = windowLinks({ ...shared, view, search, current, section, sections })
  const outboxOps = outboxActions({ ...shared, outbox, scheduled, reminders: data.reminders, refreshOutbox, refreshScheduled, editScheduled, reload: () => load('merge') })

  const folderOps = folderActions({ ...shared, folders, refreshFolders, makeFolder: data.makeFolder, refreshSettings: data.refreshSettings, view, setView, show, load, importFolder, pickImport, exportFolder })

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
  const typedFound = useFound({ ...findIn, searched: typed, delay: 250 })
  /** Opens an entry in its own section; a conversation on its own. */
  const openEntry = (e: Entry) =>
    e.kind === 'mail' ? nav.openAlone(e.thread.latest) : e.kind === 'event' ? nav.openEvent(e.event) : e.kind === 'task' ? tasks.showTask(e.task.id) : people.showPerson(e.person.address, e.person)
  const results = useResults({ list: lists.mail, found, search: searchedElsewhere, order: settings.searchOrder ?? 'best', onOpen: openEntry })
  const typedEntries = useLive({ typed, found: typedFound, scope: looking.scope, order: settings.searchOrder ?? 'best' })
  const typedResults = { entries: typedEntries, describing: { now: new Date(), lists: tasks.taskData?.lists ?? [], accounts: accounts ?? [], isOwn: data.isOwn }, onOpen: openEntry }

  const folderOfView = view.folder ? folderAt(folders, view) : undefined
  const title = listTitle({ searching, inContacts, inFeeds, folder: folderOfView, role: view.role, split: splitShown?.name })
  const subtitle = searching ? t('“{search}”', { search }) : (accounts?.length ?? 0) > 1 && view.account ? nameOf(view.account) : view.role ? t('All accounts') : ''
  const placeShown = elsewhere || (inFeeds && !folderOfView && !searching) ? '' : searching ? subtitle : title
  const picked = openThread ? 0 : all ? all.length : threads.filter((t) => checked.has(t.id)).length
  const mailOnly = !elsewhere && (openThread ? !isFeed(openThread) : !inFeeds && !inContacts)
  const labelling = mailOnly && (openThread ? isGmail(openThread.accountId) : view.account ? isGmail(view.account) : Boolean(accounts?.some((a) => providerOf(a).labels)))
  const openConversationLength = openThread ? (openConversation ?? openThread.messages).length : 0
  const feedOfView = inFeeds && folderOfView && !folderOfView.role ? folderOfView : undefined

  const kb = (id: string) => {
    const keys = k(id)
    return keys ? <Kbd key={id} keys={keys} /> : ''
  }

  const tour = useTour({
    calendars: calendar.calendars.filter((c) => c.writable && !c.hidden).length,
    contacts: people.contacts?.length ?? null,
    search,
    searches: searches.length,
  })

  const scope: AppScope = {
    // With an event, task or person selected among a search's results, what acts on conversations has none.
    data, screen, looking, list: results.chosen ? { ...list, current: undefined, targets: () => [] } : list, composer, triage, files, saved, nav, windows, outboxOps, settingsOps, calendar, tasks,
    people, booking, extensions, feedOps, folderOps, tour, fileDrop, space, side, history, results, typedResults,
    accounts: accounts ?? [], accountsOf, answering, arrived, besideList, dictating,
    elsewhere, folderOfView, feedOfView, feedIcons, inContacts, inFeeds, kb,
    labelling, lone, mailOnly,
    open, openedOut, openConversationLength, openMail, pane, peopleOn, picked, reader, refresh,
    removeInvite, answeredInvite, safetyVersion, section, sections, sendAndDone,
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
