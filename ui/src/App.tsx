import {
  AppWindow,
  ArrowLeft,
  Bell,
  BellOff,
  CalendarPlus,
  Check,
  CircleCheck,
  CirclePlus,
  ChevronDown,
  ChevronUp,
  Clock,
  Command as CommandIcon,
  FolderInput,
  Forward,
  Mail,
  MailOpen,
  PanelLeftOpen,
  PanelRight,
  Reply,
  ReplyAll,
  Search,
  ShieldAlert,
  SquarePen,
  Star,
  Tag,
  Trash2,
  UserPlus,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react'
import type { AccountChanges } from './settings/AccountSettings'
import { SaveContactAccess } from './people/SaveContact'
import { NewContactSheet } from './people/NewContact'
import { Accounts } from './settings/Accounts'
import { About } from './settings/About'
import { applyAppearance } from './mail/appearance'
import { phrase, setLanguage, t, tn, useLanguage } from './i18n'
import { bodyStore } from './mail/bodies'
import { CalendarSettings, SubscribeCalendar } from './calendar/Calendars'
import { AddressBookSettings } from './people/AddressBooks'
import { Availability } from './calendar/Availability'
import { CalendarView } from './calendar/CalendarView'
import {
  accountName,
  api,
  CONTACTS,
  mboxUrl,
  events,
  FEEDS,
  hueOf,
  itemOf,
  shortName,
  type Account,
  type Updates,
  type Draft,
  type Folder,
  type Identity, type Invite,
  type Muted,
  type Outbox,
  type ListOrder,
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
import { Composer, carriesFiles } from './compose/Composer'
import { DayPanel } from './calendar/DayPanel'
import { SearchField } from './mail/SearchField'
import { SearchSettings } from './settings/SearchSettings'
import { splitsIn, splittable, unreadIn, withRecent } from './mail/searches'
import { SplitBanner, SplitSheet, SplitTabs } from './mail/Splits'
import { Contacts } from './people/Contacts'
import { emptyKindOf } from './components/EmptyArt'
import { FeedSettings } from './settings/Feeds'
import { AiSettings, AskMail, OFF, type Found } from './settings/Ai'
import { folderName, inOrder, roleName } from './mail/folders'
import { askGroupAddressesAgain } from './people/groups'
import { parseLink, resolveLink } from './links'
import { IdentitySettings } from './settings/Identities'
import { AutoReplySheet, FiltersSheet, NewFilterSheet } from './settings/Mailbox'
import { msOf, type Occurrence } from './calendar/calendar'
import { FoundEvents } from './calendar/FoundEvents'
import { focusBack } from './focusBack'
import { MessageList } from './mail/MessageList'
import { Confirm } from './components/Confirm'
import { named, Palette, type Command } from './components/Palette'
import { withWords } from './commandWords'
import { PersonPanel } from './people/PersonPanel'
import { Reader, type ReaderControl } from './mail/Reader'
import { AdvancedSettings, AppearanceSettings, GeneralSettings, NotificationSettings, SettingsWindow, ViewSettings, type Section } from './settings/Settings'
import { ServerSettings } from './settings/ServerSettings'
import { BookingSettings } from './calendar/BookingSettings'
import { ShortcutSettings } from './settings/KeySettings'
import { Shortcuts } from './components/Shortcuts'
import { ContextMenu } from './components/ContextMenu'
import { Sidebar, TOGETHER, type View } from './mail/Sidebar'
import { Sash } from './components/Sash'
import { Source } from './mail/Source'
import { Subscribe } from './mail/Subscribe'
import { draggingMail, droppedMail, MAIL_ACCEPT } from './mail/mailfiles'
import { asCommand, commanded, keymapOf, Keys, keyOf, lookup, shown, titled, type Place } from './keys'
import { computer, mac, system } from './platform'
import { hideSplash } from './splash'
import type { Thread } from './mail/threads'
import { Action, fitting, PickAll } from './mail/Toolbar'
import { Tooltip } from './components/Tooltip'
import { Tour, TOURS, type TourName } from './components/Tour'
import { When } from './components/When'
import { WritingSettings } from './settings/Writing'
import { TaskListSettings } from './tasks/TaskLists'
import { TaskStrip, TasksView } from './tasks/TasksView'
import { dueCount, taskMark } from './tasks/tasks'
import { feedActions } from './app/feeds'
import { ClearTrash, folderActions } from './app/folders'
import { outboxActions } from './app/outbox'
import { labelsOn, sizeKey, timeOf, type Overlay, type Shared, type Trash, type Undo } from './app/shared'
import { useOpenedOut } from './app/useOpenedOut'
import { aiTour, peopleTour, planningTour, searchTour, triageTour, windowTour, writingTour, yoursTour, type Live } from './app/tours'
import { useBooking } from './app/useBooking'
import { useCalendar } from './app/useCalendar'
import { useCompose } from './app/useCompose'
import { useMailFiles } from './app/useMailFiles'
import { useMailList, listKey } from './app/useMailList'
import { usePeople } from './app/usePeople'
import { useSearches } from './app/useSearches'
import { mailOf, useTasks } from './app/useTasks'
import { useTriage } from './app/useTriage'
import { windowLinks } from './app/windows'

type ServerEvent =
  | { type: 'link-safety' }
  | { type: 'mail'; accountId: string }
  // A notification clicked: its message, and the split of the inbox it went to, if any.
  | { type: 'open'; id: string; accountId?: string; messageId?: string | null; split?: string }
  | { type: 'scheduled' }
  | { type: 'outbox' }
  // An account changed by itself, as a shared mailbox when sending from it was refused.
  | { type: 'accounts' }
  | { type: 'notice'; text: string }
  // The Dispatch server answered, or didn't, as this Mac handed it what changed: booking may have come or gone.
  | { type: 'server' }
  | { type: 'update'; update: Updates }
  | { type: 'calendar' }
  | { type: 'address-books' }
  | { type: 'tasks' }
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
/** What happens when Dispatch asked to become the mail app and isn't yet: the system asks, or has the user pick it. */
const NOT_YET = {
  mac: phrase('macOS asks whether mail links should open in Dispatch'),
  windows: phrase('Pick Dispatch for MAILTO in Windows’ Default apps, which just opened'),
  linux: phrase('Your desktop kept its mail app: pick Dispatch in its Default Applications'),
}

/** What the app offers beyond the browser; see /api/desktop. */
type Desktop = { quickLook: boolean; mailApp: 'default' | 'other' | null; login: boolean | null; updates?: Updates | null; print: boolean; pdf: boolean; windows: boolean; filesKey?: string; open: boolean; keyring: boolean; saveAll?: boolean; spotlight?: boolean; handoff?: boolean; browser?: string | null }

// The folders the Go to shortcuts go to, by their role.
const GO_TO: Record<string, string> = {
  calendar: 'calendar',
  tasks: 'tasks',
  inbox: 'inbox',
  'go-starred': 'starred',
  'go-sent': 'sent',
  'go-drafts': 'drafts',
  'go-snoozed': 'snoozed',
  'go-archive': 'archive',
  'go-all': 'all',
  'go-spam': 'spam',
  'go-trash': 'trash',
}
/** What keys act on conversations with, which a held key doesn't repeat. */
const ONCE = new Set(['done', 'delete', 'spam', 'mute', 'snooze', 'move', 'label', 'unsubscribe', 'star', 'read', 'undo'])
// How long after the selection moved by itself, as the conversation selected left the list, those keys do nothing.
const SETTLING = 600
/** Each panel's standard size, and the least and most it can be dragged to, in pixels. */
const SIZES: Record<keyof Sizes, [standard: number, min: number, max: number]> = {
  sidebar: [232, 180, 400],
  list: [380, 280, 640],
  listHeight: [320, 140, 900],
  person: [288, 240, 480],
  day: [288, 240, 480],
  event: [340, 280, 560],
  tasks: [420, 280, 640],
}
// The least the calendar keeps beside an event opened in it.
const CALENDAR_WIDTH = 480
// The least a task's detail keeps beside the list in Tasks.
const TASK_DETAIL_WIDTH = 320
// The narrowest a conversation gets with the person panel or the day beside it, and with the list on its left; the
// lowest it gets under the list. With less room, the panel shows over it, and mail opens in the list's place.
const READER_WIDTH = 640
const READER_BESIDE_LIST = 520
const READER_BELOW_LIST = 300
// The sidebar as icons only, which it snaps to when dragged narrower than SIDEBAR_SNAP; between the two, no size reads well.
const SIDEBAR_RAIL = 60
const SIDEBAR_SNAP = 130
// The person panel dragged this much narrower than it goes hides, as with I; dragged back before letting go, it stays.
const PERSON_HIDE = 160
// The sidebar dragged this close to the window's edge hides, past its icons; the day this narrow closes.
const SIDEBAR_HIDE = 40
const DAY_HIDE = 160
// The list beside an open conversation dragged this narrow (or low) gives it its place, as with the reading pane off.
const LIST_HIDE = 160
const LIST_HEIGHT_HIDE = 70
/** At least `min`, at most `max`. */
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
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
      setAccounts(await api<Account[]>('accounts'))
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
    api<Record<string, Identity[]>>('identities')
      .then(async (found) => {
        setIdentities(found)
        if (!hasGoogle.current) return
        const { signatures } = await api<Settings>('settings')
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
    nameOf,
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
    api<Settings>('settings')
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
      calendar.refreshCalendars()
    } else if (event.type === 'tasks') {
      tasks.refreshTasks()
    } else if (event.type === 'address-books') {
      people.addressBooksChanged()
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

  async function openAtLogin(on: boolean) {
    try {
      const { login } = await api<{ login: boolean }>('desktop/login', { on })
      setDesktop((d) => ({ ...d, login }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Settings → General and ⌘K: look for an update, or restart into the one downloaded. What comes of it arrives as an 'update' event. */
  async function updateDispatch(action: 'check' | 'install') {
    try {
      const { updates } = await api<{ updates: Updates }>('desktop/updates', { action })
      setDesktop((d) => ({ ...d, updates }))
      if (updates.status === 'current') notify(t('Dispatch is up to date.'))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function makeDefaultMailApp() {
    try {
      const { mailApp } = await api<{ mailApp: Desktop['mailApp'] }>('desktop/mail-app', {})
      setDesktop((d) => ({ ...d, mailApp }))
      notify(mailApp === 'default' ? t('Mail links open in Dispatch now') : t(NOT_YET[system]))
    } catch (e) {
      notify((e as Error).message)
    }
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
    api('settings', changes).catch((e) => notify(e.message))
  }

  // A tour once taken is noted, so Settings stops offering it; ⌘K still has it.
  useEffect(() => {
    if (touring && !settings.toursTaken?.includes(touring)) saveSettings({ toursTaken: [...(settings.toursTaken ?? []), touring] })
  }, [touring])

  const saveWriting = (changes: Pick<Settings, 'signatures' | 'snippets'>) => saveSettings(changes)

  /** Opens Settings on a section, and Accounts on adding one or on one account's settings. */
  function openSettings(section: Section, start?: Extract<Overlay, { name: 'settings' }>['start']) {
    setOverlay({ name: 'settings', section, start })
  }

  function saveIdentities(changes: Pick<Settings, 'identities' | 'signatures'>) {
    setSettings((s) => ({ ...s, ...changes }))
    api('settings', changes)
      .then(refreshIdentities)
      .catch((e) => notify(e.message))
  }

  /** Saves an account's settings: what changed of the account, shown at once, and its signature. */
  async function saveAccount(id: string, { account, signature }: AccountChanges) {
    if (signature !== undefined) saveWriting({ signatures: { ...settings.signatures, [id]: signature } })
    if (!Object.keys(account).length) return
    setAccounts((list) => list && list.map((a) => (a.id === id ? { ...a, ...account } : a)))
    try {
      await api(`accounts/${id}`, account, 'PATCH')
      // The name mail goes with is the account's own identity's.
      if (account.name !== undefined) refreshIdentities()
    } catch (e) {
      notify((e as Error).message)
      refreshAccounts()
    }
  }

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
    if (inFeeds) await api('feeds/refresh', view.folder && !roleOf(FEEDS, view.folder) ? { id: view.folder } : {}).catch((e) => notify(e.message))
    load()
    refreshUnread()
    if (inFeeds) refreshFolders().catch(() => {})
  }

  const sidebar = focusedWindow ? { ...settings.sidebar, hidden: true } : (settings.sidebar ?? {})
  function saveSidebar(changes: NonNullable<Settings['sidebar']>) {
    const next = { ...settings.sidebar, ...changes }
    setSettings((s) => ({ ...s, sidebar: next }))
    api('settings', { sidebar: next }).catch((e) => notify(e.message))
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

  /** The inbox a message of `accountId` is listed in: All accounts', or without it its account's own. */
  const inboxFor = (accountId?: string): View => (accountId && !together ? { account: accountId } : {})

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

  /** A label clicked in the list or the reader: its list, as the sidebar shows it. */
  function showLabel(accountId: string, path: string) {
    setReading(false)
    show({ account: accountId, folder: path })
  }

  function trust(address: string) {
    const imagesFrom = [...new Set([...(settings.imagesFrom ?? []), address])]
    setSettings((s) => ({ ...s, imagesFrom }))
    api('settings', { imagesFrom }).catch((e) => notify(e.message))
    notify(t('Images from {sender} will show', { sender: address.replace(/^@/, '') }))
  }

  /** A message's warning dismissed for good: for it alone, by its Message-ID, or for its sender's mail, by their address. */
  function dismissWarning(how: { messageId: string } | { sender: string }) {
    const changes =
      'sender' in how
        ? { trustedSenders: [...new Set([...(settings.trustedSenders ?? []), how.sender])] }
        : { dismissedWarnings: [...new Set([...(settings.dismissedWarnings ?? []), how.messageId])] }
    setSettings((s) => ({ ...s, ...changes }))
    api('settings', changes).catch((e) => notify(e.message))
  }

  /** G and a key, as the sidebar picks: with several accounts a folder has to be picked per account, so the palette opens filtered to it. */
  function goTo(role: string) {
    if (role === 'calendar') return calendar.openCalendar()
    if (role === 'tasks') return tasks.openTasks()
    if (role === 'inbox') return show(view.account && !inContacts ? { account: view.account } : {})
    const candidates = inFeeds ? [FEEDS] : (accounts ?? []).filter((a) => !view.account || inContacts || a.id === view.account).map((a) => a.id)
    const found = candidates.flatMap((id) => (folders[id] ?? []).filter((f) => f.role === role).map((f) => ({ account: id, folder: f.path })))
    // Starred of several accounts, where some have no folder for it, is all their starred mail together: Gmail's folder
    // and the others' starred mail wherever it is.
    if (role === 'starred' && !inFeeds && candidates.length > 1 && found.length < candidates.length) show({ role })
    else if (found.length === 1) show(found[0])
    // From All accounts, theirs together, where it has it.
    else if (found.length > 1 && together && !inFeeds && (!view.account || inContacts) && TOGETHER.includes(role)) show({ role })
    // The palette finds folders by the names it shows them by.
    else if (found.length > 1) setOverlay({ name: 'palette', text: roleName(role) })
    // Starred, where the host has no folder for it, is the account's starred mail wherever it is; Snoozed, before the first
    // snooze makes it, is empty.
    else if (!inFeeds && ['starred', 'snoozed'].includes(role)) show(candidates.length === 1 ? { account: candidates[0], role } : { role })
    else notify(t('There is no {folder} folder.', { folder: roleName(role) }))
  }

  function openSearch() {
    setLeavingSearch(false)
    setSearchText(search)
  }

  /** A message Ask your mail answered from: its conversation, found by the search that found it, so U goes back to that; an event, in the calendar. */
  function openFound(found: Found) {
    setOverlay(null)
    if ('event' in found) return openEvent(found.event)
    openFrom(found.summary, found.query)
  }

  /** An event a search found, open in the calendar on its day. */
  const openEvent = (o: Occurrence) => calendar.showEvent(new Date(msOf(o.start)), o.id)

  /** A message's conversation, found by the search `query` from All accounts, or without it from its account's inbox, so U goes back to that. */
  function openFrom(summary: Summary, query: string) {
    const where = inboxFor(summary.accountId)
    pendingOpen.current = { id: summary.id, accountId: summary.accountId, messageId: summary.messageId, where: listKey(where, query) }
    setView(where)
    searchFor(query)
  }

  /** Search as you'd say it: `?` and words become one search in Dispatch's words, which the field then shows. */
  async function searchAsSaid(text: string) {
    setAsking(true)
    try {
      const { query } = await api<{ query: string }>('ai/query', { text })
      leaveContacts()
      searchFor(query)
      // As after ↵ on a search typed: the keys go to what it found, and / changes it.
      ;(document.activeElement as HTMLElement | null)?.closest('.search') && (document.activeElement as HTMLElement).blur()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setAsking(false)
    }
  }

  /**
   * Ends the search, back to the list it searched. A conversation read from what it found stays open: with the list
   * beside it, if that list has it too; otherwise the search ends as the conversation is left.
   */
  function closeSearch() {
    setSearchText(null)
    if (openThread && search && !besideList) return setLeavingSearch(true)
    keepOpen.current = openThread && search ? openThread.latest : null
    setLeavingSearch(false)
    setSearch('')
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

  /** People lists people, not mail: a search from there looks through all mail, as one from the calendar or Tasks does. */
  function leaveContacts() {
    if (inContacts) setView({})
  }

  /** A search typed, or picked from the recent ones: it searches, and is the newest of the recent searches. */
  function searchTyped(query: string) {
    setLeavingSearch(false)
    leaveContacts()
    setSearch(query)
    if (query) saveSettings({ recentSearches: withRecent(settings.recentSearches ?? [], query) })
  }

  const short = (a: Account) => shortName(a, accounts ?? [])

  /** Tab and ⇧Tab: the inbox of all accounts, then each account's, and round. */
  function cycleInbox(delta: number) {
    if (view.folder || view.role || search || inContacts || !accounts || accounts.length < 2) return
    const inboxes: View[] = [...(together ? [{}] : []), ...accounts.map((a) => ({ account: a.id }))]
    const at = inboxes.findIndex((v) => v.account === view.account)
    setView(inboxes[(at + delta + inboxes.length) % inboxes.length])
  }

  /** Runs a shortcut, by its ID in keys.ts; returns whether it was one here. One the palette has runs as it would. */
  function runShortcut(id: string): boolean {
    if (id.startsWith('calendar-') && calendarOpen) return Boolean(calendarView.current?.act(id))
    if (/^tasks?-/.test(id) && tasksOpen) return Boolean(tasksView.current?.act(id))
    if (GO_TO[id]) return goTo(GO_TO[id]), true
    // ⌘1 the inbox's own list, ⌘2 on its splits, while the list of an inbox they split shows.
    if (id.startsWith('split-')) {
      const n = Number(id.slice('split-'.length))
      if (!splits.length || search || openThread || (n > 1 && !splits[n - 2])) return false
      return showSplit(splits[n - 2]?.id), true
    }
    switch (id) {
      case 'next':
      case 'previous':
        if (lone) return false
        step(id === 'next' ? 1 : -1)
        return true
      case 'select-next':
      case 'select-previous':
        if (!openThread || besideList) extend(id === 'select-next' ? 1 : -1)
        return true
      case 'select':
        if (!openThread || besideList) check(index)
        return true
      case 'select-all':
        if (!openThread || besideList) pickAll()
        return true
      case 'open':
        if (!openThread) open(index)
        return true
      case 'back':
        // Esc closes find in the conversation before it leaves it.
        if (openThread && reader.current?.act('close-find')) return true
        if (lone) window.close()
        else if (openThread) setReading(false)
        else if (search) closeSearch()
        else return false
        return true
      case 'next-message':
      case 'previous-message':
      case 'page-down':
      case 'page-up':
      case 'open-all':
        return Boolean(openThread && reader.current?.act(id))
      case 'find-in':
        return Boolean(openThread && reader.current?.act('find'))
      case 'palette':
        setOverlay((o) => (o?.name === 'palette' ? null : { name: 'palette' }))
        return true
      case 'settings':
        setOverlay((o) => (o?.name === 'settings' ? null : { name: 'settings', section: 'general' }))
        return true
      case 'done':
        markDone(targets())
        return true
      case 'delete':
        remove(targets(), tn(targets().length, 'Deleted', '{n} deleted'))
        return true
      case 'spam':
        spam(targets())
        return true
      case 'move':
        chooseFolder(targets())
        return true
      case 'label':
        chooseLabels(targets())
        return true
      case 'star':
        star(targets())
        return true
      case 'snooze':
        snooze(targets())
        return true
      case 'read':
        toggleRead(targets())
        return true
      case 'mute':
        toggleMute(targets())
        return true
      case 'unsubscribe':
        unsubscribe(targets())
        return true
      case 'browser':
        openInBrowser(targets())
        return true
      case 'undo':
        undoLast()
        return true
      case 'reply':
      case 'reply-all':
      case 'reply-list':
      case 'forward':
        reply(id === 'reply' ? 'reply' : id === 'reply-all' ? 'all' : id === 'reply-list' ? 'list' : 'forward', false, answering())
        return true
      case 'forward-all':
        forwardAll()
        return true
      case 'compose':
        compose()
        return true
      case 'open-out':
      case 'fold-in':
        if ((openThread && !besideList) || (appearance.listing ?? 'row') !== 'messages' || !threads[index]) return false
        openedOut.toggle(threads[index], id === 'open-out')
        return true
      // ⌘D, reading: a reply, already listening.
      case 'dictate-reply':
        if (!openThread || !dictating || isFeed(openThread)) return false
        reply('reply', true, answering())
        return true
      case 'new-event':
        if (calendarOn) calendar.dialogs.actions.create()
        return calendarOn
      case 'new-task':
        if (tasksOn) tasks.actions.create()
        return tasksOn
      case 'task':
        return tasks.taskFrom(targets()[0])
      case 'compose-window':
        composeInWindow()
        return true
      case 'window-new':
        if (desktop.windows) newWindow()
        return desktop.windows
      case 'window-open':
        return desktop.windows && openHereInWindow()
      case 'search':
        if (lone) return false
        openSearch()
        return true
      case 'shortcuts':
        setOverlay({ name: 'shortcuts' })
        return true
      case 'about':
        setOverlay({ name: 'about' })
        return true
      case 'day-panel':
        calendar.toggleDay(openThread?.id)
        return true
      case 'person-panel':
        if (personThread) people.togglePerson()
        return Boolean(personThread)
      case 'person-into':
        return people.intoPerson()
      case 'person-previous':
      case 'person-next':
        people.stepPerson(id === 'person-next' ? 1 : -1)
        return Boolean(personThread)
      case 'person-menu':
        if (personThread) people.openPersonMenu(shownPerson)
        return Boolean(personThread)
      case 'print':
        if (openThread && desktop.print) print('print')
        return Boolean(openThread && desktop.print)
      // ⌘S, while searching: also when the search is saved already, to say so.
      case 'save-search':
        if (searchText === null && !search) return false
        saveSearch()
        return true
      // ⌘J: AI about the conversation read, or from the list, a question to all the mail; nothing while AI is off.
      case 'ai':
        if (!settings.ai?.ready) return false
        if (openThread) return Boolean(reader.current?.act('ai'))
        setOverlay({ name: 'ask' })
        return true
    }
    const command = commandsRef.current.find((c) => c.id === id)
    command?.run()
    return Boolean(command)
  }

  // Windows of their own, and the links that open them; what waits for servers that can't be reached.
  const { newWindow, linkOf, linkHere, openHereInWindow, commands: windowCommands } = windowLinks({ ...shared, view, search, current, calendarOn, calendarOpen, tasksOn, tasksOpen, peopleOn })
  const { showWaiting, cancelReminder, waitingCommands } = outboxActions({ ...shared, outbox, scheduled, refreshOutbox, refreshScheduled, editScheduled, reload: () => load('merge') })

  // Folders of the user's own and of feeds, made, changed and deleted from ⌘K and the sidebar's menus.
  const folderOps = folderActions({ ...shared, folders, refreshFolders, view, setView, show, load, feedMenu: (path) => feedOps.feedMenu(path), importFolder, importInput, download })
  const feedOps = feedActions({ ...shared, folders, refreshFolders, refreshUnread, askFolderName: folderOps.askFolderName, sidebar, saveSidebar, view, setView, show, load, bodies })

  // Swapped in as the screen changes rather than just after, so a key pressed as new mail shows acts on what is shown.
  useLayoutEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const pressed = keyOf(e)
      if (!pressed) return
      // The second key of a sequence, such as I after G, finishes it, whatever it is.
      const key = sequence.current ? `${sequence.current} ${pressed}` : pressed
      sequence.current = null
      const place = calendarOpen ? 'calendar' : tasksOpen ? 'tasks' : openThread ? 'reading' : 'list'
      const ctrl = asCommand(key)
      // With the list beside the conversation, the list's keys (X, ⇧J, ⌘A) work too, after those of reading.
      const keyIn = (p: Place) => lookup(keymap, key, p) ?? (ctrl && lookup(keymap, ctrl, p))
      const found = keyIn(place) ?? (place === 'reading' && besideList ? keyIn('list') : undefined)
      const inField = (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')
      // With ⌘ or ⌃, the palette opens over anything, settings over anything but the composer, and the sidebar from a field too.
      if (found === 'palette' && (commanded(key) || !(composing || inField))) {
        e.preventDefault()
        runShortcut(found)
        return
      }
      // The composer and dialogs handle their own keys.
      if (composing || !accounts?.length) return
      if (found === 'settings' && commanded(key)) {
        e.preventDefault()
        runShortcut(found)
        return
      }
      if (overlay || calendar.dialogs.open || tasks.dialogs.open) {
        if (e.key === 'Escape') setOverlay(null)
        return
      }
      // ⌘S saves the search typed, from its field too.
      if (inField && !((found === 'sidebar' || found === 'save-search') && commanded(key))) return
      // Where Tab does nothing of Dispatch's, as in an open conversation, it moves the focus as anywhere else.
      if (key === 'Tab' || key === '⇧Tab') {
        if (tasksOpen && key === 'Tab') {
          e.preventDefault()
          tasksView.current?.act('task-step')
        } else if (!tasksOpen && !openThread && !calendarOpen) {
          e.preventDefault()
          cycleInbox(e.shiftKey ? -1 : 1)
        }
        return
      }
      if (found === 'sequence') {
        e.preventDefault()
        sequence.current = key
        setTimeout(() => sequence.current === key && (sequence.current = null), 1500)
        return
      }
      if (key.includes(' ')) {
        e.preventDefault()
        if (found) runShortcut(found)
        return
      }
      if (calendarOpen) {
        if (key === 'Esc' ? calendarView.current?.act('calendar-close') : found && runShortcut(found)) e.preventDefault()
        return
      }
      if (tasksOpen) {
        if (key === 'Esc' ? tasksView.current?.act('task-close') : found && runShortcut(found)) e.preventDefault()
        return
      }
      // In the person panel, after ⇧I, its keys come first.
      const typed = e.shiftKey && /^[a-z]$/.test(e.key) ? e.key.toUpperCase() : e.key
      if (personThread && people.personRow !== null && people.onPersonKey(typed)) {
        e.preventDefault()
        return
      }
      if (personThread && people.personOver && key === 'Esc') {
        e.preventDefault()
        people.setPersonOver(false)
        return
      }
      // In People, its own keys come first.
      if (inContacts && !openThread && people.onContactsKey(typed)) {
        e.preventDefault()
        return
      }
      if (key === 'Esc') {
        if (checked.size && !openThread) setChecked(new Set())
        else if (!runShortcut('back')) return
        e.preventDefault()
        return
      }
      if (found && ONCE.has(found) && (e.repeat || Date.now() - movedUnder.current < SETTLING)) return e.preventDefault()
      if (found && runShortcut(found)) e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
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

  const commands: Command[] = withWords([
    { id: 'compose', label: t('Compose'), group: t('Actions'), keys: k('compose'), run: () => compose() },
    ...(openThread && mailOnly ? [{ id: 'forward-all', label: t('Forward the whole conversation'), group: t('Actions'), keys: k('forward-all'), run: forwardAll }] : []),
    ...(dictating
      ? [
          { id: 'dictate', label: t('Dictate a message'), group: t('Actions'), run: () => compose(true) },
          ...(openThread && !isFeed(openThread) ? [{ id: 'dictate-reply', label: t('Dictate a reply'), group: t('Actions'), keys: k('dictate-reply'), run: () => reply('reply', true, answering()) }] : []),
        ]
      : []),
    { id: 'voice-settings', label: t('Dictation settings'), group: t('Settings'), run: () => openSettings('writing') },
    ...(desktop.windows ? [{ id: 'compose-window', label: t('Compose in its own window'), group: t('Actions'), keys: k('compose-window'), run: composeInWindow }] : []),
    ...(desktop.windows ? windowCommands() : []),
    ...templates.map((template) => ({ id: `template ${template.id}`, ...named('New message from ;{name}', { name: template.name }), group: t('Templates'), run: () => startFrom(template) })),
    ...(calendarOn ? calendar.commands(openThread?.id) : [{ id: 'calendar-on', label: t('Turn on the calendar'), group: t('Calendar'), run: () => openSettings('views') }]),
    ...(tasksOn
      ? tasks.commands({
          fromConversation: !elsewhere && mailOnly && current ? () => void tasks.taskFrom(targets()[0]) : undefined,
          suggest: openThread && mailOnly && settings.ai?.ready ? () => void reader.current?.act('ai-tasks') : undefined,
        })
      : [{ id: 'tasks-on', label: t('Turn on Tasks'), group: t('Tasks'), run: () => openSettings('views') }]),
    ...(peopleOn ? [] : [{ id: 'people-on', label: t('Turn on People'), group: t('People'), run: () => openSettings('views') }]),
    ...(peopleOn ? [{ id: 'new-contact', label: t('New contact'), group: t('People'), keys: inContacts && !openThread ? k('compose') : undefined, run: people.newContact }] : []),
    ...(peopleOn ? [{ id: 'new-group', label: t('New group'), group: t('People'), run: people.newGroup }] : []),
    { id: 'address-books', label: t('Address books'), group: t('People'), run: () => openSettings('address-books') },
    ...booking.commands(Boolean(composing)),
    ...(composing && exposed ? [{ id: 'move-to-bcc', label: t('Move to Bcc'), group: t('Actions'), run: () => setBccRequest((n) => n + 1) }] : []),
    { id: 'search', label: t('Search'), group: t('Actions'), keys: k('search'), run: openSearch },
    ...searchCommands(),
    { id: 'undo', label: t('Undo'), group: t('Actions'), keys: k('undo'), run: undoLast },
    { id: 'select-all', label: t('Select all'), group: t('Actions'), keys: k('select-all'), run: () => pickAll() },
    // What E, S, ⇧U and # do to the conversations under the cursor or picked, as the row's menu has them.
    ...(current && (mailOnly || inFeeds)
      ? [
          ...(mailOnly && !targets().every(isDoneless) ? [{ id: 'done', label: t('Done'), group: t('Actions'), keys: k('done'), run: () => markDone(targets()) }] : []),
          { id: 'star', label: targets().some((t) => !t.starred) ? t('Star') : t('Unstar'), group: t('Actions'), keys: k('star'), run: () => star(targets()) },
          { id: 'read', label: targets().some((t) => !t.seen) ? t('Mark read') : t('Mark unread'), group: t('Actions'), keys: k('read'), run: () => toggleRead(targets()) },
          { id: 'delete', label: t('Delete'), group: t('Actions'), keys: k('delete'), run: () => remove(targets(), tn(targets().length, 'Deleted', '{n} deleted')) },
        ]
      : []),
    // Answering what is shown: the conversation read, or the one under the cursor.
    ...(mailOnly && current
      ? [
          { id: 'reply', label: t('Reply'), group: t('Actions'), keys: k('reply'), run: () => reply('reply', false, answering()) },
          { id: 'reply-all', label: t('Reply all'), group: t('Actions'), keys: k('reply-all'), run: () => reply('all', false, answering()) },
          { id: 'forward', label: t('Forward'), group: t('Actions'), keys: k('forward'), run: () => reply('forward', false, answering()) },
        ]
      : []),
    ...(mailOnly
      ? [
          { id: 'move', label: t('Move to folder'), group: t('Actions'), keys: k('move'), run: () => chooseFolder(targets()) },
          ...(labelling ? [{ id: 'label', label: t('Label'), group: t('Actions'), keys: k('label'), run: () => chooseLabels(targets()) }] : []),
          { id: 'snooze', label: viewRole === 'snoozed' ? t('Snooze until another time') : t('Snooze'), group: t('Actions'), keys: k('snooze'), run: () => snooze(targets()) },
          ...(viewRole === 'snoozed'
            ? [{ id: 'unsnooze', label: t('Unsnooze'), group: t('Actions'), run: () => move(targets(), 'inbox', tn(targets().length, 'Moved to Inbox', '{n} moved to Inbox')) }]
            : []),
          { id: 'unsubscribe', label: t('Unsubscribe'), group: t('Actions'), keys: k('unsubscribe'), run: () => unsubscribe(targets()) },
          { id: 'mute', label: current && targets().every(isMuted) ? t('Unmute') : t('Mute'), group: t('Actions'), keys: k('mute'), run: () => toggleMute(targets()) },
          ...listCommands(),
          ...(current ? [{ id: 'source', label: t('Show original'), group: t('Actions'), keys: k('source'), run: showOriginal }] : []),
          { id: 'spam', label: viewRole === 'spam' ? t('Not spam') : t('Mark as spam'), group: t('Actions'), keys: k('spam'), run: () => spam(targets()) },
        ]
      : []),
    ...(openThread ? [{ id: 'find-in', label: t('Find in the conversation'), group: t('Actions'), keys: k('find-in'), run: () => reader.current?.act('find') }] : []),
    ...(openThread && desktop.print
      ? [
          { id: 'print', label: t('Print'), group: t('Actions'), keys: k('print'), run: () => print('print') },
          ...(openConversationLength > 1 ? [{ id: 'print-message', label: t('Print this message'), group: t('Actions'), run: () => print('print', true) }] : []),
        ]
      : []),
    ...(openThread && desktop.pdf
      ? [
          { id: 'save-pdf', label: t('Save as PDF'), group: t('Actions'), keys: k('save-pdf'), run: () => print('pdf') },
          ...(openConversationLength > 1 ? [{ id: 'save-pdf-message', label: t('Save this message as PDF'), group: t('Actions'), run: () => print('pdf', true) }] : []),
        ]
      : []),
    ...(mailOnly && openThread
      ? [{ id: 'save-eml', label: openConversationLength > 1 ? t('Save this message as .eml') : t('Save as .eml'), group: t('Actions'), keys: k('save-eml'), run: saveEml }]
      : []),
    ...(mailOnly && openThread && withFiles()
      ? [
          {
            id: 'save-attachments',
            label: tn(bodies.ready(withFiles()!)?.attachments.length ?? 0, 'Save the attachment', 'Save all {n} attachments'),
            group: t('Actions'),
            keys: k('save-attachments'),
            run: () => saveAttachments(),
          },
        ]
      : []),
    ...(mailOnly && targets().length
      ? [
          {
            id: 'save-mbox',
            label: targets().length > 1 ? t('Save {n} conversations as mbox', { n: targets().length }) : t('Save conversation as mbox'),
            group: t('Actions'),
            keys: k('save-mbox'),
            run: () => saveMbox(targets()),
          },
        ]
      : []),
    ...(importFolder()
      ? [
          { id: 'import-mail', ...named('Import mail into {folder}', { folder: importFolder()!.name }), group: t('Folders'), keys: k('import-mail'), run: () => importInput.current?.click() },
          {
            id: 'export-folder',
            ...named('Export {folder} as mbox', { folder: importFolder()!.name }),
            group: t('Folders'),
            keys: k('export-folder'),
            run: () => download(mboxUrl({ account: importFolder()!.account, folder: importFolder()!.folder.path, name: importFolder()!.name })),
          },
        ]
      : []),
    ...(targets().some((thread) => thread.latest.link || thread.messages.some((m) => m.action ?? bodies.ready(m)?.action)) ? [{ id: 'browser', label: t('Open in the browser'), group: t('Actions'), keys: k('browser'), run: () => openInBrowser(targets()) }] : []),
    { id: 'refresh', label: t('Refresh'), group: t('Actions'), keys: k('refresh'), run: refresh },
    ...(inContacts
      ? []
      : [
          {
            id: 'list-order',
            label: inFeeds ? (oldestOnTop ? t('Show feeds newest first') : t('Show feeds oldest first')) : oldestOnTop ? t('Show mail newest first') : t('Show mail oldest first'),
            group: t('Actions'),
            run: () => {
              const order: ListOrder = oldestOnTop ? 'newest' : 'oldest'
              saveSettings(inFeeds ? { feedOrder: order } : { listOrder: order })
            },
          },
        ]),
    // Off, the feeds' commands give way to the one that turns them on.
    ...(settings.feeds
      ? [
          { id: 'subscribe', label: t('Subscribe to a feed'), group: t('Feeds'), run: () => setOverlay({ name: 'subscribe' }) },
          { id: 'new-feed-folder', label: t('New folder of feeds'), group: t('Feeds'), run: feedOps.newFeedFolder },
          { id: 'manage-feeds', label: t('Feed settings'), group: t('Feeds'), run: () => openSettings('feeds') },
          ...feedOps.commands(),
        ]
      : [{ id: 'feeds-on', label: t('Turn on feeds'), group: t('Feeds'), run: () => openSettings('feeds') }]),
    // Off, AI's commands give way to the one that turns it on.
    ...(settings.ai?.ready
      ? openThread && !isFeed(openThread)
        ? [
            { id: 'ai', label: t('Summarize this conversation'), group: t('Actions'), keys: k('ai'), run: () => reader.current?.act('ai') },
            { id: 'translate', label: t('Translate this message'), group: t('Actions'), run: () => reader.current?.act('translate') },
          ]
        : [
            ...(openThread ? [{ id: 'translate', label: t('Translate this item'), group: t('Actions'), run: () => reader.current?.act('translate') }] : []),
            { id: 'ai', label: t('Ask your mail'), group: t('Actions'), keys: k('ai'), run: () => setOverlay({ name: 'ask' }) },
          ]
      : []),
    settings.ai?.on
      ? { id: 'ai-settings', label: t('AI settings'), group: t('Settings'), run: () => openSettings('ai') }
      : { id: 'ai-on', label: t('Turn on AI'), group: t('Settings'), run: () => openSettings('ai') },
    ...(feedOfView ? [{ id: 'unfollow', ...named('Unsubscribe from {feed}', { feed: feedOfView.name }), group: t('Feeds'), run: () => feedOps.confirmUnfollow([feedOfView.path]) }] : []),
    { id: 'sidebar', label: sidebar.hidden ? t('Show sidebar') : t('Hide sidebar'), group: t('Actions'), keys: k('sidebar'), run: toggleSidebar },
    {
      id: 'sidebar-rail',
      label: rail ? t('Show the sidebar in full') : t('Show the sidebar as icons'),
      group: t('Actions'),
      run: () => saveSettings({ sidebar: { ...sidebar, hidden: false }, sizes: { ...settings.sizes, sidebar: rail ? undefined : SIDEBAR_RAIL } }),
    },
    ...(personThread ? [{ id: 'person-panel', label: personVisible ? t('Hide person panel') : t('Show person panel'), group: t('Actions'), keys: k('person-panel'), run: people.togglePerson }] : []),
    ...(shownPerson ? people.personCommands(shownPerson) : []),
    { id: 'settings', label: t('Settings'), group: t('Settings'), keys: k('settings'), run: () => openSettings('general') },
    { id: 'appearance', label: t('Appearance'), group: t('Settings'), run: () => openSettings('appearance') },
    { id: 'language', label: t('Language'), group: t('Settings'), run: () => openSettings('general') },
    { id: 'notifications', label: t('Notifications'), group: t('Settings'), run: () => openSettings('notifications') },
    { id: 'saved-searches', label: t('Saved searches'), group: t('Settings'), run: () => openSettings('searches') },
    ...(
      [
        ['off', t('Open mail in place of the list')],
        ['right', t('Open mail to the right of the list')],
        ['below', t('Open mail below the list')],
      ] as const
    )
      .filter(([where]) => where !== pane)
      .map(([where, label]) => ({
        id: `reading-pane-${where}`,
        label,
        group: t('Settings'),
        run: () => saveSettings({ appearance: { ...settings.appearance, readingPane: where } }),
      })),
    { id: 'shortcut-settings', label: t('Change keyboard shortcuts'), group: t('Settings'), run: () => openSettings('shortcuts') },
    ...(desktop.updates
      ? [
          desktop.updates.status === 'ready'
            ? { id: 'update-install', label: t('Restart to update Dispatch'), group: t('Settings'), run: () => updateDispatch('install') }
            : { id: 'update-check', label: t('Check for updates'), group: t('Settings'), run: () => updateDispatch('check') },
        ]
      : []),
    ...(desktop.mailApp === 'other' ? [{ id: 'mail-app', label: t('Make Dispatch the default mail app'), group: t('Settings'), run: makeDefaultMailApp }] : []),
    {
      id: 'account-settings',
      label: t('Account settings'),
      group: t('Settings'),
      run: () => folderOps.chooseAccounts(t('Settings for…'), ([a]) => openSettings('accounts', { name: 'settings', id: a.id })),
    },
    { id: 'accounts', label: t('Accounts'), group: t('Settings'), run: () => openSettings('accounts') },
    { id: 'add-account', label: t('Add account'), group: t('Settings'), run: () => openSettings('accounts', { name: 'email' }) },
    { id: 'writing', label: t('Signatures, snippets and templates'), group: t('Settings'), run: () => openSettings('writing') },
    { id: 'identities', label: t('Send-as addresses'), group: t('Settings'), run: () => openSettings('identities') },
    {
      id: 'autoreply',
      label: t('Auto-reply'),
      group: t('Settings'),
      run: () => folderOps.chooseAccounts(t('Auto-reply for…'), (list) => setOverlay({ name: 'autoreply', accountIds: list.map((a) => a.id) }), { all: true }),
    },
    { id: 'filters', label: t('Filters'), group: t('Settings'), run: () => setOverlay({ name: 'filters' }) },
    {
      id: 'new-filter',
      label: t('New filter'),
      group: t('Settings'),
      run: () => folderOps.chooseAccounts(t('New filter for…'), (list) => setOverlay({ name: 'new-filter', accountIds: list.map((a) => a.id) }), { all: true }),
    },
    ...folderOps.commands(),
    { id: 'shortcuts', label: t('Keyboard shortcuts'), group: t('Help'), keys: k('shortcuts'), run: () => setOverlay({ name: 'shortcuts' }) },
    { id: 'about', label: t('About Dispatch'), group: t('Help'), run: () => setOverlay({ name: 'about' }) },
    ...TOURS.map(([tour, label]) => ({ id: tour === 'window' ? 'tour' : `tour-${tour}`, label: t(label), group: t('Help'), run: () => setTouring(tour) })),
    ...waitingCommands(),
    ...keptDrafts.map((d) => ({
      id: `kept:${d.id}`,
      ...(d.to
        ? named('Open {subject} to {to}', { subject: d.subject || t('(no subject)'), to: d.to.replace(/[\s,]+$/, '') })
        : named('Open {subject}', { subject: d.subject || t('(no subject)') })),
      group: computer(d.error ? t('Kept on this Mac, not in Drafts yet: {error}', { error: d.error }) : t('Kept on this Mac, on its way to Drafts')),
      run: () => openKept(d.id),
    })),
    ...scheduled.sends
      .filter((s) => !s.soon)
      .map((s) => ({
        id: `send:${s.id}`,
        ...named('Edit {subject} to {to}', { subject: s.subject || t('(no subject)'), to: s.to.replace(/[\s,]+$/, '') }),
        group: s.error ? t('Not sent yet: {error}', { error: s.error }) : t('Scheduled for {time}', { time: timeOf(new Date(s.at)) }),
        run: () => editScheduled(s.id),
      })),
    ...reminders.map((r) => ({
      id: `remind:${r.id}`,
      ...named('Stop waiting for a reply to {subject}', { subject: r.subject || t('(no subject)') }),
      group: t('Back {time} if nobody answers', { time: timeOf(new Date(r.at)) }),
      run: () => cancelReminder(r.id),
    })),
    { id: 'inbox', label: t('Inbox'), group: t('All accounts'), keys: k('inbox'), run: () => setView({}) },
    ...(together
      ? TOGETHER.filter((role) => role !== 'inbox' && accounts.some((a) => folders[a.id]?.some((f) => f.role === role))).map((role) => ({
          id: `all:${role}`,
          label: roleName(role),
          group: t('All accounts'),
          run: () => show({ role }),
        }))
      : []),
    ...(peopleOn ? [{ id: 'contacts', label: t('People'), group: t('All accounts'), keys: k('contacts'), run: () => show({ account: CONTACTS }) }] : []),
    ...accounts.flatMap((a) => [
      ...(folders[a.id] ?? []).map((f) => ({
        id: `${a.id}:${f.path}`,
        label: folderName(f),
        group: accountName(a),
        run: () => setView(f.role === 'inbox' ? { account: a.id } : { account: a.id, folder: f.path }),
      })),
      // Starred, where the host has no folder for it: the account's starred mail, as G S shows it.
      ...(folders[a.id] && !folders[a.id].some((f) => f.role === 'starred')
        ? [{ id: `${a.id}:role:starred`, label: roleName('starred'), group: accountName(a), run: () => show({ account: a.id, role: 'starred' }) }]
        : []),
    ]),
    ...(folders[FEEDS] ?? []).map((f) => ({
      id: `${FEEDS}:${f.path}`,
      label: f.name,
      group: t('Feeds'),
      run: () => setView(f.role === 'inbox' ? { account: FEEDS } : { account: FEEDS, folder: f.path }),
    })),
  ])
  commandsRef.current = commands

  // The list, in place of the reader, or beside it where mail opens to its right or below it; over it, the splits of an
  // inbox as tabs, which stay while a split is empty or loads.
  const messageList = (
    <>
    {splits.length > 0 && splitsShown === 'tabs' && !search && (
      <SplitTabs
        splits={splits}
        current={splitShown?.id}
        unread={(split) => unreadIn(splitUnread, inboxView, split, unread)}
        keyOf={(n) => k(`split-${n}`) && shown(k(`split-${n}`)!)}
        onPick={showSplit}
        onAdd={() => splitOff()}
      />
    )}
    <MessageList
      threads={threads}
      index={index}
      checked={(t) => checked.has(t.id)}
      selecting={picked > 0}
      isOwn={isOwn}
      accountTag={accounts.length > 1 && !view.account ? (id) => {
            // A row of the feeds, still shown as the view changes, belongs to no account.
            const account = accounts.find((a) => a.id === id)
            return account ? tagOf(account) : undefined
          } : undefined}
      folderLabel={search ? (t) => (t.folder === (view.folder ?? 'INBOX') ? undefined : folderLabelOf(t.accountId, t.folder)) : undefined}
      labels={(t) => shownLabels(t.accountId, labelsOn(t.messages).filter((l) => !(t.folder === view.folder && l === view.folder)))}
      onLabel={(t, path) => showLabel(t.accountId, path)}
      feedIcon={inFeeds ? (t) => feedIcons.get(t.latest.feed ?? '') : undefined}
      wake={viewRole === 'snoozed' ? wakeOf : undefined}
      drafted={hasDraft}
      doneless={isDoneless}
      answered={hasAnswer}
      forwarded={hasForward}
      size={(t) => sizes[sizeKey(t)]}
      openedOut={{
        isOpen: openedOut.isOpen,
        messagesOf: openedOut.messagesOf,
        onToggle: openedOut.toggle,
        onOpenAt: (i, m) => open(i, m.id),
      }}
      task={(t) => {
        const task = tasks.taskOf(t)
        return task && taskMark(task)
      }}
      loading={loading}
      hasMore={hasMore}
      // “All done.” is for an inbox cleared by acting on it; Sent or Spam being empty is nothing to congratulate.
      empty={search ? t('Nothing matches.') : viewRole === 'inbox' && !inFeeds ? t('All done. {folder} is empty.', { folder: title }) : t('{folder} is empty.', { folder: title })}
      emptyKind={search ? 'search' : inFeeds ? 'folder' : emptyKindOf(viewRole)}
      found={searching && foundEvents.length > 0 && <FoundEvents events={foundEvents} calendars={calendar.calendars} onOpen={openEvent} />}
      banner={
        <>
          {splitShown && !search && (
            <SplitBanner
              split={splitShown}
              onDone={() => doneWithAll().catch((e) => notify(e.message))}
              onEdit={() => setOverlay({ name: 'settings', section: 'searches' })}
            />
          )}
          {trashesOfView.length > 0 && (
            <div className="list-banner">
              <span>{view.role ? t('Messages in every account’s Trash can be deleted for good.') : t('Messages in Trash can be deleted for good.')}</span>
              <button className="link" onClick={() => folderOps.clearTrash(trashesOfView)}>
                {view.role ? t('Clear Trash of all accounts') : t('Clear Trash')}
              </button>
            </div>
          )}
        </>
      }
      onOpen={clickRow}
      onMenu={openRowMenu}
      onHover={(t) => ((hovered.current = t), fetchAhead())}
      onCheck={onCheck}
      onDrag={dragRows}
      onDragEnd={dragEnd}
      onMore={loadMore}
      onDone={(t) => markDone([t])}
      onStar={(t) => star([t])}
      onDelete={(thread) => remove([thread], t('Deleted'))}
    />
    </>
  )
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
  return (
    <Keys.Provider value={keymap}>
    <div
      className={['app', mac && navigator.userAgent.includes('Electron') && 'electron', sizeOf('sidebar') === 0 && 'sidebar-hiding'].filter(Boolean).join(' ')}
      {...dropping}
      style={
        {
          '--sidebar-width': `${sizeOf('sidebar')}px`,
          '--list-width': `${listWidth}px`,
          '--list-height': `${listHeight}px`,
          '--person-width': `${sizeOf('person')}px`,
          '--day-width': `${sizeOf('day')}px`,
          '--event-width': `${sizeOf('event')}px`,
          '--tasks-width': `${sizeOf('tasks')}px`,
        } as CSSProperties
      }
    >
      {!sidebar.hidden && (
        <>
        <Sidebar
          accounts={accounts}
          folders={folders}
          unread={unread}
          offline={outbox.offline}
          waiting={waitingCommands().flatMap((c) => (c.accountId ? [c.accountId] : []))}
          onOffline={showWaiting}
          feeds={settings.feeds === true}
          feedFolders={folders[FEEDS]}
          feedUnread={feedUnread}
          drafts={draftCounts}
          view={splitsShown === 'sidebar' ? view : inboxView}
          together={together}
          addLine={!together && !sidebar.addDismissed}
          onDismissAdd={() => saveSidebar({ addDismissed: true })}
          collapsed={sidebar.collapsed ?? []}
          folderOrder={sidebar.folders ?? {}}
          onView={show}
          onCollapse={collapse}
          onOrderAccounts={(ids) => saveSidebar({ accounts: ids })}
          onOrderFolders={(id, paths) => saveSidebar({ folders: { ...sidebar.folders, [id]: paths } })}
          onSettings={(id) => openSettings('accounts', { name: 'settings', id })}
          folderMenu={folderOps.folderMenu}
          newWindow={
            desktop.windows
              ? (to) => {
                  const link = linkOf(to)
                  return link ? () => newWindow(link) : undefined
                }
              : undefined
          }
          onAdd={() => openSettings('accounts', { name: 'email' })}
          onSubscribe={() => setOverlay({ name: 'subscribe' })}
          onManageFeeds={() => openSettings('feeds')}
          onMoveFeed={feedOps.moveFeed}
          calendar={calendarOn}
          people={peopleOn}
          calendarOpen={calendarOpen}
          onCalendar={calendar.openCalendar}
          tasks={tasksOn}
          tasksOpen={tasksOpen}
          tasksDue={dueCount(taskData?.tasks ?? [])}
          onTasks={tasks.openTasks}
          onManageCalendars={() => openSettings('calendars')}
          onHide={toggleSidebar}
          settingsOpen={overlay?.name === 'settings'}
          onSettingsWindow={() => openSettings('general')}
          rail={rail}
          conversations={{ fits: takesThreads, onDrop: dropThreads }}
          splits={splitsShown === 'sidebar' ? (inbox) => splitsIn(searches, inbox).map((s) => ({ id: s.id, name: s.name, unread: unreadIn(splitUnread, inbox, s.id, unread) })) : undefined}
          inboxUnread={(inbox) => (splitsIn(searches, inbox).length ? unreadIn(splitUnread, inbox, '', unread) : undefined)}
        />
        <Sash
          label="sidebar"
          sizes="before"
          {...sash('sidebar')}
          snap={[
            { below: SIDEBAR_HIDE, to: 0 },
            { below: SIDEBAR_SNAP, to: SIDEBAR_RAIL },
          ]}
          onDone={(size) => (size === 0 ? (setDragged({}), saveSidebar({ hidden: true })) : sash('sidebar').onDone(size))}
        />
        </>
      )}
      <div className="content">
        <header ref={fitting} className="top">
          {sidebar.hidden && !focusedWindow && <Action icon={<PanelLeftOpen size={18} />} label={t('Show sidebar')} keys={k('sidebar')} onClick={toggleSidebar} />}
          {/* Where this is: the sidebar and the search field show it, so it shows only without them, but screen readers always hear it. */}
          <h1 className={sidebar.hidden && !search ? 'where' : 'visually-hidden'}>{calendarOpen ? t('Calendar') : tasksOpen ? t('Tasks') : title}</h1>
          {sidebar.hidden && !search && subtitle && !elsewhere && <span className="where-in muted">{subtitle}</span>}
          {elsewhere ? null : openThread ? (
            <div className="actions">
              {!lone && (
                <>
                  <Action icon={<ArrowLeft size={18} />} label={t('Back to {folder}', { folder: title })} keys={k('back')} onClick={() => setReading(false)} />
                  <span className="divider" />
                </>
              )}
              {/* What's done most comes first; after the divider, what's done now and then. */}
              {mailOnly && <Action icon={<Check size={18} />} label={t('Done')} keys={k('done')} disabled={isDoneless(openThread)} onClick={() => markDone([openThread])} />}
              <Action icon={<Trash2 size={18} />} label={t('Delete')} keys={k('delete')} disabled={!mayMove([openThread])} onClick={() => remove([openThread], t('Deleted'))} />
              {mailOnly && <Action icon={<Clock size={18} />} label={t('Snooze')} keys={k('snooze')} disabled={!mayMove([openThread]) && !snoozesHere([openThread])} onClick={() => snooze([openThread])} />}
              <Action icon={<Star size={18} className={openThread.starred ? 'star' : undefined} />} label={t('Star')} keys={k('star')} disabled={!mayMark([openThread], 'starred')} onClick={() => star([openThread])} />
              {mailOnly && tasksOn && <Action icon={<CircleCheck size={18} />} label={t('Task')} keys={k('task')} onClick={() => tasks.taskFrom(openThread)} />}
              <Action icon={<Mail size={18} />} label={t('Mark unread')} keys={k('read')} disabled={!mayMark([openThread], 'seen')} onClick={() => toggleRead([{ ...openThread, seen: true }])} />
              {mailOnly && (
                <span className="group occasional">
                  <span className="divider" />
                  <Action icon={<FolderInput size={18} />} label={t('Move to folder')} keys={k('move')} disabled={!mayMove([openThread])} onClick={() => chooseFolder([openThread])} />
                  {isGmail(openThread.accountId) && <Action icon={<Tag size={18} />} label={t('Label')} keys={k('label')} onClick={() => chooseLabels([openThread])} />}
                  <Action
                    icon={isMuted(openThread) ? <Bell size={18} /> : <BellOff size={18} />}
                    label={isMuted(openThread) ? t('Unmute') : t('Mute')}
                    keys={k('mute')}
                    disabled={!mayMove([openThread]) || isShared([openThread])}
                    onClick={() => toggleMute([openThread])}
                  />
                  <Action icon={<ShieldAlert size={18} />} label={spamLabel} keys={k('spam')} disabled={!mayMove([openThread])} onClick={() => spam([openThread])} />
                </span>
              )}
              {/* A narrow window keeps R, A and F, and the reply below the conversation. */}
              {mailOnly && (
                <span className="group optional">
                  <span className="divider" />
                  <Action icon={<Reply size={18} />} label={t('Reply')} keys={k('reply')} onClick={() => reply('reply', false, answering())} />
                  <Action icon={<ReplyAll size={18} />} label={t('Reply all')} keys={k('reply-all')} onClick={() => reply('all', false, answering())} />
                  <Action icon={<Forward size={18} />} label={t('Forward')} keys={k('forward')} onClick={() => reply('forward', false, answering())} />
                </span>
              )}
            </div>
          ) : inContacts ? null : (
            <div className="actions">
              <PickAll picked={picked} total={all ? all.length : threads.length} onPick={() => pickAll()} onClear={() => setChecked(new Set())} />
              {/* Until every conversation of the folder or search has come, ⌘A's count would be only the loaded ones. */}
              {picked > 0 && <span className="picked">{gathering ? t('Selecting all…') : t('{n} selected', { n: picked })}</span>}
              <span className="divider" />
              {/* In Drafts, Sent, Done, Spam or Trash, or with only such mail picked, there is nothing to mark done. */}
              {mailOnly && <Action icon={<Check size={18} />} label={t('Done')} keys={k('done')} disabled={!current || ['drafts', 'sent', 'all', 'archive', 'spam', 'trash'].includes(viewRole ?? '') || listed.every(isDoneless)} onClick={() => markDone(listed)} />}
              <Action icon={<Trash2 size={18} />} label={t('Delete')} keys={k('delete')} disabled={!current || !mayMove(listed)} onClick={() => remove(listed, tn(listed.length, 'Deleted', '{n} deleted'))} />
              {mailOnly && <Action icon={<Clock size={18} />} label={t('Snooze')} keys={k('snooze')} disabled={!current || (!mayMove(listed) && !snoozesHere(listed))} onClick={() => snooze(listed)} />}
              <Action icon={<Star size={18} className={listed.length && listed.every((t) => t.starred) ? 'star' : undefined} />} label={t('Star')} keys={k('star')} disabled={!current || !mayMark(listed, 'starred')} onClick={() => star(listed)} />
              <Action
                icon={marksRead ? <MailOpen size={18} /> : <Mail size={18} />}
                label={marksRead ? t('Mark read') : t('Mark unread')}
                keys={k('read')}
                disabled={!current || !mayMark(listed, 'seen')}
                onClick={() => toggleRead(listed)}
              />
              {mailOnly && (
                <span className="group occasional">
                  <span className="divider" />
                  <Action icon={<FolderInput size={18} />} label={t('Move to folder')} keys={k('move')} disabled={!current || !mayMove(listed)} onClick={() => chooseFolder(listed)} />
                  {labelling && <Action icon={<Tag size={18} />} label={t('Label')} keys={k('label')} disabled={!current} onClick={() => chooseLabels(listed)} />}
                  <Action icon={<ShieldAlert size={18} />} label={spamLabel} keys={k('spam')} disabled={!current || !mayMove(listed)} onClick={() => spam(listed)} />
                </span>
              )}
            </div>
          )}
          <span className="spacer" />
          {openThread && !elsewhere && (
            <div className="actions dispensable">
              {!lone && (
                <>
                  <span className="position">
                    {t('{n} of {total}', { n: index + 1, total: threads.length + unloaded })}
                  </span>
                  <Action icon={<ChevronUp size={18} />} label={t('Previous')} keys={k('previous')} disabled={index === 0} onClick={() => step(-1)} />
                  <Action icon={<ChevronDown size={18} />} label={t('Next')} keys={k('next')} disabled={index === threads.length - 1 && !hasMore} onClick={() => step(1)} />
                </>
              )}
              {personThread && <Action icon={<PanelRight size={18} />} label={personVisible ? t('Hide person') : t('Show person')} keys={k('person-panel')} onClick={people.togglePerson} />}
            </div>
          )}
          {lone ? null : searchText !== null ? (
            <SearchField
              text={searchText}
              onText={setSearchText}
              asking={asking}
              placeholder={t('Search, as in Gmail: from:, is:unread… or ? and words')}
              searches={searches}
              recent={settings.recentSearches ?? []}
              shown={shownSaved}
              savable={!shownSaved && !inFeeds && !inContacts && Boolean(search || searchText.trim())}
              saveKey={k('save-search')}
              onSubmit={(text = searchText) => {
                // Without AI, the words are read on this Mac.
                const said = text.trim().match(/^\?\s*(.+)/)?.[1]
                if (said) return void searchAsSaid(said)
                searchTyped(text.trim())
                ;(document.activeElement as HTMLElement)?.blur()
              }}
              onPick={(saved) => (openSaved(saved), (document.activeElement as HTMLElement)?.blur())}
              onSave={saveSearch}
              onSplit={splittable(view) && !inContacts && !shownSaved?.split && (search || searchText.trim()) ? () => splitOff((searchText || search).trim()) : undefined}
              onClose={closeSearch}
            />
          ) : (
            <Action icon={<Search size={18} />} label={t('Search')} keys={k('search')} onClick={openSearch} />
          )}
          {desktop.windows && !focusedWindow && (elsewhere || inContacts || openThread) && linkHere() && (
            <Action icon={<AppWindow size={18} />} label={t('Open in a new window')} keys={k('window-open')} className="dispensable" onClick={openHereInWindow} />
          )}
          <Action icon={<CommandIcon size={18} />} label={t('Commands')} keys={k('palette')} className="dispensable" onClick={() => setOverlay({ name: 'palette' })} />
          <button className="compose" title={titled(fresh.label, k(fresh.key))} aria-label={fresh.label} onClick={fresh.run}>
            {fresh.icon}
            <span className="dispensable">{fresh.label}</span>
          </button>
        </header>

        <div ref={measureRoom} className={['beside', besideList && `split ${pane}`, besideList && openThread && 'reading', measured && cramped && 'cramped', measured && squeezed && 'squeezed', sizeOf('person') === 0 && 'person-hiding', sizeOf('day') === 0 && 'day-hiding', (sizeOf('list') === 0 || sizeOf('listHeight') === 0) && 'list-hiding'].filter(Boolean).join(' ')}>
        <div className="panes">
        {besideList && <main className="listed">{messageList}</main>}
        {besideList && (
          <Sash
            label="list"
            down={pane === 'below'}
            sizes="before"
            {...(pane === 'below' ? sash('listHeight', room.height - READER_BELOW_LIST) : sash('list', room.width - READER_BESIDE_LIST))}
            snap={openThread ? [{ below: pane === 'below' ? LIST_HEIGHT_HIDE : LIST_HIDE, to: 0 }] : undefined}
            onDone={(size) =>
              size === 0
                ? (setDragged({}), saveSettings({ appearance: { ...settings.appearance, readingPane: 'off' } }))
                : sash(pane === 'below' ? 'listHeight' : 'list').onDone(size)
            }
          />
        )}
        <main>
          {calendarOpen ? (
            <CalendarView ref={calendarView} calendars={calendar.calendars} accounts={accounts} version={calendar.calendarVersion} actions={calendar.dialogs.actions}
              pending={calendar.dialogs.pending}
              onSettled={calendar.dialogs.settle}
              onManage={() => openSettings('calendars')}
              onBookingLink={bookable ? () => setOverlay({ name: 'booking-link' }) : undefined}
              tasks={tasks.calendarTasks}
              eventSash={sash('event', measured ? room.width - CALENDAR_WIDTH : undefined)}
            />
          ) : tasksOpen ? (
            <TasksView ref={tasksView} data={taskData} accounts={accounts} actions={tasks.actions} onOpenMail={tasks.openTaskMail} onPickList={tasks.chooseTaskList} onManage={() => openSettings('tasks')} onNewList={tasks.newTaskList} listMenu={tasks.taskListMenu} sash={sash('tasks', measured ? room.width - TASK_DETAIL_WIDTH : undefined)} />
          ) : openThread ? (
            <Reader
              key={openThread.id}
              startAt={startAt?.thread === openThread.id ? startAt.message : undefined}
              thread={openThread}
              conversation={shownConversation}
              sending={(m) => outgoingOf(m)?.state}
              account={accounts.find((a) => a.id === openThread.accountId)}
              aliases={identities[openThread.accountId]?.map((i) => i.email)}
              bodies={bodies}
              safetyVersion={safetyVersion}
              imagesFrom={settings.imagesFrom ?? []}
              dismissed={settings.dismissedWarnings ?? []}
              trustedSenders={settings.trustedSenders ?? []}
              onDismiss={dismissWarning}
              muted={isMuted(openThread)}
              labels={shownLabels(openThread.accountId, labelsOn(openConversation ?? openThread.messages))}
              onLabel={(path) => showLabel(openThread.accountId, path)}
              ai={settings.ai?.ready === true && !isFeed(openThread)}
              translate={settings.ai?.ready === true}
              voice={settings.voice}
              control={reader}
              // Fetched without being marked read, a message is marked read as it shows, later or not at all as Settings → General say.
              onLoaded={(summary, message) => {
                people.copied(summary, message.cc)
                calendar.inviteRead(openThread.id, message.invite)
                if (!summary.seen) readOnOpen(summary)
              }}
              onTrust={trust}
              onReply={(kind, to) => reply(kind, false, to)}
              onDraft={(m, now) => editDraft(m, now, false, openThread)}
              onDiscard={(m) => discardDrafts([m])}
              onQuickLook={desktop.quickLook ? quickLook : undefined}
              onSaveAll={saveAttachments}
              onFocused={people.focus}
              onPerson={people.clicked}
              onPersonMenu={isFeed(openThread) ? undefined : (p, at) => !isMe(p) && people.openPersonMenu(p, at)}
              onShowInvite={calendarOn ? calendar.showInvite : undefined}
              onRemoveInvite={calendarOn ? removeInvite : undefined}
              calendarVersion={calendar.calendarVersion}
              onUnsubscribe={() => unsubscribe([openThread])}
              onOpenLink={openPage}
              onOpenAs={desktop.open && mac ? openPage : undefined}
              opensBehind={settings.feedsBehind === true}
              onFindMail={(messageId) => openMail(messageId, openThread.accountId)}
              onShowEvent={calendarOn ? (start, id) => calendar.showEvent(new Date(start), id) : undefined}
              onSuggested={
                tasksOn && settings.ai?.ready && !isFeed(openThread)
                  ? {
                      make: async (s) => void (await tasks.actions.make({ title: s.title, due: s.due }, mailOf(openThread))),
                      edit: (s) => tasks.actions.create({ text: s.title, due: s.due, mail: mailOf(openThread) }),
                    }
                  : undefined
              }
              strip={(() => {
                const task = tasks.taskOf(openThread)
                return task && <TaskStrip task={task} lists={taskData?.lists ?? []} actions={tasks.actions} onOpen={() => tasks.showTask(task.id)} />
              })()}
            />
          ) : inContacts ? (
            <Contacts
              contacts={people.contacts}
              filter={people.contactFilter}
              shown={people.contactsShown}
              onShow={people.showContacts}
              onManage={() => openSettings('address-books')}
              index={people.contactAt}
              field={people.contactField}
              onFilter={people.filterContacts}
              onSelect={people.pickContact}
              onOpen={(c) => people.searchWith(`with:${c.address}`)}
              onWriteGroup={people.writeToGroup}
              onMenu={(c, at) => people.openPersonMenu({ name: c.name, address: c.address, inGroup: c.inGroup }, at)}
            />
          ) : besideList ? (
            <div className="empty">
              <span>{kb('open')} {t('Open the selected conversation here')}</span>
            </div>
          ) : arrived && !lone ? (
            messageList
          ) : (
            <div className="empty" />
          )}
        </main>
        </div>
        {personVisible && shownPerson && (inContacts ? !squeezed : !cramped || !measured) && (
          <Sash
            label="person panel"
            sizes="after"
            {...sash('person', panelMax)}
            snap={inContacts ? undefined : [{ below: PERSON_HIDE, to: 0 }]}
            onDone={(size) => (size === 0 ? (setDragged({}), people.setPersonOver(false), people.savePerson({ hidden: true })) : sash('person').onDone(size))}
          />
        )}
        {personVisible && shownPerson && (
          <PersonPanel
            person={shownPerson}
            people={people.peopleHere}
            info={people.personInfo}
            rows={people.personRows}
            accounts={accounts}
            isOwn={isMe}
            selected={people.personRow}
            over={people.personOver}
            always={inContacts}
            onPerson={(p) => people.pick(p.address!)}
            onWrite={() => people.writeToPerson()}
            onSearch={people.searchWith}
            onAllowed={people.askAgain}
            onMenu={(at) => people.openPersonMenu(shownPerson, at)}
            onOpen={people.openPersonRow}
            onCopy={people.copyAddress}
            onQuickLook={desktop.quickLook ? people.quickLookPersonFile : undefined}
          />
        )}
        {dayShown && !elsewhere && (!cramped || !measured) && (
          <Sash
            label="day"
            sizes="after"
            {...sash('day', panelMax)}
            snap={[{ below: DAY_HIDE, to: 0 }]}
            onDone={(size) => (size === 0 ? (setDragged({}), setDayShown(null)) : sash('day').onDone(size))}
          />
        )}
        {dayShown && !elsewhere && (
          <DayPanel
            day={dayShown}
            proposed={calendar.invitedIn(openThread?.id)}
            calendars={calendar.calendars}
            accounts={accounts}
            version={calendar.calendarVersion}
            actions={calendar.dialogs.actions}
            pending={calendar.dialogs.pending}
            onSettled={calendar.dialogs.settle}
            onDay={setDayShown}
            onClose={() => setDayShown(null)}
            tasks={tasks.calendarTasks}
          />
        )}
        </div>

        {calendarOpen ? (
          <footer className="hints">
            {hint(t('Commands'), 'palette')}
            {hint(t('Back, ahead'), 'calendar-back', 'calendar-ahead')}
            {hint(t('Today'), 'calendar-today')}
            {hint(t('Events'), 'calendar-next', 'calendar-previous')}
            {hint(t('Day, week, month, agenda'), 'calendar-day', 'calendar-week', 'calendar-month', 'calendar-agenda')}
            {hint(t('New event'), 'calendar-new')}
            {hint(t('Shortcuts'), 'shortcuts')}
          </footer>
        ) : tasksOpen ? (
          <footer className="hints">
            {hint(t('Done'), 'task-done')}
            {hint(t('Another day'), 'task-due')}
            {hint(t('Another list'), 'task-list')}
            {hint(t('Delete'), 'task-delete')}
            {hint(t('Actions'), 'task-menu')}
            <span>
              <kbd>↵</kbd> {t('Edit')}
            </span>
            <span>
              <kbd>Tab</kbd> {t('Make a step')}
            </span>
            {hint(t('Its conversation'), 'task-mail')}
            {hint(t('New task'), 'task-new')}
            {hint(t('Today, upcoming, anytime, lists'), 'tasks-today', 'tasks-upcoming', 'tasks-anytime', 'tasks-lists')}
          </footer>
        ) : inContacts && !openThread ? (
          <footer className="hints">
            {hint(t('Commands'), 'palette')}
            <span><kbd>C</kbd> {t('New contact')}</span>
            <span><kbd>↵</kbd> {t('All mail')}</span>
            <span><kbd>.</kbd> {t('Actions')}</span>
            <span><kbd>/</kbd> {t('Find')}</span>
            {hint(t('Shortcuts'), 'shortcuts')}
          </footer>
        ) : (
          <footer className="hints">
            {hint(t('Commands'), 'palette')}
            {hint(t('Compose'), 'compose')}
            {hint(t('Done'), 'done')}
            {mailOnly && hint(t('Snooze'), 'snooze')}
            {hint(t('Select'), 'select')}
            {hint(t('Undo'), 'undo')}
            {hint(t('Search'), 'search')}
            {hint(t('Shortcuts'), 'shortcuts')}
          </footer>
        )}
      </div>

      {touring && (
        <Tour
          key={touring}
          steps={(() => {
            // A step's button that opens Settings or a sheet ends the tour, which would wait behind it.
            const leaving = (go: () => void) => () => (setTouring(null), go())
            const setUpAi = leaving(() => openSettings('ai'))
            switch (touring) {
              case 'ai':
                return aiTour({ kb, aiReady: settings.ai?.ready === true, setUp: setUpAi })
              case 'triage':
                return triageTour({ kb })
              case 'writing':
                return writingTour({ kb })
              // Setting up what a tour needs to show, a calendar or an address book, keeps the tour, which waits for it.
              case 'planning':
                return planningTour({ kb, calendar: calendarOn, tasks: tasksOn, live: tourLive, addCalendar: () => openSettings('calendars'), reminders: leaving(() => openSettings('tasks')) })
              case 'search':
                return searchTour({ kb, aiReady: settings.ai?.ready === true, live: tourLive, setUpAi, searches: leaving(() => openSettings('searches')) })
              case 'people':
                return peopleTour({ kb, people: peopleOn, live: tourLive, addressBooks: () => openSettings('address-books') })
              case 'yours':
                return yoursTour({
                  kb,
                  beside: pane !== 'off',
                  toggleBeside: () => saveSettings({ appearance: { ...settings.appearance, readingPane: pane === 'off' ? 'right' : 'off' } }),
                  newFolder: () => folderOps.newFolder(),
                  settings: (section) => leaving(() => openSettings(section))(),
                })
              default:
                return windowTour({ kb, makeDefault: desktop.mailApp === 'other' ? makeDefaultMailApp : undefined })
            }
          })()}
          onClose={() => setTouring(null)}
        />
      )}
      {overlay?.name === 'palette' && (
        // A command that opens another palette, such as a list of folders, starts it afresh, not with what was typed for the first.
        <Palette
          key={overlay.placeholder ?? ''}
          commands={overlay.commands ?? commands}
          initial={overlay.text}
          placeholder={overlay.placeholder}
          typed={overlay.typed}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'when' && <When title={overlay.title} choices={overlay.choices} onPick={overlay.onPick} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'shortcuts' && <Shortcuts onClose={() => setOverlay(null)} onChange={() => openSettings('shortcuts')} />}
      {overlay?.name === 'about' && <About onClose={() => setOverlay(null)} />}
      {overlay?.name === 'source' && <Source summary={overlay.summary} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'subscribe' && <Subscribe onDone={feedOps.followed} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'delete-folder' && folderOps.deleteFolderDialog(overlay, () => setOverlay(null))}
      {overlay?.name === 'delete-task-list' && tasks.deleteListDialog(overlay.list, () => setOverlay(null))}
      {overlay?.name === 'delete-for-good' && (
        <Confirm
          title={tn(overlay.messages, 'Delete {n} message for good?', 'Delete {n} messages for good?')}
          detail={tn(overlay.messages, 'It is in Trash already, so it goes for good. This can’t be undone.', 'They are in Trash already, so they go for good. This can’t be undone.')}
          confirm={t('Delete for good')}
          cancel={t('Keep')}
          danger
          onConfirm={() => (confirmed(overlay.threads), move(overlay.threads, 'trash', tn(overlay.messages, 'Deleted {n} message for good', 'Deleted {n} messages for good')))}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'confirm-bulk' && (
        <Confirm
          title={overlay.title}
          detail=""
          confirm={overlay.confirm}
          cancel={t('Cancel')}
          onConfirm={overlay.run}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'clear-trash' && <ClearTrash trashes={overlay.trashes} onConfirm={() => folderOps.confirmClearTrash(overlay.trashes)} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'save-contact' && (
        <SaveContactAccess
          account={overlay.account}
          name={overlay.person.name || overlay.person.address!}
          error={overlay.error}
          onAllowed={() => (setOverlay(null), people.saveToContacts(overlay.person, overlay.account, overlay.organization))}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'new-contact' && (
        <NewContactSheet places={people.contactPlaces()} start={overlay.start} onSave={people.saveNewContact} onManage={() => openSettings('address-books')} onClose={() => setOverlay(null)} />
      )}
      {calendar.dialogs.element}
      {tasks.dialogs.element}
      {overlay?.name === 'booking-link' && bookable && (
        <Availability
          copying
          to={[]}
          accountId={accounts[0]?.id ?? ''}
          ownLink={bookable.personal.open ? bookable.url : null}
          onCopyOwn={() => (setOverlay(null), booking.copyBookingLink())}
          onInsert={(text) => {
            setOverlay(null)
            navigator.clipboard
              .writeText(text)
              .then(() => notify(t('Copied a booking link')))
              .catch((e) => notify(e.message))
          }}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'subscribe-calendar' && <SubscribeCalendar onDone={(c) => (calendar.refreshCalendars(), notify(t('Subscribed to {feed}', { feed: c.name })))} onClose={() => openSettings('calendars')} />}
      {overlay?.name === 'autoreply' && (
        <AutoReplySheet
          accounts={accountsOf(overlay.accountIds)}
          all={accounts}
          onSaved={(reply, count) =>
            notify(
              count > 1
                ? reply.enabled
                  ? t('Auto-reply on for {n} accounts', { n: count })
                  : t('Auto-reply off for {n} accounts', { n: count })
                : reply.enabled
                  ? t('Auto-reply on')
                  : t('Auto-reply off'),
            )
          }
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'filters' && (
        <FiltersSheet
          accounts={overlay.accountIds ? accountsOf(overlay.accountIds) : accounts}
          folders={folders}
          onNew={(a) => setOverlay({ name: 'new-filter', accountIds: [a.id] })}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'split' && <SplitSheet inbox={inboxView} query={overlay.query} onSplit={makeSplit} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'new-filter' && (
        <NewFilterSheet
          accounts={accountsOf(overlay.accountIds)}
          all={accounts}
          folders={folders}
          searches={searches}
          query={overlay.query}
          onSaved={(count) => notify(count > 1 ? t('Filter added to {n} accounts', { n: count }) : t('Filter added'))}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'ask' && <AskMail onOpen={openFound} onClose={() => setOverlay(null)} voice={settings.voice} />}
      {overlay?.name === 'settings' && (
        <SettingsWindow section={overlay.section} hidden={bookable ? [] : ['booking']} onSection={(section) => openSettings(section)} onClose={() => (setOverlay(null), booking.refreshBooking())}>
          {overlay.section === 'general' && (
            <GeneralSettings settings={settings} mailApp={desktop.mailApp} login={desktop.login} updates={desktop.updates ?? null} keyring={desktop.keyring} spotlight={desktop.spotlight} onMakeDefault={makeDefaultMailApp} onLogin={openAtLogin} onUpdates={updateDispatch} onSave={saveSettings} />
          )}
          {overlay.section === 'notifications' && <NotificationSettings settings={settings} accounts={accounts} onSave={saveSettings} />}
          {overlay.section === 'appearance' && <AppearanceSettings appearance={settings.appearance ?? {}} single={accounts.length < 2} onChange={(appearance) => saveSettings({ appearance })} />}
          {overlay.section === 'shortcuts' && <ShortcutSettings keys={settings.keys} onSave={(keys) => saveSettings({ keys })} />}
          {overlay.section === 'accounts' && (
            <Accounts
              accounts={accounts}
              start={overlay.start}
              signatures={settings.signatures ?? {}}
              onMailbox={(accountId, sheet) => setOverlay(sheet === 'autoreply' ? { name: 'autoreply', accountIds: [accountId] } : { name: 'filters', accountIds: [accountId] })}
              onSave={saveAccount}
              onChanged={refreshAccounts}
            />
          )}
          {overlay.section === 'calendars' && (
            <CalendarSettings accounts={accounts} onSubscribe={() => setOverlay({ name: 'subscribe-calendar' })} onChanged={() => (calendar.refreshCalendars(), refreshAccounts())} />
          )}
          {overlay.section === 'address-books' && <AddressBookSettings accounts={accounts} onChanged={people.addressBooksChanged} />}
          {overlay.section === 'tasks' && <TaskListSettings accounts={accounts} onChanged={() => (tasks.refreshTasks(), refreshAccounts())} onManageCalendars={() => openSettings('calendars')} />}
          {overlay.section === 'writing' && (
            <WritingSettings
              accounts={accounts}
              settings={settings}
              templates={templates}
              onSave={saveWriting}
              onSpellcheck={(spellcheck) => saveSettings({ spellcheck })}
              onTemplates={setTemplates}
              onVoice={(voice) => setSettings((s) => ({ ...s, voice }))}
            />
          )}
          {overlay.section === 'identities' && <IdentitySettings accounts={accounts} identities={identities} settings={settings} onSave={saveIdentities} />}
          {overlay.section === 'views' && (
            <ViewSettings
              settings={settings}
              onSave={saveSettings}
              onManageCalendars={() => openSettings('calendars')}
              onManageAddressBooks={() => openSettings('address-books')}
              onUnblock={(address) => people.unblockPerson(address)}
            />
          )}
          {overlay.section === 'feeds' && (
            <FeedSettings
              on={settings.feeds === true}
              onTurn={feedOps.turnFeeds}
              behind={settings.feedsBehind === true}
              browser={desktop.browser ?? null}
              order={settings.feedOrder ?? 'newest'}
              onOrder={(feedOrder) => saveSettings({ feedOrder })}
              click={settings.feedClick ?? 'read'}
              onClick={(feedClick) => saveSettings({ feedClick })}
              // Only macOS opens a page without bringing the browser forward.
              onBehind={desktop.open && mac ? (feedsBehind) => saveSettings({ feedsBehind }) : undefined}
              onSubscribe={() => setOverlay({ name: 'subscribe' })}
              onChanged={() => (refreshFolders().catch(() => {}), refreshUnread(), inFeeds && load('merge'))}
            />
          )}
          {overlay.section === 'searches' && (
            <SearchSettings
              searches={searches}
              whereOf={whereOf}
              onSave={saveSearches}
              onFilter={(s) => filterIn(s)}
              splitsShown={splitsShown}
              onSplitsShown={(shown) => saveSettings({ splitsShown: shown })}
            />
          )}
          {overlay.section === 'advanced' && (
            <AdvancedSettings
              settings={settings}
              accounts={accounts}
              onSave={saveSettings}
              // Signed and encrypted mail reads otherwise with a certificate, or without.
              onCertificate={() => (bodies.forgetSecured(), refreshAccounts())}
              onImported={(shown) => (setSettings(shown), refreshAccounts(), refreshTemplates())}
            />
          )}
          {overlay.section === 'booking' && <BookingSettings onCopy={booking.copyBookingLink} />}
          {overlay.section === 'server' && <ServerSettings />}
          {overlay.section === 'ai' && <AiSettings state={settings.ai ?? OFF} accounts={accounts} onChange={(ai) => setSettings((s) => ({ ...s, ai }))} onTour={settings.toursTaken?.includes('ai') ? undefined : () => (setOverlay(null), setTouring('ai'))} />}
        </SettingsWindow>
      )}
      {filesOver && (
        <div className="files-over" aria-hidden>
          {filesOver === 'import' ? t('Drop to import into {folder}', { folder: importFolder()?.name ?? '' }) : t('Drop to write a message with them')}
        </div>
      )}
      <input
        ref={importInput}
        type="file"
        multiple
        hidden
        accept={MAIL_ACCEPT}
        aria-label={t('Mail to import')}
        onChange={(e) => {
          importFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      {composing && (
        <Composer
          key={composing.draft.kept}
          draft={composing.draft}
          attaching={composing.attaching}
          error={composing.error}
          accounts={accounts}
          identities={identities}
          signatures={settings.signatures ?? {}}
          snippets={settings.snippets ?? []}
          ai={settings.ai?.ready === true}
          voice={settings.voice}
          listen={composing.listen}
          onVoice={(voice) => setSettings((s) => ({ ...s, voice }))}
          onVoiceSettings={() => openSettings('writing')}
          spellcheck={settings.spellcheck !== false}
          templates={templates}
          onSaveTemplate={saveTemplate}
          onSend={(draft, saved) => (closed(), send(draft, undefined, saved))}
          onSendAndDone={composing.thread && !isFeed(composing.thread) && !isDoneless(composing.thread) ? (draft, saved) => sendAndDone(draft, saved, composing.thread!) : undefined}
          onSendLater={(draft, at, saved) => (closed(), sendLater(draft, at, undefined, saved))}
          onClose={closeComposer}
          onPopOut={desktop.windows ? (draft) => (closed(), openWindow(draft)) : undefined}
          bookingLink={bookable?.personal.open ? bookable.url : null}
          shareRequest={booking.shareRequest}
          bccRequest={bccRequest}
          onExposed={setExposed}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && (
            <button onClick={() => (setToast(null), undoLast())}>
              {t('Undo')} {kb('undo')}
            </button>
          )}
        </div>
      )}
      {rowMenu && <ContextMenu x={rowMenu.x} y={rowMenu.y} items={rowMenu.items} withKeys onClose={closeRowMenu} />}
      {people.personMenu && <ContextMenu x={people.personMenu.x} y={people.personMenu.y} items={people.personCommands(people.personMenu.person, true)} onClose={people.closePersonMenu} />}
      <Tooltip />
    </div>
    </Keys.Provider>
  )
}
