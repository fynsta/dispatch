import {
  CalendarPlus,
  CirclePlus,
  Rss,
  SquarePen,
  UserPlus,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { hueOf } from '../../server/colors.ts'
import { Accounts } from './settings/Accounts'
import { t } from './i18n'
import {
  call,
  CONTACTS,
  events,
  FEEDS,
  type Account,
  type Draft,
  type Invite,
  type Saved,
  type Settings,
  type Summary,
  focusedWindow,
} from './api'
import { carriesFiles } from './compose/Composer'
import { folderName, roleName } from './mail/folders'
import { parseLink, resolveLink } from './links'
import { focusBack } from './focusBack'
import { named, type Command } from './components/Palette'
import type { ReaderControl } from './mail/Reader'
import { useImages } from './mail/reading'
import type { View } from './mail/Sidebar'
import { draggingMail, droppedMail } from './mail/mailfiles'
import { shown } from './keys'
import type { Thread } from './mail/threads'
import type { TourName } from './components/Tour'
import { feedActions } from './app/feeds'
import { folderActions } from './app/folders'
import { outboxActions } from './app/outbox'
import { appCommands } from './app/commands'
import { DataProvider, useData } from './app/data'
import { ScreenProvider, useScreen, useShared } from './app/screen'
import { sizeKey, type Trash, type Undo } from './app/shared'
import { useView, ViewProvider } from './app/view'
import { shortcut } from './app/shortcuts'
import { useFound } from './app/useFound'
import { useHandoff } from './app/useHandoff'
import { useOpenedOut } from './app/useOpenedOut'
import { useRoom } from './app/useRoom'
import type { Live } from './app/tours'
import { useBooking } from './app/useBooking'
import { useCalendar } from './app/useCalendar'
import { useCompose } from './app/useCompose'
import { useMailFiles } from './app/useMailFiles'
import { listKey } from './app/useMailList'
import { ListProvider, useList } from './app/listing'
import { usePeople } from './app/usePeople'
import { useSearches } from './app/useSearches'
import { useTasks } from './app/useTasks'
import { useTriage } from './app/useTriage'
import { windowLinks } from './app/windows'
import { sectionOf, sectionsOn, showsFeeds, showsPeople, windowTitle } from './app/sections'
import { appOverlays } from './app/overlays'
import { appLayout } from './app/layout'
import type { AppScope } from './app/scope'
import { settingsActions } from './app/settings'
import { appNavigation } from './app/navigation'
import { useServerEvents } from './app/useServerEvents'
import { useKeyboard } from './app/useKeyboard'
import { appList } from './app/list'

export function App() {
  return (
    <DataProvider>
      <ScreenProvider>
        <ViewProvider>
          <ListProvider>
            <Main />
          </ListProvider>
        </ViewProvider>
      </ScreenProvider>
    </DataProvider>
  )
}

function Main() {
  const data = useData()
  const screen = useScreen()
  const looking = useView()
  const {
    accounts, setAccounts, refreshAccounts, folders, refreshFolders, nameOf, roleOf, folderLabelOf, isOwn, bodies,
    settings, setSettings, saveSettings, keymap, k, desktop, identities, refreshIdentities,
    unread, splitUnread, refreshUnread, scheduled,
    refreshScheduled, outbox, refreshOutbox, setDesktop, notify,
  } = data
  const { overlay, setOverlay, undoLast } = screen
  const { view, setView, search, setSearch, searchText, setSearchText, viewRole } = looking
  const shared = useShared()
  // With a reading pane, mail opens beside the list (right or below) instead of replacing it.
  const pane = settings.appearance?.readingPane ?? 'off'
  const listKept = pane !== 'off'
  const { room, measureRoom, measured, sizeOf, setDragged, listWidth, listHeight, paneFits, sash, panels } = useRoom({ pane, settings, saveSettings })
  // Whether AI is turning words typed after ? into a search.
  const [asking, setAsking] = useState(false)
  // The search was closed while reading one of its results; it ends once that conversation is left, and stays open until then.
  const [leavingSearch, setLeavingSearch] = useState(false)
  // A window opened at one thing shows only that (see focusedWindow): nothing until its link arrives. `lone` means a
  // single conversation, and its window closes when the user goes back or the conversation leaves.
  const [arrived, setArrived] = useState(!focusedWindow)
  const [lone, setLone] = useState(false)
  // The ID of a message of the conversation a lone window shows.
  const loneOpened = useRef<string | null>(null)
  // The tour being taken: the window tour (which starts with the first account's inbox), the AI tour, or one of a part of the app; all are in ⌘K (`TOURS`).
  const [touring, setTouring] = useState<TourName | null>(null)
  const tourState = useRef({ calendars: 0, contacts: null as number | null, contactFilter: '', search: '', searches: 0 })
  const tourLive: Live = {
    calendars: () => tourState.current.calendars,
    contacts: () => tourState.current.contacts,
    contactFilter: () => tourState.current.contactFilter,
    search: () => tourState.current.search,
    searches: () => tourState.current.searches,
  }
  // Whether the composer has a contact group's people to move to Bcc, and a counter for ⌘K → Move to Bcc requests.
  const [exposed, setExposed] = useState(false)
  const [bccRequest, setBccRequest] = useState(0)
  const [safetyVersion, setSafetyVersion] = useState(0)
  /** Fetches mail again, for its warnings and what they hold back (its bookings, its page) to be worked out anew. */
  const recheckSafety = () => {
    bodies.forgetSafety()
    setSafetyVersion((n) => n + 1)
  }
  // The conversation under the pointer, likely the next one clicked.
  const hovered = useRef<Thread | null>(null)
  // The first key of a pending sequence (such as G) while the second is awaited.
  const sequence = useRef<string | null>(null)
  const reader = useRef<ReaderControl | null>(null)
  const images = useImages(settings.imagesFrom ?? [], data.ownAddresses, trust)
  const commandsRef = useRef<Command[]>([])

  // The mail list, the conversation selected in it, and the one being read.
  const list = useList()
  const {
    hasMore,
    loading,
    setSelectedId,
    reading,
    setReading,
    startAt,
    setStartAt,
    checked,
    setChecked,
    all,
    pickAll,
    pendingOpen,
    keepOpen,
    threads,
    sizes,
    index,
    openThread,
    openConversation,
    current,
    movedUnder,
    listBeside,
    load,
    loadMore,
    targets,
    step,
    check,
    extend,
    onCheck,
  } = list
  const appearance = settings.appearance ?? {}
  // Conversations expanded in the list to show their messages (Settings → Appearance → Conversations in the list).
  const openedOut = useOpenedOut({
    on: appearance.listing === 'messages',
    threads,
    selected: current,
    many: (t) => Math.max(sizes[sizeKey(t)] ?? 0, t.messages.length) > 1,
  })

  // The calendar and Tasks replace the list, and each other.
  const calendar = useCalendar({ leave: () => (setReading(false), tasks.close()) })
  const tasks = useTasks({ leave: () => (setReading(false), calendar.close()), openMail, markDone: (list) => markDone(list) })
  const booking = useBooking()
  const { calendarOn, calendarOpen, calendarView, dayShown } = calendar
  const { tasksOn, tasksOpen, tasksView } = tasks
  const accountsOf = (ids: string[]) => (accounts ?? []).filter((a) => ids.includes(a.id))
  // Timers that mark mail read after three seconds open (Settings → General); leaving sooner cancels them.
  const readLater = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(
    () => () => {
      readLater.current.forEach(clearTimeout)
      readLater.current = []
    },
    [openThread?.id],
  )
  // Feeds are their own source: they get most of what mail has, except answering, moving between folders, snoozing and muting.
  const inFeeds = view.account === FEEDS
  const feedIcons = useMemo(() => new Map((folders[FEEDS] ?? []).filter((f) => !f.role).map((f) => [f.path, f.icon])), [folders])
  const isFeed = (t: Thread) => t.accountId === FEEDS
  const inContacts = view.account === CONTACTS
  // The calendar or Tasks is showing in place of the list and the reader.
  const elsewhere = calendarOpen || tasksOpen
  const besideList = listKept && paneFits && !elsewhere && !inContacts && !focusedWindow
  listBeside.current = besideList
  const { panelMax, roomForPerson, cramped, squeezed } = panels({ besideList, inContacts, dayShown: Boolean(dayShown) })
  // Whether dictation (⌘D) is available at all in this copy of Dispatch.
  const dictating = Boolean(settings.voice?.on && settings.voice.needs !== 'helper')
  const peopleOn = showsPeople(settings)
  const section = sectionOf(calendarOpen, tasksOpen, view)
  const sections = sectionsOn(settings, calendarOn, tasksOn)
  // All accounts (inboxes and other folders combined) exists with more than one account, unless turned off in Settings → Appearance.
  const together = (accounts?.length ?? 0) > 1 && settings.appearance?.allAccounts !== false
  /** The inbox a message of `accountId` is listed in: All accounts' inbox, or its own account's when All accounts is off. */
  const inboxFor = (accountId?: string): View => (accountId && !together ? { account: accountId } : {})
  /** The account new mail is written from: the account shown, else the first. */
  const writingAccount = () => (view.account && !inFeeds && !inContacts ? view.account : accounts?.[0]?.id)

  // When the list stays visible beside the person panel, the panel shows the people of the selected conversation;
  // a feed item has nobody to show.
  const listThread = !openThread && !elsewhere && !inContacts && !besideList && threads[index] && !isFeed(threads[index]) ? threads[index] : null
  const people = usePeople({
    inContacts,
    elsewhere,
    listThread,
    dayShown,
    roomForPerson,
    writingAccount,
    showDraft: (shown) => showDraft(shown),
    searchFor,
    showView: () => setView({}),
    showPeople: () => (calendar.close(), tasks.close(), setView({ account: CONTACTS })),
    openFrom,
    quickLook: (summary, index) => quickLook(summary, index),
    trust,
  })
  const { personThread, shownPerson } = people

  // Composing and sending.
  const composer = useCompose({
    images,
    writingAccount,
    feedsCannot: (list, saying) => feedsCannot(list, saying),
  })
  const {
    composing,
    closed,
    shownConversation,
    refreshTemplates,
    editDraft,
    reply,
    forwardAll,
    compose,
    composeWith,
    composeInWindow,
    showDraft,
    openWindow,
    writeTo,
    writeLink,
    replyFromNotification,
    send,
    sendLater,
    editScheduled,
  } = composer

  useHandoff(desktop.handoff ? shownConversation : undefined)

  // Closing the palette, a dialog or a menu returns focus to where it was opened from.
  useEffect(() => focusBack(), [])

  useEffect(() => {
    refreshTemplates()
  }, [])

  // A removed account's view goes with it (feeds and contacts aren't accounts). Without All accounts, the first
  // account's inbox replaces the combined one.
  useEffect(() => {
    if (view.account && view.account !== FEEDS && view.account !== CONTACTS && accounts && !accounts.some((a) => a.id === view.account)) setView({})
    else if (!view.account && !together && accounts && accounts.length > 1) setView({ account: accounts[0].id })
  }, [accounts, view.account, together])

  // An empty search field doesn't carry over to another section.
  useEffect(() => {
    if (!search && !searchText?.trim()) setSearchText(null)
  }, [section])

  // Leave People when it is turned off in Settings.
  useEffect(() => {
    if (!peopleOn && inContacts) setView({})
  }, [peopleOn, inContacts])

  // An unsubscribed feed's view falls back to all feeds; turning feeds off falls back to the inbox.
  useEffect(() => {
    if (view.account !== FEEDS || !accounts) return
    const list = folders[FEEDS]
    if (!showsFeeds(settings)) setView({})
    else if (list && view.folder && !list.some((f) => f.path === view.folder)) setView({ account: FEEDS })
  }, [folders, view, accounts, settings.feeds])

  // Poll for new mail every minute, also while reading (the open conversation stays put); server events bring it
  // sooner where the host supports them.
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

  // A conversation's own window closes once it has shown the conversation and the conversation is gone (done, deleted
  // or moved). The list may advance to the next conversation, which isn't this window's.
  useEffect(() => {
    if (!lone) return
    const shown = loneOpened.current
    if (shown === null) loneOpened.current = openThread?.latest.id ?? null
    else if (!openThread?.messages.some((m) => m.id === shown)) window.close()
  }, [lone, openThread])
  useEffect(() => {
    if (!focusedWindow || !arrived) return
    document.title = lone ? openThread?.subject || t('(no subject)') : windowTitle(section, placeShown)
  })

  useEffect(() => {
    if (leavingSearch && !openThread) (setLeavingSearch(false), setSearch(''))
  }, [leavingSearch, openThread])

  /**
   * Prefetches the bodies of conversations likely to open next so they show instantly: the one under the pointer, the
   * selected or open one and its neighbours (where J, K and marking done go), then the top of the list. For each, only
   * the messages the reader opens: the unread ones and the newest.
   */
  function fetchAhead() {
    const near = [hovered.current, threads[index], threads[index + 1], threads[index - 1], ...threads.slice(0, 5)]
    bodies.ahead(near.flatMap((t) => (t && !t.latest.draft ? t.messages.filter((m) => !m.seen || m === t.latest) : [])))
  }
  useEffect(fetchAhead, [threads, index, bodies])

  /** Opens the conversation at list position `i`, at message `messageId` if given, else at its default message. */
  function open(i: number, messageId?: string) {
    const thread = threads[i]
    if (!thread) return
    // If the conversation is already open beside the list, jump to the message; otherwise open it at that message.
    if (messageId && openThread?.id === thread.id) return void reader.current?.show(messageId)
    setStartAt(messageId ? { thread: thread.id, message: messageId } : undefined)
    setSelectedId(thread.latest.id)
    // A draft opens in the composer to continue writing.
    if (thread.latest.draft || roleOf(thread.accountId, thread.folder) === 'drafts') return editDraft(thread.latest)
    setReading(true)
  }

  /** Handles a row click: opens the row, or for a feed item opens its page in the browser (and marks it read) when Settings → Feeds says so. */
  function clickRow(i: number) {
    const thread = threads[i]
    if (!thread || !isFeed(thread) || settings.feedClick !== 'page' || !thread.latest.link) return open(i)
    setSelectedId(thread.latest.id)
    openInBrowser([thread])
    if (!thread.seen) flag([thread.latest], 'seen', true)
  }

  /**
   * Remove from calendar on a cancelled invitation: removes the meeting from the calendar immediately without asking,
   * and marks its conversation done.
   */
  function removeInvite(invite: Invite) {
    if (!invite.event) return
    const thread = openThread
    const done = thread && !isDoneless(thread) && !isFeed(thread)
    calendar.dialogs.actions.remove({ id: invite.event, summary: invite.summary, repeats: invite.repeats }, { now: true, then: done ? () => markDone([thread]) : undefined })
  }

  // After answering an invitation, a conversation that is just that message is marked done.
  function answeredInvite() {
    const thread = openThread
    if (thread?.messages.length === 1 && !isDoneless(thread) && !isFeed(thread)) markDone([thread])
  }

  function showOriginal() {
    const m = (openThread && reader.current?.focused()) || current?.latest
    if (m) setOverlay({ name: 'source', summary: m })
  }

  // Files dragged over the window: dropping starts a message with them, or imports them when they are mail files
  // (into the folder shown). An overlay across the window says which.
  const [filesOver, setFilesOver] = useState<'compose' | 'import' | null>(null)
  const takesFiles = (e: DragEvent) => carriesFiles(e) && !composing && !overlay && Boolean(writingAccount() || importFolder())
  const dropping = {
    onDragOver: (e: DragEvent) => {
      if (!takesFiles(e)) return
      e.preventDefault()
      setFilesOver(importFolder() && draggingMail(e.dataTransfer) ? 'import' : 'compose')
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFilesOver(null),
    onDrop: (e: DragEvent) => {
      setFilesOver(null)
      if (!takesFiles(e)) return
      e.preventDefault()
      const files = [...e.dataTransfer.files]
      const mail = importFolder() ? droppedMail(e.dataTransfer) : Promise.resolve(null)
      mail.then((found) => {
        if (found) importFiles(found)
        else if (writingAccount()) composeWith(files)
      })
    },
  }

  /** Handles a dispatch: link (from Shortcuts or a script): opens the composer, a search or a folder, but leaves a message being written alone. */
  function openLink(url: string) {
    setArrived(true)
    const link = parseLink(url)
    if (!link) return notify(t('Dispatch does not know the link {url}.', { url }), false, 6000)
    const target = resolveLink(link, { accounts: accounts ?? [], folders, identities, current: inFeeds ? undefined : view.account })
    if ('error' in target) return notify(target.error, false, 6000)
    if ('calendar' in target) {
      if (!calendarOn) return notify(t('The calendar is off: Settings → Views turns it on.'), false, 6000)
      if (composing) return notify(t('Send or close this message first.'), false, 6000)
      return calendar.openLink(target.calendar)
    }
    if ('tasks' in target) {
      if (!tasksOn) return notify(t('Tasks are off: Settings → Views turns them on.'), false, 6000)
      if (composing) return notify(t('Send or close this message first.'), false, 6000)
      return tasks.openLink(target.tasks)
    }
    if ('compose' in target) return writeLink(target.compose.accountId, target.compose.from, target.compose.mail)
    if (composing) return notify(t('Send or close this message first.'), false, 6000)
    if ('message' in target) return setOverlay(null), setLone(focusedWindow), void openMail(target.message.messageId, target.message.accountId)
    if ('view' in target && target.view.account === CONTACTS && !peopleOn) return notify(t('People are off: Settings → Views turns them on.'), false, 6000)
    if ('view' in target && target.view.account === FEEDS && !showsFeeds(settings)) return notify(t('Feeds are off: Settings → Views turns them on.'), false, 6000)
    setReading(false)
    if ('pick' in target) return setOverlay({ name: 'palette', text: target.pick })
    setOverlay(null)
    setView(target.view)
    if (target.search) searchFor(target.search)
    else closeSearch()
  }

  /** Runs a command picked in the menu bar like the palette would; while composing, it is ignored so the message is kept. */
  function runCommand(id: string) {
    if (id === 'palette') return setOverlay((o) => (o?.name === 'palette' ? null : { name: 'palette' }))
    if (composing) return
    setOverlay(null)
    // File → Save Search reports when there is nothing to save or it is already saved, where ⌘K just hides the command.
    if (id === 'save-search') return saveSearch()
    commandsRef.current.find((c) => c.id === id)?.run()
  }

  function readOnOpen(summary: Summary) {
    const when = settings.markRead ?? 'open'
    if (when === 'open') flag([summary], 'seen', true)
    else if (when === 'later') readLater.current.push(setTimeout(() => flag([summary], 'seen', true), 3000))
  }

  // Mail as files: print, save and import.
  const files = useMailFiles({
    reader,
    images,
    show,
  })
  const { quickLook, print, download, importFolder, importFiles, importInput } = files

  // Record a taken tour so Settings stops offering it; ⌘K still lists it.
  useEffect(() => {
    if (touring && !settings.toursTaken?.includes(touring)) saveSettings({ toursTaken: [...(settings.toursTaken ?? []), touring] })
  }, [touring])

  const settingsOps = settingsActions({
    setDesktop, notify, saveSettings, setSettings, refreshIdentities, settings, setAccounts, refreshAccounts,
  })

  // Actions on conversations, from keys, the toolbar, the right-click menu and dragging.
  const triage = useTriage({
    open,
    taskFrom: tasksOn ? (thread) => void tasks.taskFrom(thread) : undefined,
    unfollow: (ids) => feedOps.confirmUnfollow(ids),
  })
  const {
    remove,
    flag,
    star,
    toggleRead,
    markDone,
    isDoneless,
    hasDraft,
    hasAnswer,
    hasForward,
    toggleMute,
    mailingListOf,
    toggleMuteList,
    muteListLabel,
    openInBrowser,
    spam,
    snooze,
    wakeOf,
    unsubscribe,
    dragRows,
    dragEnd,
    chooseFolder,
    isGmail,
    shownLabels,
    chooseLabels,
    openRowMenu,
    feedsCannot,
  } = triage

  /** ⌘K commands for a conversation from a mailing list: reply to the list, and mute it. */
  function listCommands(): Command[] {
    const list = current && !isFeed(current) && mailingListOf(current)
    if (!current || !list) return []
    return [
      ...(list.post ? [{ id: 'reply-list', ...named('Reply to {list}', { list: list.name }), group: t('Actions'), keys: k('reply-list'), run: () => reply('list') }] : []),
      { id: 'mute-list', ...muteListLabel(current), group: t('Actions'), run: () => toggleMuteList(current) },
    ]
  }

  /** The message that R, A and F reply to or forward (if the reader has one chosen) and the text selected in it. */
  const answering = () => (openThread ? reader.current?.answering() : undefined)

  /**
   * Send and mark done: the conversation being answered or forwarded is marked done as the message goes. Undoing the
   * send with Z, or a failed send, restores the conversation.
   */
  function sendAndDone(draft: Draft, saved: Promise<Saved | undefined>, thread: Thread) {
    closed()
    let done: Undo | undefined
    markDone([threads.find((t) => t.id === thread.id) ?? thread], (undo) => (done = undo))
    send(draft, (draft, error) => (done?.run(), showDraft({ draft, error })), saved)
  }

  /** Refresh: in feeds, fetches the feeds first (the server otherwise does so every half hour), then reloads the list. */
  async function refresh() {
    if (inFeeds) await call('POST /api/feeds/refresh', view.folder && !roleOf(FEEDS, view.folder) ? { id: view.folder } : {}).catch((e) => notify(e.message))
    // While reading, merge so the open conversation stays; in Unread, read conversations remain for J and K.
    load(reading ? 'merge' : 'replace')
    refreshUnread()
    if (inFeeds) refreshFolders().catch(() => {})
  }

  // A window opened at one place starts with the sidebar as the main window has it, and hides or shows it on its own.
  const [hiddenHere, setHiddenHere] = useState<boolean>()
  const sidebar = { ...settings.sidebar, hidden: lone || !arrived || (hiddenHere ?? settings.sidebar?.hidden) }
  function saveSidebar(changes: NonNullable<Settings['sidebar']>) {
    const next = { ...settings.sidebar, ...changes }
    setSettings((s) => ({ ...s, sidebar: next }))
    call('POST /api/settings', { sidebar: next }).catch((e) => notify(e.message))
  }
  const hideSidebar = (hidden: boolean) => (focusedWindow ? setHiddenHere(hidden) : saveSidebar({ hidden }))
  const toggleSidebar = () => hideSidebar(!sidebar.hidden)
  const collapse = (id: string) => {
    const collapsed = sidebar.collapsed ?? []
    saveSidebar({ collapsed: collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id] })
  }

  /**
   * Opens the conversation of the message with this Message-ID, in `accountId` when known, in the folder it is in: its
   * inbox while it is there (or the `split` of it), else All Mail or similar. If the local mail copy doesn't have it,
   * a search of all mail finds it, shown over the inbox.
   */
  async function openMail(messageId: string, accountId?: string, split?: string) {
    tasks.close()
    calendar.close()
    const located = await call('GET /api/where', { messageId, ...(accountId && { account: accountId }) }).catch(() => null)
    if (!located) return findMail(messageId, accountId, split)
    const where = located.inbox ? { ...inboxFor(located.accountId), ...(split && { split }) } : { account: located.accountId, folder: located.folder }
    pendingOpen.current = { id: '', accountId: located.accountId, messageId, where: listKey(where, ''), date: located.date, otherwise: () => findMail(messageId, located.accountId, split) }
    setSearchText(null)
    setSearch('')
    setView(where)
  }

  function findMail(messageId: string, accountId?: string, split?: string) {
    const where = { ...inboxFor(accountId), ...(split && { split }) }
    const query = `rfc822msgid:${messageId}`
    pendingOpen.current = { id: '', accountId, messageId, where: listKey(where, query) }
    setView(where)
    searchFor(query)
    // Blur the search field so keys go to the conversation, as after searching with ↵.
    setTimeout(() => (document.activeElement as HTMLElement | null)?.closest('.search-field') && (document.activeElement as HTMLElement).blur())
  }

  /** Switches to a view picked in the sidebar, which ends any search. */
  function show(next: View) {
    // The picked view may already be the one beneath the calendar; closing the calendar then shows it again.
    calendar.close()
    tasks.close()
    setSearchText(null)
    setSearch('')
    setView(next)
  }

  function trust(address: string) {
    const imagesFrom = [...new Set([...(settings.imagesFrom ?? []), address])]
    setSettings((s) => ({ ...s, imagesFrom }))
    call('POST /api/settings', { imagesFrom }).catch((e) => notify(e.message))
    notify(t('Images from {sender} will show', { sender: address.replace(/^@/, '') }))
  }

  /** Opens a message's conversation found by the search `query`, within All accounts (or the message's account's inbox when All accounts is off), so U goes back to that search. */
  function openFrom(summary: Summary, query: string) {
    const where = inboxFor(summary.accountId)
    pendingOpen.current = { id: summary.id, accountId: summary.accountId, messageId: summary.messageId, where: listKey(where, query) }
    setView(where)
    searchFor(query)
  }

  function searchFor(text: string) {
    setLeavingSearch(false)
    setSearchText(text)
    setSearch(text)
  }

  // Saved searches and the inbox splits made from them.
  const saved = useSearches({
    show,
    leave: () => (setReading(false), calendar.close()),
    searchFor,
    markDone,
  })
  const { searches, inboxView, splits, splitShown, splitsShown, showSplit, splitOff, doneWithAll, saveSearch } = saved

  const nav = appNavigation({
    together, setReading, show, settings, setSettings, notify, calendar, tasks, view, inContacts, inFeeds,
    accounts, folders, setOverlay, setLeavingSearch, setSearchText, search, openFrom, setAsking, searchFor,
    openThread, besideList, keepOpen, setSearch, setView, saveSettings, recheckSafety,
  })
  const { showLabel, dismissWarning, goTo, openSearch, openEvent, closeSearch, short, cycleInbox } = nav

  /** Runs a shortcut by its ID in server/keys.ts and returns whether it is handled here; palette commands run as the palette would. */
  function runShortcut(id: string): boolean {
    return shortcut(id, {
      calendarOpen, calendarView, tasksOpen, tasksView, goTo, besideList, open, closeSearch, undoLast, answering,
      appearance, dictating, isFeed, calendarOn, tasksOn, newWindow, openHereInWindow, openSearch, personThread,
      shownPerson, splits, showSplit, saveSearch, search, lone, setOverlay, desktop, searchText, settings,
      openThread, step, extend, check, index, pickAll, setReading, targets, threads, reader, commandsRef, markDone,
      remove, spam, chooseFolder, chooseLabels, star, snooze, toggleRead, toggleMute, unsubscribe, openInBrowser,
      reply, forwardAll, compose, composeInWindow, openedOut, calendar, tasks, people, print, openRowMenu, inFeeds,
      sections, openSection: nav.openSection,
    })
  }

  // Separate windows and the links that open them; the outbox for mail waiting on unreachable servers.
  const windows = windowLinks({ ...shared, view, search, current, section, sections })
  const { newWindow, openHereInWindow } = windows
  const outboxOps = outboxActions({ ...shared, outbox, scheduled, refreshOutbox, refreshScheduled, editScheduled, reload: () => load('merge') })

  // Creating, changing and deleting the user's folders and feeds from ⌘K and the sidebar menus.
  const folderOps = folderActions({ ...shared, folders, refreshFolders, view, setView, show, load, feedMenu: (path) => feedOps.feedMenu(path), importFolder, importInput, download })
  const feedOps = feedActions({ ...shared, folders, refreshFolders, refreshUnread, askFolderName: folderOps.askFolderName, sidebar, saveSidebar, view, setView, show, load, bodies })

  useKeyboard({
    sequence, calendarOpen, tasksOpen, openThread, keymap, besideList, composing, runShortcut, accounts, overlay,
    calendar, tasks, setOverlay, tasksView, cycleInbox, calendarView, personThread, people, inContacts, checked,
    setChecked, movedUnder,
  })

  // Search results besides mail (not in feeds).
  const found = useFound({
    searched: search && !leavingSearch && !inFeeds && !inContacts ? search : '',
    calendarOn: calendar.calendarOn,
    calendarVersion: calendar.calendarVersion,
    tasksOn: tasks.tasksOn,
    tasks: tasks.taskData?.tasks,
    peopleOn,
  })

  if (!accounts) return <div className="app"><div className="empty"><span className="spinner" /></div></div>
  if (!accounts.length)
    return (
      <div className="app">
        <div className="scrim welcome">
          <div className="sheet">
            <Accounts accounts={[]} onChanged={() => (setTouring('window'), refreshAccounts())} />
          </div>
        </div>
      </div>
    )

  const folderOfView = view.folder ? folders[view.account ?? '']?.find((f) => f.path === view.folder) : undefined
  // Outside a search, an account's Trash offers Clear Trash over its list; the All accounts Trash clears all of them.
  const accountOfView = accounts?.find((a) => a.id === view.account)
  const trashesOfView: Trash[] = search
    ? []
    : view.role === 'trash'
      ? (accounts ?? []).flatMap((a) => (folders[a.id] ?? []).filter((f) => f.role === 'trash').map((folder) => ({ account: a, folder })))
      : accountOfView && folderOfView?.role === 'trash'
        ? [{ account: accountOfView, folder: folderOfView }]
        : []
  const searching = search && !leavingSearch
  const title = searching
    ? t('Search')
    : inContacts
      ? t('People')
      : folderOfView
        ? inFeeds
          ? folderOfView.name
          : folderName(folderOfView)
        : inFeeds
          ? t('All feeds')
          : view.role
            ? roleName(view.role)
            : (splitShown?.name ?? t('Inbox'))
  const subtitle = searching ? t('“{search}”', { search }) : accounts.length > 1 && view.account ? nameOf(view.account) : view.role ? t('All accounts') : ''
  // What of the section a window's title names: the search, or the list, but nothing where the section shows all of itself.
  const placeShown = calendarOpen || tasksOpen || (inFeeds && !folderOfView && !searching) ? '' : searching ? subtitle : title
  const tagOf = (a: Account) => ({ label: short(a), hue: hueOf(a) })
  const picked = openThread ? 0 : all ? all.length : threads.filter((t) => checked.has(t.id)).length
  // What the toolbar actions apply to in the list.
  const listed = openThread ? [] : targets()
  const marksRead = listed.some((t) => !t.seen)
  const spamLabel = viewRole === 'spam' ? t('Not spam') : t('Spam')
  // Mail-only actions are hidden from the toolbar and palette for feed items.
  const mailOnly = openThread ? !isFeed(openThread) : !inFeeds && !inContacts
  // L labels Gmail conversations: the open one, else the account shown, or in All accounts any Gmail account.
  const labelling = mailOnly && (openThread ? isGmail(openThread.accountId) : view.account ? isGmail(view.account) : accounts.some((a) => a.kind === 'google'))
  const openConversationLength = openThread ? (openConversation ?? openThread.messages).length : 0
  const feedOfView = inFeeds && folderOfView && !folderOfView.role ? folderOfView : undefined

  // The header's last button does what C does here: new event in the calendar, new task in Tasks, new contact in
  // People, subscribe in Feeds, and a new message elsewhere.
  const fresh = section === 'calendar'
    ? { label: t('New event'), key: 'calendar-new', icon: <CalendarPlus size={17} />, run: () => runShortcut('calendar-new') }
    : section === 'tasks'
      ? { label: t('New task'), key: 'task-new', icon: <CirclePlus size={17} />, run: () => runShortcut('task-new') }
      : section === 'people' && !openThread
        ? { label: t('New contact'), key: 'people-new', icon: <UserPlus size={17} />, run: people.newContact }
        : section === 'feeds' && !openThread
          ? { label: t('Subscribe'), key: 'compose', icon: <Rss size={17} />, run: () => setOverlay({ name: 'subscribe' }) }
          : { label: t('Compose'), key: 'compose', icon: <SquarePen size={17} />, run: () => compose() }

  // A shortcut's first key formatted for hints and tours.
  const kb = (id: string) => k(id) && <kbd key={id}>{shown(k(id)!)}</kbd>

  // Everything the window builders need: the hooks' results and the values derived from them above.
  const scope: AppScope = {
    data, screen, looking, list, composer, triage, files, saved, nav, windows, outboxOps, settingsOps, calendar, tasks,
    people, booking, feedOps, folderOps,
    accounts, accountsOf, answering, arrived, asking, bccRequest, besideList, collapse, cramped, dictating,
    dismissWarning, dropping, elsewhere, exposed, feedOfView, feedIcons, filesOver, fresh, inContacts, inFeeds, isFeed, kb,
    labelling, listCommands, listHeight, listWidth, listed, lone, mailOnly, marksRead, measureRoom, measured,
    openConversationLength, openMail, pane, panelMax, peopleOn, picked, readOnOpen, reader, refresh,
    removeInvite, answeredInvite, room, safetyVersion, sash, section, sections, saveSidebar, sendAndDone, setBccRequest, setDragged, setExposed,
    setTouring, show, showOriginal, sidebar, sizeOf, spamLabel, squeezed, startAt, subtitle, title, together,
    hideSidebar, toggleSidebar, touring, tourLive, images,
  }
  const commands: Command[] = appCommands(scope)
  commandsRef.current = commands

  const messageList = appList({
    splits, splitsShown, search, splitShown, splitUnread, inboxView, unread, k, showSplit, splitOff, threads,
    index, checked, picked, isOwn, accounts, view, tagOf, folderLabelOf, shownLabels, showLabel, inFeeds,
    feedIcons, viewRole, wakeOf, hasDraft, isDoneless, hasAnswer, hasForward, sizes, openedOut, open, tasks,
    loading, hasMore, title, searching, found, calendar, people, openEvent, doneWithAll, notify, setOverlay,
    trashesOfView, folderOps, clickRow, openRowMenu, hovered, fetchAhead, onCheck, dragRows, dragEnd, loadMore,
    markDone, star, remove,
  })
  // The latest values the tour steps read while they are being watched.
  tourState.current = {
    calendars: calendar.calendars.filter((c) => c.writable && !c.hidden).length,
    contacts: people.contacts?.length ?? null,
    contactFilter: people.contactFilter,
    search,
    searches: searches.length,
  }
  const overlays = appOverlays({ ...scope, commands })

  return appLayout({ ...scope, messageList, overlays })
}
