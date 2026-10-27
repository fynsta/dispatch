import {
  CalendarPlus,
  CirclePlus,
  SquarePen,
  UserPlus,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Accounts } from './settings/Accounts'
import { applyAppearance } from './mail/appearance'
import { setLanguage, t, useLanguage } from './i18n'
import { bodyStore } from './mail/bodies'
import {
  accountName,
  api,
  call,
  CONTACTS,
  events,
  FEEDS,
  hueOf,
  type Account,
  type Draft,
  type Folder,
  type Identity, type Invite,
  type Muted,
  type Outbox,
  type DraftReply,
  type Reminder,
  type Person,
  type KeptDraft,
  type Saved,
  type Scheduled,
  type Settings,
  type Sizes,
  type Summary,
  focusedWindow,
} from './api'
import { carriesFiles } from './compose/Composer'
import { folderName, inOrder, roleName } from './mail/folders'
import { parseLink, resolveLink } from './links'
import type { Occurrence } from './calendar/calendar'
import { focusBack } from './focusBack'
import { named, type Command } from './components/Palette'
import type { ReaderControl } from './mail/Reader'
import type { Section } from './settings/Settings'
import type { View } from './mail/Sidebar'
import { draggingMail, droppedMail } from './mail/mailfiles'
import { keymapOf, shown } from './keys'
import { hideSplash } from './splash'
import type { Thread } from './mail/threads'
import type { TourName } from './components/Tour'
import { feedActions } from './app/feeds'
import { folderActions } from './app/folders'
import { outboxActions } from './app/outbox'
import { appCommands } from './app/commands'
import { sizeKey, type Desktop, type Overlay, type Shared, type Trash, type Undo } from './app/shared'
import { shortcut } from './app/shortcuts'
import {
  clamp,
  READER_BELOW_LIST,
  READER_BESIDE_LIST,
  READER_WIDTH,
  SIDEBAR_RAIL,
  SIZES,
} from './app/sizes'
import { useOpenedOut } from './app/useOpenedOut'
import type { Live } from './app/tours'
import { useBooking } from './app/useBooking'
import { useCalendar } from './app/useCalendar'
import { useCompose } from './app/useCompose'
import { useMailFiles } from './app/useMailFiles'
import { useMailList, listKey } from './app/useMailList'
import { usePeople } from './app/usePeople'
import { useSearches } from './app/useSearches'
import { useTasks } from './app/useTasks'
import { useTriage } from './app/useTriage'
import { windowLinks } from './app/windows'
import { appOverlays } from './app/overlays'
import { appLayout } from './app/layout'
import { settingsActions } from './app/settings'
import { appNavigation } from './app/navigation'
import { useServerEvents } from './app/useServerEvents'
import { useKeyboard } from './app/useKeyboard'
import { appList } from './app/list'

export function App() {
  const [unordered, setAccounts] = useState<Account[] | null>(null)
  const [folders, setFolders] = useState<Record<string, Folder[]>>({})
  const [foldersLoaded, setFoldersLoaded] = useState(false)
  const [unread, setUnread] = useState<Record<string, number>>({})
  // Unread feed items, in all feeds (INBOX) and in each, by its ID.
  const [feedUnread, setFeedUnread] = useState<Record<string, number>>({})
  const [draftCounts, setDraftCounts] = useState<Record<string, number>>({})
  // The conversations each account's drafts answer, by the Message-IDs they answer and the host's thread ID: the list marks them.
  const [draftReplies, setDraftReplies] = useState<Record<string, DraftReply[]>>({})
  // Unread mail in each split of each account's inbox, by account and split, '' the inbox's own list.
  const [splitUnread, setSplitUnread] = useState<Record<string, Record<string, number>>>({})
  const [settings, setSettings] = useState<Settings>({})
  const keymap = useMemo(() => keymapOf(settings.keys), [settings.keys])
  /** A shortcut's first key, for the hints beside what it does. */
  const k = (id: string) => keymap[id]?.[0]
  /** A hint at the window's foot: the first key of each shortcut, and what they do; nothing if none has a key. */
  const hint = (label: string, ...ids: string[]) => {
    const keys = ids.map(k).filter((key) => key !== undefined)
    return keys.length > 0 && <span>{keys.map((key) => <kbd key={key}>{key}</kbd>).flatMap((el, i) => (i ? [' ', el] : [el]))} {label}</span>
  }
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  // The accounts in the order they were dragged into in the sidebar, which Tab and the palette go through too.
  const accountOrder = settings.sidebar?.accounts
  useEffect(() => applyAppearance(settings.appearance), [settings.appearance])
  // Every component below renders again in the language set.
  useLanguage()
  useEffect(() => setLanguage(settings.language), [settings.language])
  // Mail opens to the right of the list or below it, which stays beside it, rather than in its place.
  const pane = settings.appearance?.readingPane ?? 'off'
  const listKept = pane !== 'off'
  // The room under the toolbar, as the window is sized, which says what fits beside what; 0 until measured.
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const roomWatch = useRef<ResizeObserver | null>(null)
  const measureRoom = useCallback((el: HTMLDivElement | null) => {
    roomWatch.current?.disconnect()
    if (!el) return
    setRoom({ width: el.clientWidth, height: el.clientHeight })
    if (typeof ResizeObserver === 'undefined') return
    roomWatch.current = new ResizeObserver(([entry]) => setRoom({ width: entry.contentRect.width, height: entry.contentRect.height }))
    roomWatch.current.observe(el)
  }, [])
  // The sizes kept, and one being dragged, which is kept once let go.
  const [dragged, setDragged] = useState<Sizes>({})
  const sizeOf = (name: keyof Sizes) => ({ ...settings.sizes, ...dragged })[name] ?? SIZES[name][0]
  // The sidebar dragged down to its icons.
  const rail = sizeOf('sidebar') <= SIDEBAR_RAIL
  const accounts = useMemo(() => unordered && inOrder(unordered, (a) => a.id, accountOrder), [unordered, accountOrder])
  const [desktop, setDesktop] = useState<Desktop>({ quickLook: false, mailApp: null, login: null, print: false, pdf: false, windows: false, open: false, keyring: true })
  const [scheduled, setScheduled] = useState<Scheduled>({ snoozed: [], sends: [] })
  const [keptDrafts, setKeptDrafts] = useState<KeptDraft[]>([])
  const [outbox, setOutbox] = useState<Outbox>({ offline: [], waiting: [] })
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [muted, setMuted] = useState<Muted[]>([])
  const [view, setView] = useState<View>({})
  const [searchText, setSearchText] = useState<string | null>(null)
  // Whether AI is turning words typed after ? into a search.
  const [asking, setAsking] = useState(false)
  const [search, setSearch] = useState('')
  // The search closed while reading what it found: it ends as that conversation is left, which stays open till then.
  const [leavingSearch, setLeavingSearch] = useState(false)
  // A window opened at one thing shows it alone (see focusedWindow): nothing until its link comes, and, `lone`, a
  // conversation by itself, whose window closes as it goes back or the conversation leaves.
  const [arrived, setArrived] = useState(!focusedWindow)
  const [lone, setLone] = useState(false)
  const loneOpened = useRef(false)
  const [overlay, setOverlay] = useState<Overlay>(null)
  // The tour taken: of the window, which the first account's inbox starts with, of AI, or of a part of the app; each is in ⌘K (`TOURS`).
  const [touring, setTouring] = useState<TourName | null>(null)
  const tourState = useRef({ calendars: 0, contacts: null as number | null, contactFilter: '', search: '', searches: 0 })
  const tourLive: Live = {
    calendars: () => tourState.current.calendars,
    contacts: () => tourState.current.contacts,
    contactFilter: () => tourState.current.contactFilter,
    search: () => tourState.current.search,
    searches: () => tourState.current.searches,
  }
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null)
  // Whether the composer has a contact group's people to move to Bcc, and how often ⌘K → Move to Bcc was asked.
  const [exposed, setExposed] = useState(false)
  const [bccRequest, setBccRequest] = useState(0)
  const [bodies] = useState(bodyStore)
  const [safetyVersion, setSafetyVersion] = useState(0)
  // The conversation the pointer is on, likely the next one clicked.
  const hovered = useRef<Thread | null>(null)
  // The first key of a sequence pressed, such as G, while the next is awaited.
  const sequence = useRef<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const undos = useRef<Undo[]>([])
  const reader = useRef<ReaderControl | null>(null)
  const commandsRef = useRef<Command[]>([])

  const notify = useCallback((text: string, undo = false, duration = 3500) => {
    setToast({ text, undo })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), duration)
  }, [])

  // The list of mail shown, the conversation selected in it, and the one read.
  const {
    setMessages,
    hasMore,
    unloaded,
    loading,
    setSelectedId,
    reading,
    setReading,
    setConversation,
    setConversationAsked,
    checked,
    setChecked,
    all,
    gathering,
    pickAll,
    pendingOpen,
    keepOpen,
    oldestOnTop,
    threads,
    sizes,
    askSizes,
    index,
    openThread,
    openConversation,
    current,
    movedUnder,
    listBeside,
    hold,
    load,
    latestLoad,
    loadMore,
    targets,
    step,
    check,
    extend,
    onCheck,
  } = useMailList({ accounts, settings, view, search, notify })
  const isOwn = (p: Person) => Boolean(accounts?.some((a) => a.email === p.address?.toLowerCase()))
  const appearance = settings.appearance ?? {}
  // Conversations in the list opened out to their messages, as Outlook has them, where Settings → Appearance says so.
  const openedOut = useOpenedOut({
    on: appearance.listing === 'messages',
    threads,
    selected: current,
    many: (t) => Math.max(sizes[sizeKey(t)] ?? 0, t.messages.length) > 1,
  })
  // The message a conversation opens at, as one listed below its row was clicked.
  const [startAt, setStartAt] = useState<{ thread: string; message: string }>()

  const viewKey = JSON.stringify([view, search])
  const latestView = useRef(viewKey)
  latestView.current = viewKey

  // What every part of the screen is handed; the calendar and Tasks take the place of the list, and of each other.
  const shared: Shared = { accounts, settings, setSettings, saveSettings, notify, setOverlay, openSettings, remember, k }
  const calendar = useCalendar({ ...shared, viewKey, leave: () => (setReading(false), tasks.close()) })
  const tasks = useTasks({ ...shared, viewKey, leave: () => (setReading(false), calendar.close()), openMail, markDone: (list) => markDone(list) })
  const booking = useBooking(shared)
  const { calendarOn, calendarOpen, calendarView, dayShown, setDayShown } = calendar
  const { tasksOn, tasksOpen, tasksView, taskData } = tasks
  const { bookable } = booking
  const accountsOf = (ids: string[]) => (accounts ?? []).filter((a) => ids.includes(a.id))
  // Mail marked read once it has been open three seconds, as Settings → General may say: leaving it sooner leaves it unread.
  const readLater = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(
    () => () => {
      readLater.current.forEach(clearTimeout)
      readLater.current = []
    },
    [openThread?.id],
  )
  const nameOf = (id?: string) => {
    const account = accounts?.find((a) => a.id === id)
    return account ? accountName(account) : ''
  }
  const roleOf = (accountId: string, path: string) => folders[accountId]?.find((f) => f.path === path)?.role ?? null
  const folderLabelOf = (accountId: string, path: string) => {
    const folder = folders[accountId]?.find((f) => f.path === path)
    return folder ? folderName(folder) : path
  }
  const viewRole = view.role ?? (view.folder ? roleOf(view.account ?? '', view.folder) : 'inbox')
  // The feeds are a source of their own, with what mail has but answering, moving between folders, snoozing and muting.
  const inFeeds = view.account === FEEDS
  const feedIcons = useMemo(() => new Map((folders[FEEDS] ?? []).filter((f) => !f.role).map((f) => [f.path, f.icon])), [folders])
  const isFeed = (t: Thread) => t.accountId === FEEDS
  const inContacts = view.account === CONTACTS
  // Where mail opens beside the list, the list's size, as dragged but leaving the reader its least; where they don't both
  // fit, mail opens in the list's place. Unmeasured, as in tests, everything fits.
  const measured = room.width > 0
  const listWidth = clamp(sizeOf('list'), SIZES.list[1], measured ? room.width - READER_BESIDE_LIST : Infinity)
  const listHeight = clamp(sizeOf('listHeight'), SIZES.listHeight[1], measured ? room.height - READER_BELOW_LIST : Infinity)
  const paneFits = !measured || (pane === 'right' ? room.width - READER_BESIDE_LIST >= SIZES.list[1] : room.height - READER_BELOW_LIST >= SIZES.listHeight[1])
  // The calendar or Tasks, in the place of the list and the reader.
  const elsewhere = calendarOpen || tasksOpen
  const besideList = listKept && paneFits && !elsewhere && !inContacts && !focusedWindow
  listBeside.current = besideList
  /** Whether a panel this wide fits beside the conversation, and the list where it is on the conversation's left. */
  const panelFits = (width: number) => panelRoom() - width >= READER_WIDTH
  const panelRoom = () => room.width - (besideList && pane === 'right' ? listWidth : 0)
  // A panel on the right drags no wider than leaves the conversation its least (in People, the list), so it never gives
  // way under the pointer.
  const panelMax = measured ? (inContacts ? room.width - 312 : panelRoom() - READER_WIDTH) : undefined
  const roomForPerson = () => panelFits(sizeOf('person'))
  /** What a sash between panels needs: how far it drags, and to show and keep the size it is dragged to. */
  const sash = (name: keyof Sizes, max = SIZES[name][2]) => ({
    min: SIZES[name][1],
    max: Math.max(SIZES[name][1], Math.min(SIZES[name][2], max)),
    onSize: (size: number | null) => setDragged({ [name]: size ?? undefined }),
    onDone: (size: number | null) => (setDragged({}), saveSettings({ sizes: { ...settings.sizes, [name]: size ?? undefined } })),
  })
  // People are on unless turned off in Settings → Views.
  // Dictation, ⌘D, where this copy of Dispatch can hear at all.
  const dictating = Boolean(settings.voice?.on && settings.voice.needs !== 'helper')
  const peopleOn = settings.people !== false
  // All accounts, their inboxes and other folders together: with more than one, unless turned off in Settings → Appearance.
  const together = (accounts?.length ?? 0) > 1 && settings.appearance?.allAccounts !== false
  /** The inbox a message of `accountId` is listed in: All accounts', or without it its account's own. */
  const inboxFor = (accountId?: string): View => (accountId && !together ? { account: accountId } : {})
  /** The account a message would be written from: the one shown, or the first. */
  const writingAccount = () => (view.account && !inFeeds && !inContacts ? view.account : accounts?.[0]?.id)

  /** Lists every account's folders again, and resolves to them, by account. */
  const refreshFolders = useCallback(async () => {
    const result = await api<{ accountId: string; email?: string; folders?: Folder[]; error?: string }[]>('folders')
    const listed = Object.fromEntries(result.filter((r) => r.folders).map((r) => [r.accountId, r.folders!]))
    setFolders(listed)
    setFoldersLoaded(true)
    result.filter((r) => r.error).forEach((r) => notify(`${r.email}: ${r.error}`))
    return listed
  }, [notify])

  // A shared mailbox whose mail Exchange sends only on its behalf, said once, as the first message goes that way.
  const sendingOnBehalf = useRef<Map<string, string | undefined> | null>(null)
  useEffect(() => {
    if (!accounts) return
    const was = sendingOnBehalf.current
    sendingOnBehalf.current = new Map(accounts.map((a) => [a.id, a.sendsOnBehalf]))
    for (const a of accounts)
      if (was?.has(a.id) && a.sendsOnBehalf && !was.get(a.id))
        notify(t('Sent on behalf of {mailbox}; its copy is in your own Sent.', { mailbox: a.email }), false, 9000)
  }, [accounts])

  const refreshAccounts = useCallback(async () => {
    try {
      setAccounts(await call('GET /api/accounts'))
      await refreshFolders()
    } catch (e) {
      // There will be nothing more to show, so the splash makes way for why.
      hideSplash()
      notify((e as Error).message)
    }
  }, [notify, refreshFolders])

  // What each account can send from; Gmail's addresses come from the server, and with them the signatures Gmail has,
  // which may have changed the ones kept here.
  const [identities, setIdentities] = useState<Record<string, Identity[]>>({})
  const hasGoogle = useRef(false)
  hasGoogle.current = Boolean(accounts?.some((a) => a.kind === 'google'))
  const refreshIdentities = useCallback(() => {
    call('GET /api/identities')
      .then(async (found) => {
        setIdentities(found)
        if (!hasGoogle.current) return
        const { signatures } = await call('GET /api/settings')
        setSettings((before) => ({ ...before, signatures }))
      })
      .catch(() => {})
  }, [])

  // Where the list keeps its room beside the person panel, the panel shows the people of the conversation selected; a feed's
  // item has nobody to show.
  const listThread = !openThread && !elsewhere && !inContacts && !besideList && threads[index] && !isFeed(threads[index]) ? threads[index] : null
  const people = usePeople({
    ...shared,
    identities,
    accountIds: accounts?.map((a) => a.id).join(' ') ?? null,
    inContacts,
    elsewhere,
    openThread,
    openConversation,
    listThread,
    dayShown,
    roomForPerson,
    writingAccount,
    showDraft: (shown) => showDraft(shown),
    searchFor,
    showView: () => setView({}),
    openFrom,
    bodies,
    quickLook: (summary, index) => quickLook(summary, index),
    canQuickLook: desktop.quickLook,
    trust,
    dropMail: (ids) => {
      setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
      if (openThread?.messages.some((m) => ids.has(m.id))) setReading(false)
    },
    reload: () => latestLoad.current('merge'),
  })
  const { isMe, personThread, shownPerson, personVisible } = people

  const refreshScheduled = useCallback(() => {
    api<Scheduled>('scheduled')
      .then(setScheduled)
      .catch(() => {})
    api<KeptDraft[]>('kept')
      .then(setKeptDrafts)
      .catch(() => {})
    api<Reminder[]>('reminders')
      .then(setReminders)
      .catch(() => {})
  }, [])

  const refreshOutbox = useCallback(() => {
    api<Outbox>('outbox')
      .then(setOutbox)
      .catch(() => {})
  }, [])

  const refreshMuted = useCallback(() => {
    api<Muted[]>('muted')
      .then(setMuted)
      .catch(() => {})
  }, [])

  const refreshUnread = useCallback(() => {
    api<{ accounts: Record<string, number>; splits?: Record<string, Record<string, number>>; drafts?: Record<string, number>; replies?: Record<string, DraftReply[]>; feeds?: Record<string, number> }>('unread')
      .then((r) => (setUnread(r.accounts), setSplitUnread(r.splits ?? {}), setDraftCounts(r.drafts ?? {}), setDraftReplies(r.replies ?? {}), setFeedUnread(r.feeds ?? {})))
      .catch(() => {})
  }, [])

  const countUnread = useCallback((accountId: string, by: number) => setUnread((u) => ({ ...u, [accountId]: Math.max(0, (u[accountId] ?? 0) + by) })), [])

  // What is being written, and sent.
  const {
    composing,
    closed,
    outgoingOf,
    shownConversation,
    templates,
    setTemplates,
    refreshTemplates,
    saveTemplate,
    editDraft,
    reply,
    forwardAll,
    compose,
    composeWith,
    composeInWindow,
    showDraft,
    openWindow,
    startFrom,
    writeTo,
    writeLink,
    replyFromNotification,
    send,
    sendLater,
    openKept,
    editScheduled,
    closeComposer,
  } = useCompose({
    ...shared,
    forget: (undo) => (undos.current = undos.current.filter((u) => u !== undo)),
    identities,
    bodies,
    canOpenWindows: desktop.windows,
    writingAccount,
    current,
    openThread,
    openConversation,
    feedsCannot: (list, saying) => feedsCannot(list, saying),
    viewRole,
    latestLoad,
    load,
    refreshScheduled,
    refreshUnread,
    setMessages,
    askConversation: () => setConversationAsked((n) => n + 1),
    askSizes: () => askSizes((n) => n + 1),
  })

  // Handoff, on a Mac: the conversation read in the window in front is offered to the user's other devices, by its newest
  // message (server/handoff.js); reading none, nothing is.
  const handedOff = shownConversation ? ([...shownConversation].reverse().find((m) => m.messageId && !m.draft) ?? null) : null
  const handoffKey = handedOff ? `${handedOff.accountId} ${handedOff.messageId}` : ''
  useEffect(() => {
    if (!desktop.handoff) return
    const tell = () => {
      if (document.hasFocus()) api('reading', handedOff ? { accountId: handedOff.accountId, messageId: handedOff.messageId } : {}).catch(() => {})
    }
    tell()
    window.addEventListener('focus', tell)
    return () => window.removeEventListener('focus', tell)
  }, [handoffKey, desktop.handoff])

  // Closing the palette, a dialog or a menu gives focus back to what it was opened from.
  useEffect(() => focusBack(), [])

  useEffect(() => {
    refreshAccounts()
    refreshUnread()
    refreshScheduled()
    refreshMuted()
    refreshOutbox()
    call('GET /api/settings')
      .then(setSettings)
      .catch(() => {})
      .finally(() => setSettingsLoaded(true))
    api<Desktop>('desktop')
      .then(setDesktop)
      .catch(() => {})
    refreshTemplates()
  }, [refreshAccounts, refreshUnread, refreshScheduled, refreshMuted, refreshOutbox])

  // Which accounts there are: a label or color changed leaves the list as it is.
  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null

  useEffect(() => {
    if (accountIds) refreshIdentities()
  }, [accountIds, refreshIdentities])

  // An account removed takes its view with it; the feeds are no account. Without All accounts, the first account's inbox
  // stands in for theirs.
  useEffect(() => {
    if (view.account && view.account !== FEEDS && view.account !== CONTACTS && accounts && !accounts.some((a) => a.id === view.account)) setView({})
    else if (!view.account && !together && accounts && accounts.length > 1) setView({ account: accounts[0].id })
  }, [accounts, view.account, together])

  // Turned off in Settings, People leave the screen.
  useEffect(() => {
    if (!peopleOn && inContacts) setView({})
  }, [peopleOn, inContacts])

  // A feed unsubscribed from takes its view with it, to all feeds, or after the last one to the inbox.
  useEffect(() => {
    if (view.account !== FEEDS || !accounts) return
    const list = folders[FEEDS]
    if (!list) setView({})
    else if (view.folder && !list.some((f) => f.path === view.folder)) setView({ account: FEEDS })
  }, [folders, view, accounts])

  // New mail every minute, without moving the list under the reader, unless the list shows beside it; the server's events
  // bring it sooner where the host allows.
  useEffect(() => {
    const timer = setInterval(() => {
      refreshUnread()
      refreshScheduled()
      if ((!reading || listKept) && !search) load('merge')
    }, 60_000)
    return () => clearInterval(timer)
  }, [reading, listKept, search, load, refreshUnread, refreshScheduled])

  useServerEvents({
    accounts, settingsLoaded, foldersLoaded, writeTo, openLink, replyFromNotification, runCommand, sendLater,
    openWindow, send, viewRole, load, setDesktop, notify, bodies, setSafetyVersion, refreshUnread, reading,
    setConversationAsked, listKept, search, setOverlay, setReading, openMail, calendar, tasks, inboxFor,
    pendingOpen, setSearch, setSearchText, setView, people, refreshScheduled, refreshOutbox, refreshAccounts,
    refreshFolders, booking,
  })

  // A conversation's own window closes once it has shown it and it is gone, done, deleted or moved; a window opened at
  // one thing is named after it.
  useEffect(() => {
    if (!lone) return
    if (openThread) loneOpened.current = true
    else if (loneOpened.current) window.close()
  }, [lone, openThread])
  useEffect(() => {
    if (!focusedWindow || !arrived) return
    document.title = lone ? openThread?.subject || t('(no subject)') : calendarOpen ? t('Calendar') : tasksOpen ? t('Tasks') : inContacts ? t('People') : title
  })

  useEffect(() => {
    if (leavingSearch && !openThread) (setLeavingSearch(false), setSearch(''))
  }, [leavingSearch, openThread])

  /**
   * Fetches ahead the bodies of what is likely opened next, so that it shows at once: the conversation under the pointer,
   * the one selected or being read and those beside it, which J, K and marking done go to, then the top of the list.
   * Of each, the messages the reader opens: the unread ones and the newest.
   */
  function fetchAhead() {
    const near = [hovered.current, threads[index], threads[index + 1], threads[index - 1], ...threads.slice(0, 5)]
    bodies.ahead(near.flatMap((t) => (t && !t.latest.draft ? t.messages.filter((m) => !m.seen || m === t.latest) : [])))
  }
  useEffect(fetchAhead, [threads, index, bodies])

  function remember(undo: Undo) {
    undos.current = [...undos.current.slice(-19), undo]
  }

  async function undoLast() {
    const undo = undos.current.pop()
    if (!undo) return notify(t('Nothing to undo'))
    try {
      await undo.run()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Opens the conversation at a place in the list, at `at`, one of its messages, or else where it would. */
  function open(i: number, at?: string) {
    const thread = threads[i]
    if (!thread) return
    setStartAt(at ? { thread: thread.id, message: at } : undefined)
    setSelectedId(thread.latest.id)
    // A draft opens in the composer, to carry on writing it.
    if (thread.latest.draft || roleOf(thread.accountId, thread.folder) === 'drafts') return editDraft(thread.latest)
    setReading(true)
  }

  /** A click on a row: opens it, or a feed's item's page where Settings → Feeds has a click do that, which reads it. */
  function clickRow(i: number) {
    const thread = threads[i]
    if (!thread || !isFeed(thread) || settings.feedClick !== 'page' || !thread.latest.link) return open(i)
    setSelectedId(thread.latest.id)
    openInBrowser([thread])
    if (!thread.seen) flag([thread.latest], 'seen', true)
  }

  /**
   * Remove from calendar on a called-off invitation: the meeting goes from the calendar at once, without asking, and its
   * conversation, read and done with, is marked done, as Outlook takes its cancelling away with it.
   */
  function removeInvite(invite: Invite) {
    if (!invite.event) return
    const thread = openThread
    const done = thread && !isDoneless(thread) && !isFeed(thread)
    calendar.dialogs.actions.remove({ id: invite.event, summary: invite.summary, repeats: invite.repeats }, { now: true, then: done ? () => markDone([thread]) : undefined })
  }

  function showOriginal() {
    const m = (openThread && reader.current?.focused()) || current?.latest
    if (m) setOverlay({ name: 'source', summary: m })
  }

  // Files dragged over the window, where dropping them starts a message, or files of mail, which are imported into the
  // folder shown: then it says which, all over it.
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

  /** A dispatch: link, from Shortcuts or a script: the composer, a search or a folder, which leaves a message being written alone. */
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
    if ('message' in target) return setOverlay(null), setLone(focusedWindow), openMail(target.message.messageId, target.message.accountId)
    if ('view' in target && target.view.account === CONTACTS && !peopleOn) return notify(t('People are off: Settings → Views turns them on.'), false, 6000)
    setReading(false)
    if ('pick' in target) return setOverlay({ name: 'palette', text: target.pick })
    setOverlay(null)
    setView(target.view)
    if (target.search) searchFor(target.search)
    else closeSearch()
  }

  /** A command picked in the menu bar, as the palette runs it; the composer keeps its message, as it keeps its keys. */
  function runCommand(id: string) {
    if (id === 'palette') return setOverlay((o) => (o?.name === 'palette' ? null : { name: 'palette' }))
    if (composing) return
    setOverlay(null)
    // File → Save Search: says so when there is nothing to save, or it is saved already, where ⌘K leaves it out.
    if (id === 'save-search') return saveSearch()
    commandsRef.current.find((c) => c.id === id)?.run()
  }

  function readOnOpen(summary: Summary) {
    const when = settings.markRead ?? 'open'
    if (when === 'open') flag([summary], 'seen', true)
    else if (when === 'later') readLater.current.push(setTimeout(() => flag([summary], 'seen', true), 3000))
  }

  // Mail as files: printed, saved, and imported.
  const { quickLook, print, download, saveEml, saveMbox, withFiles, saveAttachments, importFolder, importFiles, importInput } = useMailFiles({
    notify,
    openThread,
    openConversation,
    reader,
    bodies,
    canSaveAll: desktop.saveAll,
    view,
    folders,
    refreshFolders,
    show,
    reload: () => latestLoad.current('merge'),
    clearToast: () => setToast(null),
  })

  function saveSettings(changes: Partial<Settings>) {
    setSettings((s) => ({ ...s, ...changes }))
    call('POST /api/settings', changes).catch((e) => notify(e.message))
  }

  // A tour once taken is noted, so Settings stops offering it; ⌘K still has it.
  useEffect(() => {
    if (touring && !settings.toursTaken?.includes(touring)) saveSettings({ toursTaken: [...(settings.toursTaken ?? []), touring] })
  }, [touring])

  /** Opens Settings on a section, and Accounts on adding one or on one account's settings. */
  function openSettings(section: Section, start?: Extract<Overlay, { name: 'settings' }>['start']) {
    setOverlay({ name: 'settings', section, start })
  }

  const { openAtLogin, updateDispatch, makeDefaultMailApp, saveWriting, saveIdentities, saveAccount } = settingsActions({
    setDesktop, notify, saveSettings, setSettings, refreshIdentities, settings, setAccounts, refreshAccounts,
  })

  // What is done with conversations, from the keys, the toolbar, the right-click menu and dragging.
  const {
    confirmed,
    remove,
    discardDrafts,
    move,
    mayMove,
    mayMark,
    isShared,
    snoozesHere,
    flag,
    star,
    toggleRead,
    markDone,
    isDoneless,
    hasDraft,
    hasAnswer,
    hasForward,
    isMuted,
    toggleMute,
    mailingListOf,
    toggleMuteList,
    muteListLabel,
    openPage,
    openInBrowser,
    spam,
    snooze,
    wakeOf,
    unsubscribe,
    dragRows,
    dragEnd,
    takesThreads,
    dropThreads,
    chooseFolder,
    isGmail,
    shownLabels,
    chooseLabels,
    rowMenu,
    closeRowMenu,
    openRowMenu,
    feedsCannot,
  } = useTriage({
    ...shared,
    folders,
    refreshFolders,
    refreshUnread,
    countUnread,
    setDraftCounts,
    setDraftReplies,
    refreshMuted,
    muted,
    draftReplies,
    scheduled,
    view,
    viewRole,
    viewKey,
    latestView,
    latestLoad,
    load,
    hold,
    threads,
    bulk: all,
    index,
    checked,
    setChecked,
    setMessages,
    setSelectedId,
    setConversation,
    setReading,
    openThread,
    openConversation,
    isOwn,
    roleOf,
    nameOf,
    bodies,
    canOpen: desktop,
    open,
    taskFrom: tasksOn ? (thread) => void tasks.taskFrom(thread) : undefined,
    unfollow: (ids) => feedOps.confirmUnfollow(ids),
  })

  /** ⌘K, reading a conversation that came through a mailing list: replying to it, and muting it. */
  function listCommands(): Command[] {
    const list = current && !isFeed(current) && mailingListOf(current)
    if (!current || !list) return []
    return [
      ...(list.post ? [{ id: 'reply-list', ...named('Reply to {list}', { list: list.name }), group: t('Actions'), keys: k('reply-list'), run: () => reply('list') }] : []),
      { id: 'mute-list', ...muteListLabel(current), group: t('Actions'), run: () => toggleMuteList(current) },
    ]
  }

  /** The message of the conversation read that R, A and F answer, if the reader has one chosen, and the text chosen in it. */
  const answering = () => (openThread ? reader.current?.answering() : undefined)

  /**
   * Send and mark done: the conversation a message answers or passes on is done as it goes, and Z, as it calls the message
   * back, puts the conversation back too, as does its not being sent.
   */
  function sendAndDone(draft: Draft, saved: Promise<Saved | undefined>, thread: Thread) {
    closed()
    let done: Undo | undefined
    markDone([threads.find((t) => t.id === thread.id) ?? thread], (undo) => (done = undo))
    send(draft, (draft, error) => (done?.run(), showDraft({ draft, error })), saved)
  }

  /** Refresh: the feeds are fetched again first, which the server otherwise does every half hour. */
  async function refresh() {
    if (inFeeds) await call('POST /api/feeds/refresh', view.folder && !roleOf(FEEDS, view.folder) ? { id: view.folder } : {}).catch((e) => notify(e.message))
    load()
    refreshUnread()
    if (inFeeds) refreshFolders().catch(() => {})
  }

  const sidebar = focusedWindow ? { ...settings.sidebar, hidden: true } : (settings.sidebar ?? {})
  function saveSidebar(changes: NonNullable<Settings['sidebar']>) {
    const next = { ...settings.sidebar, ...changes }
    setSettings((s) => ({ ...s, sidebar: next }))
    call('POST /api/settings', { sidebar: next }).catch((e) => notify(e.message))
  }
  const toggleSidebar = () => focusedWindow || saveSidebar({ hidden: !sidebar.hidden })
  const collapse = (id: string) => {
    const collapsed = sidebar.collapsed ?? []
    saveSidebar({ collapsed: collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id] })
  }

  // Where the conversation would get too narrow beside the person panel or the day, they show over it instead; in People,
  // the panel gives way where the list would have less than 312 px left.
  const cramped = !panelFits(dayShown ? sizeOf('day') : sizeOf('person'))
  const squeezed = room.width - sizeOf('person') < 312

  /**
   * The conversation of the message with this Message-ID, found among all mail, in `accountId` if it is known, over its
   * inbox, or with `split` that split of it, which leaving it goes back to.
   */
  function openMail(messageId: string, accountId?: string, split?: string) {
    const where = { ...inboxFor(accountId), ...(split && { split }) }
    const query = `rfc822msgid:${messageId}`
    pendingOpen.current = { id: '', accountId, messageId, where: listKey(where, query) }
    tasks.close()
    calendar.close()
    setView(where)
    searchFor(query)
    // The search shows what found it, but the keys go to the conversation, as after searching with ↵.
    setTimeout(() => (document.activeElement as HTMLElement | null)?.closest('.search') && (document.activeElement as HTMLElement).blur())
  }

  /** A view picked in the sidebar, which ends a search. */
  function show(next: View) {
    // The view picked may be the one under the calendar already, which then shows again.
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

  /** A message's conversation, found by the search `query` from All accounts, or without it from its account's inbox, so U goes back to that. */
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

  // Saved searches, and the splits of the inbox they make.
  const { searches, shownSaved, saveSearches, inboxView, splits, splitShown, splitsShown, showSplit, splitOff, makeSplit, doneWithAll, saveSearch, openSaved, filterIn, whereOf, commands: searchCommands } = useSearches({
    ...shared,
    folders,
    view,
    setView,
    search,
    searchText,
    settingsLoaded,
    refreshUnread,
    show,
    leave: () => (setReading(false), calendar.close()),
    searchFor,
    markDone,
  })

  const { showLabel, dismissWarning, goTo, openSearch, openFound, openEvent, searchAsSaid, closeSearch, searchTyped, short, cycleInbox } = appNavigation({
    together, setReading, show, settings, setSettings, notify, calendar, tasks, view, inContacts, inFeeds,
    accounts, folders, setOverlay, setLeavingSearch, setSearchText, search, openFrom, setAsking, searchFor,
    openThread, besideList, keepOpen, setSearch, setView, saveSettings,
  })

  /** Runs a shortcut, by its ID in keys.ts; returns whether it was one here. One the palette has runs as it would. */
  function runShortcut(id: string): boolean {
    return shortcut(id, {
      calendarOpen, calendarView, tasksOpen, tasksView, goTo, besideList, open, closeSearch, undoLast, answering,
      appearance, dictating, isFeed, calendarOn, tasksOn, newWindow, openHereInWindow, openSearch, personThread,
      shownPerson, splits, showSplit, saveSearch, search, lone, setOverlay, desktop, searchText, settings,
      openThread, step, extend, check, index, pickAll, setReading, targets, threads, reader, commandsRef, markDone,
      remove, spam, chooseFolder, chooseLabels, star, snooze, toggleRead, toggleMute, unsubscribe, openInBrowser,
      reply, forwardAll, compose, composeInWindow, openedOut, calendar, tasks, people, print,
    })
  }

  // Windows of their own, and the links that open them; what waits for servers that can't be reached.
  const { newWindow, linkOf, linkHere, openHereInWindow, commands: windowCommands } = windowLinks({ ...shared, view, search, current, calendarOn, calendarOpen, tasksOn, tasksOpen, peopleOn })
  const { showWaiting, cancelReminder, waitingCommands } = outboxActions({ ...shared, outbox, scheduled, refreshOutbox, refreshScheduled, editScheduled, reload: () => load('merge') })

  // Folders of the user's own and of feeds, made, changed and deleted from ⌘K and the sidebar's menus.
  const folderOps = folderActions({ ...shared, folders, refreshFolders, view, setView, show, load, feedMenu: (path) => feedOps.feedMenu(path), importFolder, importInput, download })
  const feedOps = feedActions({ ...shared, folders, refreshFolders, refreshUnread, askFolderName: folderOps.askFolderName, sidebar, saveSidebar, view, setView, show, load, bodies })

  useKeyboard({
    sequence, calendarOpen, tasksOpen, openThread, keymap, besideList, composing, runShortcut, accounts, overlay,
    calendar, tasks, setOverlay, tasksView, cycleInbox, calendarView, personThread, people, inContacts, checked,
    setChecked, movedUnder,
  })

  // The events the search finds too, over the mail it finds; none for feeds and people, which have none.
  const [foundEvents, setFoundEvents] = useState<Occurrence[]>([])
  const eventsSearched = search && !leavingSearch && calendar.calendarOn && !inFeeds && !inContacts ? search : ''
  useEffect(() => {
    if (!eventsSearched) return setFoundEvents([])
    let gone = false
    api<Occurrence[]>(`occurrences/search?${new URLSearchParams({ q: eventsSearched })}`).then(
      (events) => !gone && setFoundEvents(events),
      () => !gone && setFoundEvents([]),
    )
    return () => void (gone = true)
  }, [eventsSearched, calendar.calendarVersion])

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
  // An account's Trash, outside a search, offers Clear Trash over its list; all accounts' Trash, clearing all of them.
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
  const tagOf = (a: Account) => ({ label: short(a), hue: hueOf(a) })
  const picked = openThread ? 0 : all ? all.length : threads.filter((t) => checked.has(t.id)).length
  // What the toolbar's actions apply to, in the list.
  const listed = openThread ? [] : targets()
  const marksRead = listed.some((t) => !t.seen)
  const spamLabel = viewRole === 'spam' ? t('Not spam') : t('Spam')
  // What only mail can do leaves the toolbar and the palette among feed items.
  const mailOnly = openThread ? !isFeed(openThread) : !inFeeds && !inContacts
  // L labels conversations of Gmail accounts: the one open, or else the one shown or, in All accounts, any.
  const labelling = mailOnly && (openThread ? isGmail(openThread.accountId) : view.account ? isGmail(view.account) : accounts.some((a) => a.kind === 'google'))
  const openConversationLength = openThread ? (openConversation ?? openThread.messages).length : 0
  const feedOfView = inFeeds && folderOfView && !folderOfView.role ? folderOfView : undefined

  // The button at the header's end does what C does here: a new event in the calendar, a new task in Tasks, a new contact
  // in People, and a new message elsewhere.
  const fresh = calendarOpen
    ? { label: t('New event'), key: 'calendar-new', icon: <CalendarPlus size={17} />, run: () => runShortcut('calendar-new') }
    : tasksOpen
      ? { label: t('New task'), key: 'task-new', icon: <CirclePlus size={17} />, run: () => runShortcut('task-new') }
      : inContacts && !openThread
        ? { label: t('New contact'), key: 'compose', icon: <UserPlus size={17} />, run: people.newContact }
        : { label: t('Compose'), key: 'compose', icon: <SquarePen size={17} />, run: () => compose() }

  const commands: Command[] = appCommands({
    calendar, tasks, people, booking, searchCommands, feedOps, folderOps, compose, forwardAll, reply,
    composeInWindow, templates, startFrom, composing, openKept, editScheduled, openThread, current, targets,
    pickAll, oldestOnTop, isDoneless, markDone, star, toggleRead, remove, chooseFolder, chooseLabels, snooze, move,
    unsubscribe, isMuted, toggleMute, spam, openInBrowser, print, saveEml, withFiles, saveAttachments, saveMbox,
    importFolder, importInput, download, k, mailOnly, dictating, isFeed, answering, openSettings, windowCommands,
    calendarOn, tasksOn, elsewhere, peopleOn, inContacts, openSearch, undoLast, inFeeds, labelling, viewRole,
    listCommands, showOriginal, openConversationLength, refresh, saveSettings, feedOfView, sidebar, toggleSidebar,
    rail, personThread, personVisible, shownPerson, pane, updateDispatch, makeDefaultMailApp, together, show,
    desktop, settings, exposed, setBccRequest, bodies, setOverlay, setTouring, keptDrafts, scheduled, reminders,
    setView, folders, accounts, reader, waitingCommands, cancelReminder, notify,
  })
  commandsRef.current = commands

  const messageList = appList({
    splits, splitsShown, search, splitShown, splitUnread, inboxView, unread, k, showSplit, splitOff, threads,
    index, checked, picked, isOwn, accounts, view, tagOf, folderLabelOf, shownLabels, showLabel, inFeeds,
    feedIcons, viewRole, wakeOf, hasDraft, isDoneless, hasAnswer, hasForward, sizes, openedOut, open, tasks,
    loading, hasMore, title, searching, foundEvents, calendar, openEvent, doneWithAll, notify, setOverlay,
    trashesOfView, folderOps, clickRow, openRowMenu, hovered, fetchAhead, onCheck, dragRows, dragEnd, loadMore,
    markDone, star, remove,
  })
  // What a tour's steps ask as they are watched, the newest each time.
  tourState.current = {
    calendars: calendar.calendars.filter((c) => c.writable && !c.hidden).length,
    contacts: people.contacts?.length ?? null,
    contactFilter: people.contactFilter,
    search,
    searches: searches.length,
  }
  // A shortcut's first key, as the hints and the tours show it.
  const kb = (id: string) => k(id) && <kbd key={id}>{shown(k(id)!)}</kbd>
  const overlays = appOverlays({
    touring, setTouring, openSettings, kb, settings, calendarOn, tasksOn, tourLive, peopleOn, pane, saveSettings,
    folderOps, desktop, makeDefaultMailApp, overlay, commands, setOverlay, feedOps, tasks, confirmed, move, people,
    calendar, bookable, accounts, booking, notify, accountsOf, reply, folders, inboxView, makeSplit, searches,
    openFound, openAtLogin, updateDispatch, appearance, saveAccount, refreshAccounts, templates, saveWriting,
    setTemplates, setSettings, identities, saveIdentities, refreshFolders, refreshUnread, inFeeds, load, whereOf,
    saveSearches, filterIn, splitsShown, bodies, refreshTemplates, filesOver, importFolder, importInput,
    importFiles, composing, saveTemplate, closed, send, isFeed, isDoneless, sendAndDone, sendLater, closeComposer,
    openWindow, bccRequest, setExposed, toast, setToast, undoLast, rowMenu, closeRowMenu,
  })

  return appLayout({
    keymap, sizeOf, dropping, listWidth, listHeight, sidebar, accounts, folders, unread, outbox, waitingCommands,
    showWaiting, settings, feedUnread, draftCounts, splitsShown, view, inboxView, together, saveSidebar, show,
    collapse, openSettings, folderOps, desktop, linkOf, newWindow, setOverlay, feedOps, calendarOn, peopleOn,
    calendarOpen, calendar, tasksOn, tasksOpen, taskData, tasks, toggleSidebar, overlay, rail, takesThreads,
    dropThreads, searches, splitUnread, sash, setDragged, k, search, title, subtitle, elsewhere, openThread, lone,
    setReading, mailOnly, isDoneless, markDone, mayMove, remove, snoozesHere, snooze, mayMark, star, toggleRead,
    chooseFolder, isGmail, chooseLabels, isMuted, isShared, toggleMute, spamLabel, spam, reply, answering,
    inContacts, picked, all, threads, pickAll, setChecked, gathering, current, viewRole, listed, marksRead,
    labelling, index, unloaded, step, hasMore, personThread, personVisible, people, searchText, setSearchText,
    asking, shownSaved, inFeeds, searchAsSaid, searchTyped, openSaved, saveSearch, splitOff, closeSearch,
    openSearch, linkHere, openHereInWindow, fresh, measureRoom, besideList, pane, measured, cramped, squeezed,
    messageList, room, saveSettings, calendarView, bookable, tasksView, startAt, shownConversation, outgoingOf,
    identities, bodies, safetyVersion, dismissWarning, shownLabels, openConversation, showLabel, isFeed, reader,
    readOnOpen, trust, editDraft, discardDrafts, quickLook, saveAttachments, isMe, removeInvite, unsubscribe,
    openPage, openMail, kb, arrived, shownPerson, panelMax, dayShown, setDayShown, hint, overlays,
  })
}
