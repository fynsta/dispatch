import {
  AppWindow,
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  CircleCheck,
  ChevronDown,
  ChevronUp,
  Ellipsis,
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
  X,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent } from 'react'
import type { AccountChanges } from './AccountSettings'
import { SaveContactAccess } from './SaveContact'
import { Accounts } from './Accounts'
import { applyAppearance } from './appearance'
import { locale, phrase, setLanguage, t, tn, tx, useLanguage } from './i18n'
import { bodyStore } from './bodies'
import { startOfDay, type Mode } from './calendar'
import { CalendarSettings, SubscribeCalendar } from './Calendars'
import { AddressBookSettings } from './AddressBooks'
import { Availability } from './Availability'
import { CalendarView, type CalendarHandle } from './CalendarView'
import {
  accountName,
  api,
  apiFile,
  attachmentUrl,
  CONTACTS,
  emlUrl,
  importMail,
  mboxUrl,
  displayName,
  events,
  FEEDS,
  FOLDER_COLORS,
  shownColor,
  formatPerson,
  hueOf,
  itemOf,
  query,
  shortName,
  type Account,
  type AddressBook,
  type Attachment,
  type CalendarInfo,
  type Task,
  type Updates,
  type TaskList,
  type TaskMail,
  type Correspondent,
  type DirectoryPerson,
  type Cursor,
  type Draft,
  type Feed,
  type Folder,
  type Identity, type Invite,
  type Message,
  type Moved,
  type MailingList,
  type Muted,
  type Outbox,
  type ListOrder,
  type Page,
  type DraftReply,
  type Reminder,
  type Person,
  type PersonFile,
  type PersonInfo,
  type Saved,
  type SavedSearch,
  type KeptDraft,
  type Scheduled,
  type Settings,
  type Sizes,
  type Summary,
  type Template,
  type TemplateInfo,
  type BookingLink,
  type BookingState,
  focusedWindow,
} from './api'
import { Composer, carriesFiles, read, type Attaching } from './Composer'
import { DayPanel } from './DayPanel'
import { SearchField } from './SearchField'
import { SearchSettings } from './SearchSettings'
import { savedOf, savedShown, splitsIn, splittable, unreadIn, viewOf, withRecent } from './searches'
import { SplitBanner, SplitSheet, SplitTabs } from './Splits'
import { useEventActions } from './Events'
import { Contacts, filterContacts, type ContactsShown } from './Contacts'
import { emptyKindOf } from './EmptyArt'
import { blankDraft, firstName, identityFor, replyDraft, signatureOf, type ReplyKind } from './drafts'
import { FeedSettings } from './Feeds'
import { AiSettings, AskMail, OFF, type Found } from './Ai'
import { folderName, GMAIL_OWN, inOrder, roleName } from './folders'
import { parseLink, resolveLink } from './links'
import { IdentitySettings } from './Identities'
import { AutoReplySheet, FiltersSheet, NewFilterSheet } from './Mailbox'
import { MessageList } from './MessageList'
import { Confirm } from './Confirm'
import { named, Palette, type Command } from './Palette'
import { withWords } from './commandWords'
import { PersonPanel, rowsOf, type PersonRow } from './PersonPanel'
import { Reader, hostOf, imagesAllowed, type ReaderControl } from './Reader'
import { AdvancedSettings, AppearanceSettings, GeneralSettings, NotificationSettings, SettingsWindow, ViewSettings, type Section } from './Settings'
import { ServerSettings } from './ServerSettings'
import { BookingSettings } from './BookingSettings'
import { ShortcutSettings } from './KeySettings'
import { Shortcuts } from './Shortcuts'
import { ContextMenu } from './ContextMenu'
import { Sidebar, TOGETHER, type View } from './Sidebar'
import { Sash } from './Sash'
import { Source } from './Source'
import { Subscribe } from './Subscribe'
import { draggingMail, droppedMail, fileName, MAIL_ACCEPT } from './mailfiles'
import { parseMailto, type MailLink } from './mailto'
import { pdfName, printDocument } from './print'
import { asCommand, commanded, keymapOf, Keys, keyOf, lookup, shown, titled } from './keys'
import { computer, mac, system } from './platform'
import { hideSplash } from './splash'
import { senderOf, threadsOf, type Thread } from './threads'
import { Action, fitting, PickAll } from './Toolbar'
import { Tooltip } from './Tooltip'
import { Tour, TOURS, type TourName, type TourStep } from './Tour'
import { When } from './When'
import { describe, snoozeChoices, type Choice } from './times'
import { WritingSettings } from './Writing'
import { TaskListSettings } from './TaskLists'
import { TaskStrip, TasksView, useTaskActions, type TaskData, type TasksHandle } from './TasksView'
import { dueCount, listColor, listName, TASK_MODES, taskMark, tasksByMail } from './tasks'

type Overlay =
  | { name: 'palette'; text?: string; commands?: Command[]; placeholder?: string; typed?: (text: string) => Command | null }
  | { name: 'delete-folder'; account: Account; folder: Folder; size?: FolderSize }
  | { name: 'delete-task-list'; list: TaskList }
  | { name: 'clear-trash'; trashes: Trash[] }
  | { name: 'delete-for-good'; threads: Thread[]; messages: number }
  | { name: 'when'; title: string; choices: Choice[]; onPick: (at: Date) => void }
  | { name: 'shortcuts' }
  | { name: 'settings'; section: Section; start?: { name: 'email' } | { name: 'settings'; id: string } }
  | { name: 'autoreply'; accountIds: string[] }
  | { name: 'filters'; accountIds?: string[] }
  | { name: 'new-filter'; accountIds: string[]; query?: string }
  | { name: 'split'; query: string }
  | { name: 'source'; summary: Summary }
  | { name: 'subscribe' }
  | { name: 'subscribe-calendar' }
  | { name: 'booking-link' }
  | { name: 'address-books' }
  | { name: 'ask' }
  | { name: 'save-contact'; account: Account; person: Person; error: string }
  | null
const KIND_NAMES = { google: 'Google', microsoft: 'Microsoft', password: 'IMAP' }
/** Someone a directory has, as People lists them: no mail with them yet, and no saved contact. */
const fromDirectory = (p: DirectoryPerson): Correspondent => ({
  address: p.addresses[0],
  name: p.name,
  organization: p.organization,
  title: p.title,
  domain: null,
  saved: false,
  count: 0,
  fromYou: 0,
  fromThem: 0,
  last: null,
  directory: true,
})
/** A folder by its role, or by its path; or the Snoozed folder until a time; or Done, muted. */
type Destination = 'archive' | 'trash' | 'spam' | 'inbox' | { path: string } | { until: Date } | { mute: true; list?: MailingList }
/** Something Z takes back, newest last. */
type Undo = { run: () => Promise<void> | void }
/** A message being written in the composer, with what went wrong sending it, and a forward's files on their way. */
type Composing = { draft: Draft; error?: string; attaching?: Attaching; listen?: boolean }
/**
 * A draft on its way out, as the conversation `thread` shows it, by the IDs of its copies there and the one it showed:
 * sending while Undo can call it back, waiting for its server, or sent at `at` as `messageId`.
 */
type Outgoing = { key: string; thread?: string; ids: string[]; shown?: Summary; state: 'sending' | 'waiting' | 'sent'; messageId?: string; at?: string }
type ServerEvent =
  | { type: 'mail'; accountId: string }
  | { type: 'open'; id: string }
  | { type: 'scheduled' }
  | { type: 'outbox' }
  | { type: 'notice'; text: string }
  // The Dispatch server answered, or didn't, as this Mac handed it what changed: booking may have come or gone.
  | { type: 'server' }
  | { type: 'update'; update: Updates }
  | { type: 'calendar' }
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
/** What deleting a folder takes with it: it and the folders in it, and their messages. */
type FolderSize = { folders: number; messages: number }
/** An account's Trash, to clear, with how much is in it once counted. */
type Trash = { account: Account; folder: Folder; size?: FolderSize }
type Desktop = { quickLook: boolean; mailApp: 'default' | 'other' | null; login: boolean | null; updates?: Updates | null; print: boolean; pdf: boolean; windows: boolean; filesKey?: string; open: boolean; keyring: boolean; saveAll?: boolean }
type Unsubscribed = { thread: Thread; sender: string; how: 'one-click' | 'mail' | 'page' | 'none' | 'failed'; url?: string; error?: string }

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
/** How many conversations from the end of what has loaded stepping down loads the next page. */
const AHEAD = 10
const newestFirst = (a: Summary, b: Summary) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
// A conversation reads in the order it was written, whenever part of it came back from snoozing.
const oldestFirst = (a: Summary, b: Summary) => a.date.localeCompare(b.date) || a.uid - b.uid
/** What keys act on conversations with, which a held key doesn't repeat. */
const ONCE = new Set(['done', 'delete', 'spam', 'mute', 'snooze', 'move', 'label', 'unsubscribe'])
// How long after the selection moved by itself, as the conversation selected left the list, those keys do nothing.
const SETTLING = 600
/** What happens to the messages of a folder deleted: on Gmail, where it is a label, they stay in All Mail. */
const whatGoes = (account: Account, { messages }: FolderSize) =>
  !messages
    ? t('It holds no messages.')
    : account.kind === 'google'
      ? tn(messages, 'Its {n} message stays in All mail.', 'Its {n} messages stay in All mail.')
      : tn(messages, '{n} message will be deleted.', '{n} messages will be deleted.')
/** A time as it reads in a sentence: "snoozed until tomorrow, 08:00", today and tomorrow in small letters in any language. */
const timeOf = (at: Date) => {
  const said = describe(at)
  const days = Math.round((startOfDay(at).getTime() - startOfDay(new Date()).getTime()) / 86_400_000)
  return days === 0 || days === 1 ? said.charAt(0).toLowerCase() + said.slice(1) : said
}
/** Each panel's standard size, and the least and most it can be dragged to, in pixels. */
const SIZES: Record<keyof Sizes, [standard: number, min: number, max: number]> = {
  sidebar: [232, 180, 400],
  list: [380, 280, 640],
  listHeight: [320, 140, 900],
  person: [288, 240, 480],
  day: [288, 240, 480],
}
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
/** The Message-IDs a conversation's messages have and answer, by which its other messages are found. */
/** What a conversation's size is asked and kept by: it, and how many of its messages the list has. */
const sizeKey = (t: Thread) => `${t.id}\n${t.messages.length}`
const idsOf = (messages: Summary[]) => [...new Set(messages.flatMap((m) => [m.messageId, ...m.parents]).filter((id): id is string => Boolean(id)))]
/** The labels of the user's own a conversation's messages have, by their folders' paths. */
const labelsOn = (messages: Summary[]) => [...new Set(messages.flatMap((m) => m.labels ?? []))].sort()
/** A conversation as the server finds the rest of it: its messages, the Message-IDs they have and answer, and the host's thread ID. */
const conversationOf = (t: Thread) => ({ items: t.messages.map(itemOf), ids: idsOf(t.messages), threadId: t.latest.threadId })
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
  const [templates, setTemplates] = useState<TemplateInfo[]>([])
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
  const [messages, setMessages] = useState<Summary[]>([])
  const [hasMore, setHasMore] = useState(false)
  // How many of the list's messages are still to load, as far as the server could say: the position counts them in.
  const [unloaded, setUnloaded] = useState(0)
  const [loading, setLoading] = useState(false)
  // The selected conversation is the one holding this message, so it stays selected as the conversation grows.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  // A window opened at one thing shows it alone (see focusedWindow): nothing until its link comes, and, `lone`, a
  // conversation by itself, whose window closes as it goes back or the conversation leaves.
  const [arrived, setArrived] = useState(!focusedWindow)
  const [lone, setLone] = useState(false)
  const loneOpened = useRef(false)
  const [conversation, setConversation] = useState<{ threadId: string; messages: Summary[] } | null>(null)
  // Asks for the open conversation again, as when a draft in it was sent.
  const [conversationAsked, setConversationAsked] = useState(0)
  const [outgoing, setOutgoing] = useState<Outgoing[]>([])
  // Conversations picked with X, by thread ID.
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [overlay, setOverlay] = useState<Overlay>(null)
  // The tour taken: of the window, which the first account's inbox starts with, or of AI; each is in ⌘K (`TOURS`).
  const [touring, setTouring] = useState<TourName | null>(null)
  const [composing, setComposing] = useState<Composing | null>(null)
  const composingNow = useRef(composing)
  composingNow.current = composing
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null)
  const cursor = useRef<Cursor | null>(null)
  const loadId = useRef(0)
  const [bodies] = useState(bodyStore)
  // The conversation the pointer is on, likely the next one clicked.
  const hovered = useRef<Thread | null>(null)
  // The first key of a sequence pressed, such as G, while the next is awaited.
  const sequence = useRef<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const undos = useRef<Undo[]>([])
  const anchor = useRef<number | null>(null)
  // A message to open once the list has it: by its ID, or by its Message-ID in an account, as a search may find it in another folder.
  const pendingOpen = useRef<{ id: string; accountId?: string; messageId?: string | null } | null>(null)
  // A conversation open as a search closes, open again if the list next loaded has it.
  const keepOpen = useRef<Summary | null>(null)
  const reader = useRef<ReaderControl | null>(null)
  const commandsRef = useRef<Command[]>([])
  // The person panel: the message N and P are on, whose people it shows; someone picked with [ ], ] or a click instead;
  // what is known of people by address; whether it shows over the conversation; and the row the keys are on in it.
  const [focusedMessage, setFocusedMessage] = useState<Summary | null>(null)
  const [personPicked, setPersonPicked] = useState<string | null>(null)
  const [people, setPeople] = useState<Record<string, PersonInfo>>({})
  const [personOver, setPersonOver] = useState(false)
  const [personRow, setPersonRow] = useState<number | null>(null)
  // Whom messages were copied to, which only their bodies say, by message ID, as the reader loads them.
  const [copiedTo, setCopiedTo] = useState<Record<string, Person[]>>({})
  // The calendar, shown in place of the list; the calendars, loaded again with `calendarVersion` when the server says they
  // changed; the day shown beside the mail with 0, or null; and the invitation last read, whose time that day shows.
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [calendars, setCalendars] = useState<CalendarInfo[]>([])
  const [calendarVersion, setCalendarVersion] = useState(0)
  const calendarView = useRef<CalendarHandle | null>(null)
  const [dayShown, setDayShown] = useState<Date | null>(null)
  // Tasks, shown in place of the list as the calendar is, and every list and task, loaded again when the server says.
  const [tasksOpen, setTasksOpen] = useState(false)
  const [taskData, setTaskData] = useState<TaskData | null>(null)
  const tasksView = useRef<TasksHandle | null>(null)
  const [invited, setInvited] = useState<{ threadId: string; start: string; end: string; summary: string } | null>(null)
  // People (Contacts in the code): everyone there is, once /api/people answers, what they are filtered by, and the one picked, shown in the panel.
  const [contacts, setContacts] = useState<Correspondent[] | null>(null)
  const [contactFilter, setContactFilter] = useState('')
  const [contactsShown, setContactsShown] = useState<ContactsShown>('all')
  // Whom the company directories have for what People is filtered by, and the address books, which Save to contacts may add to.
  const [directory, setDirectory] = useState<Correspondent[]>([])
  const [addressBooks, setAddressBooks] = useState<AddressBook[]>([])
  const [contactIndex, setContactIndex] = useState(0)
  const contactField = useRef<HTMLInputElement>(null)
  // What can be done with someone, as a click on their profile or a right-click on them opens it.
  const [personMenu, setPersonMenu] = useState<{ x: number; y: number; person: Person } | null>(null)

  // Oldest first, as Settings or ⌘K have it for mail or for feeds, the list starts at the oldest and loads forward in time.
  const oldestOnTop = (view.account === FEEDS ? settings.feedOrder : settings.listOrder) === 'oldest'
  const byOrder = oldestOnTop ? (a: Summary, b: Summary) => newestFirst(b, a) : newestFirst
  const threads = useMemo(() => (oldestOnTop ? threadsOf(messages).toReversed() : threadsOf(messages)), [messages, oldestOnTop])

  // How many messages each conversation listed has, its answers in Sent and the like too (see /api/sizes), by sizeKey;
  // asked again as the list changes, or once a reply has gone.
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [sizesAsked, askSizes] = useState(0)
  useEffect(() => {
    const wanted = threads.slice(0, 200).filter((t) => t.accountId !== FEEDS)
    if (!wanted.length) return
    let current = true
    const timer = setTimeout(() => {
      const conversations = wanted.map((t) => ({ key: sizeKey(t), accountId: t.accountId, folder: t.folder, threadId: t.latest.threadId, ids: idsOf(t.messages) }))
      api<{ sizes: Record<string, number> }>('sizes', { conversations })
        .then((r) => current && setSizes(r.sizes))
        .catch(() => {})
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [threads, sizesAsked])
  const isOwn = (p: Person) => Boolean(accounts?.some((a) => a.email === p.address?.toLowerCase()))
  const found = threads.findIndex((t) => t.messages.some((m) => m.id === selectedId))
  // The selection stays on its conversation as mail comes and goes; one that has left the list leaves it where it was.
  const lastIndex = useRef(0)
  const index = found >= 0 ? found : Math.min(lastIndex.current, Math.max(0, threads.length - 1))
  if (found >= 0) lastIndex.current = found
  const openThread = reading && found >= 0 ? threads[found] : null
  // Only once it has been looked up for the open thread: the one before would show, and load, in its place until then.
  const openConversation = openThread && conversation?.threadId === openThread.id ? conversation.messages : null
  /** The send a draft is on its way out with, if it is. */
  const outgoingOf = (m: Summary) => (m.draft ? outgoing.find((o) => o.ids.includes(m.id)) : undefined)
  // A draft sent shows as sent, in place of whatever copy of it is left, until the conversation has its copy in Sent.
  const shownConversation = useMemo(() => {
    if (!openConversation) return null
    const sent = outgoing.filter((o) => o.state === 'sent' && o.thread === openThread?.id)
    const arrived = (o: Outgoing) => openConversation.some((m) => m.messageId && m.messageId === o.messageId)
    const standIns = sent.flatMap((o) => (o.shown && !arrived(o) ? [{ ...o.shown, draft: false, date: o.at ?? o.shown.date }] : []))
    return [...openConversation.filter((m) => !sent.some((o) => o.ids.includes(m.id))), ...standIns].sort(oldestFirst)
  }, [openConversation, outgoing, openThread?.id])
  const current = openThread ?? threads[index]
  // Pinned to the conversation it shows, so that mail arriving above it doesn't move it. One that left the list, as
  // another device moved it, hands the selection to the one now in its place, and for a moment keys don't act on that one,
  // which the user may not have seen yet.
  // Before the screen shows it, so that a key pressed as soon as it does already waits.
  const movedUnder = useRef(0)
  useLayoutEffect(() => {
    if (found >= 0 || !threads.length) return
    const gone = selectedId
    const pinned = threads[index].latest.id
    if (gone !== null) movedUnder.current = Date.now()
    setSelectedId(pinned)
  }, [found, threads])
  const viewKey = JSON.stringify([view, search])
  const latestView = useRef(viewKey)
  latestView.current = viewKey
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
  // Calendar and People are on unless turned off in Settings → Views.
  const calendarOn = settings.calendar !== false
  const tasksOn = settings.tasks !== false
  // Dictation, ⌘D, where this copy of Dispatch can hear at all.
  const dictating = Boolean(settings.voice?.on && settings.voice.needs !== 'helper')
  const peopleOn = settings.people !== false
  // All accounts, their inboxes and other folders together: with more than one, unless turned off in Settings → Appearance.
  const together = (accounts?.length ?? 0) > 1 && settings.appearance?.allAccounts !== false
  /** The account a message would be written from: the one shown, or the first. */
  const writingAccount = () => (view.account && !inFeeds && !inContacts ? view.account : accounts?.[0]?.id)

  const notify = useCallback((text: string, undo = false, duration = 3500) => {
    setToast({ text, undo })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), duration)
  }, [])

  /** Lists every account's folders again, and resolves to them, by account. */
  const refreshFolders = useCallback(async () => {
    const result = await api<{ accountId: string; email?: string; folders?: Folder[]; error?: string }[]>('folders')
    const listed = Object.fromEntries(result.filter((r) => r.folders).map((r) => [r.accountId, r.folders!]))
    setFolders(listed)
    setFoldersLoaded(true)
    result.filter((r) => r.error).forEach((r) => notify(`${r.email}: ${r.error}`))
    return listed
  }, [notify])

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

  // The splits of the inboxes, in order, which change what each of their lists has.
  const splitsKey = JSON.stringify((settings.searches ?? []).filter((s) => s.split).map((s) => [s.id, s.query, s.account, s.folder, s.role]))

  /** Loads the view's newest page; `more` appends the next older one, `merge` refreshes the top and keeps what is below. */
  const load = useCallback(
    async (mode: 'replace' | 'more' | 'merge' = 'replace') => {
      const id = ++loadId.current
      // Contacts lists people, not mail.
      if (view.account === CONTACTS) return
      setLoading(true)
      try {
        const page = await api<Page>(
          `messages?${query({
            account: view.account,
            folder: view.folder,
            role: view.role,
            split: view.split,
            q: search || undefined,
            order: oldestOnTop ? 'oldest' : undefined,
            cursor: mode === 'more' && cursor.current ? JSON.stringify(cursor.current) : undefined,
          })}`,
        )
        if (id !== loadId.current) return
        const kept = mode === 'replace' && keepOpen.current
        if (kept) {
          keepOpen.current = null
          const again = page.messages.find((m) => m.id === kept.id || (m.accountId === kept.accountId && kept.messageId && m.messageId === kept.messageId))
          if (again) (setSelectedId(again.id), setReading(true))
        }
        setMessages((list) => {
          if (mode === 'replace') return page.messages
          if (mode === 'more') return [...list, ...page.messages.filter((m) => !list.some((l) => l.id === m.id))].sort(byOrder)
          const last = page.messages.at(-1)
          return [...page.messages, ...list.filter((m) => last && byOrder(last, m) < 0 && !page.messages.some((p) => p.id === m.id))]
        })
        if (mode !== 'merge') {
          cursor.current = page.cursor
          setHasMore(Boolean(page.cursor))
          setUnloaded(page.cursor ? (page.left ?? 0) : 0)
        }
        page.errors.forEach((e) => notify(`${e.email}: ${e.error}`))
        // The copy on this Mac answered with what it keeps; the servers look for the words in older mail, which joins the list.
        if (page.deeper && mode === 'replace') {
          const deeper = await api<Page>(`messages?${query({ account: view.account, folder: view.folder, role: view.role, q: search, deep: 1 })}`)
          if (id !== loadId.current) return
          setMessages((list) =>
            [...list, ...deeper.messages.filter((m) => !list.some((l) => l.id === m.id || (m.messageId && l.messageId === m.messageId)))].sort(newestFirst),
          )
          deeper.errors.forEach((e) => notify(`${e.email}: ${e.error}`))
        }
      } catch (e) {
        if (id === loadId.current) notify((e as Error).message)
      } finally {
        if (id === loadId.current) setLoading(false)
      }
    },
    // The splits change what the server lists for an inbox.
    [view, search, notify, splitsKey, oldestOnTop],
  )
  const latestLoad = useRef(load)
  latestLoad.current = load

  const loadMore = useCallback(() => {
    if (!loading) load('more')
  }, [load, loading])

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
  useEffect(() => {
    if (accountIds === null) return
    // The splash leaves once there is something to show: the welcome without accounts, or the first page of mail.
    if (!accountIds) {
      hideSplash()
      return
    }
    setSelectedId(null)
    lastIndex.current = 0
    setReading(false)
    setChecked(new Set())
    // The last view's mail makes way for the spinner, rather than standing in for this one until it loads.
    setMessages([])
    setHasMore(false)
    cursor.current = null
    load().then(hideSplash)
  }, [accountIds, view, search, load])

  // An account removed takes its view with it; the feeds are no account. Without All accounts, the first account's inbox
  // stands in for theirs.
  useEffect(() => {
    if (view.account && view.account !== FEEDS && view.account !== CONTACTS && accounts && !accounts.some((a) => a.id === view.account)) setView({})
    else if (!view.account && !together && accounts && accounts.length > 1) setView({ account: accounts[0].id })
  }, [accounts, view.account, together])

  // Turned off in Settings, Calendar and People leave the screen.
  useEffect(() => {
    if (!calendarOn) (setCalendarOpen(false), setDayShown(null))
  }, [calendarOn])
  useEffect(() => {
    if (!tasksOn) setTasksOpen(false)
    else refreshTasks()
  }, [tasksOn])
  useEffect(() => {
    if (!peopleOn && inContacts) setView({})
  }, [peopleOn, inContacts])

  // Contacts are looked up each time they are shown, as mail with someone new may have come since, and start unfiltered.
  useEffect(() => {
    if (!inContacts || !accountIds) return
    setContactFilter('')
    setContactIndex(0)
    let current = true
    api<Correspondent[]>('people')
      .then((list) => current && setContacts(list))
      .catch((e) => notify((e as Error).message))
    return () => {
      current = false
    }
  }, [inContacts, accountIds, notify])

  // Filtering People also asks the directories, once typing pauses; whoever they have that People doesn't list follows.
  useEffect(() => {
    const text = contactFilter.trim()
    if (!inContacts || text.length < 2 || !addressBooks.some((b) => b.kind === 'ldap')) return setDirectory([])
    let current = true
    const timer = setTimeout(() => {
      api<DirectoryPerson[]>(`directory?q=${encodeURIComponent(text)}`)
        .then((found) => current && setDirectory(found.map(fromDirectory)))
        .catch(() => current && setDirectory([]))
    }, 250)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [inContacts, contactFilter, addressBooks])

  const refreshAddressBooks = useCallback(() => {
    api<AddressBook[]>('address-books')
      .then(setAddressBooks)
      .catch(() => {})
  }, [])
  useEffect(refreshAddressBooks, [refreshAddressBooks])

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
      if (event.update.status === 'ready') notify(t('Dispatch {version} is ready: ⌘K → Restart to update, or it installs when you quit.', { version: event.update.next ?? '' }), false, 8000)
      else if (event.update.status === 'current') notify(t('Dispatch is up to date.'))
      else if (event.update.status === 'error') notify(t('Could not look for a new version: {error}', { error: event.update.error ?? '' }), false, 6000)
    } else if (event.type === 'mail') {
      refreshUnread()
      // The open conversation as the copy has it now: with a message sent from it in Sent, or a draft saved again.
      if (reading) setConversationAsked((n) => n + 1)
      if ((!reading || listKept) && !search) load('merge')
    } else if (event.type === 'open') {
      // A notification was clicked: its message opens once the inbox it is in has loaded it.
      pendingOpen.current = { id: event.id }
      setOverlay(null)
      setReading(false)
      setCalendarOpen(false)
      setTasksOpen(false)
      const inView = !view.folder && !view.role && !search && (!view.account || event.id.startsWith(`${view.account}:`))
      if (inView) load('merge')
      else (setSearch(''), setSearchText(null), setView({}))
    } else if (event.type === 'calendar') {
      refreshCalendars()
    } else if (event.type === 'tasks') {
      refreshTasks()
    } else if (event.type === 'task') {
      setOverlay(null)
      openTasks()
      const id = event.id
      setTimeout(() => (id ? tasksView.current?.show(id) : tasksView.current?.setMode('today')))
    } else if (event.type === 'event') {
      // A reminder was clicked: its event, in the calendar.
      showEvent(new Date(event.start), event.id)
    } else if (event.type === 'scheduled' || event.type === 'kept') {
      refreshScheduled()
      if (event.type === 'kept' && viewRole === 'drafts') load()
    } else if (event.type === 'outbox') {
      refreshOutbox()
    } else if (event.type === 'notice') {
      notify(event.text, false, 6000)
    } else if (event.type === 'server') {
      refreshBooking()
    }
  }
  const refreshCalendars = () =>
    api<CalendarInfo[]>('calendars')
      .then((list) => (setCalendars(list), setCalendarVersion((v) => v + 1)))
      .catch(() => {})
  useEffect(() => {
    refreshCalendars()
  }, [])

  // Booking time, once Dispatch has a server people book through (see AVAILABILITY.md); nothing of it shows before.
  const [booking, setBooking] = useState<BookingState | null>(null)
  const [shareRequest, setShareRequest] = useState(0)
  const refreshBooking = () =>
    api<BookingState>('booking')
      .then((state) => setBooking((was) => (JSON.stringify(was) === JSON.stringify(state) ? was : state)))
      .catch(() => {})
  useEffect(() => {
    refreshBooking()
  }, [])
  const bookable = booking?.available ? booking : null

  function copyBookingLink(url = bookable?.url) {
    if (!url) return
    navigator.clipboard
      .writeText(url)
      .then(() => notify(t('Copied your booking link')))
      .catch((e) => notify(e.message))
  }

  /** ⌘K → Booking links: the open links made from messages, whom they went to and until when, each to close. */
  async function showBookingLinks() {
    let links: BookingLink[]
    try {
      links = await api<BookingLink[]>('booking/links')
    } catch (e) {
      return notify((e as Error).message)
    }
    if (!links.length) return notify(t('No booking links made from messages are open.'))
    const until = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
    setOverlay({
      name: 'palette',
      placeholder: t('Close a booking link…'),
      commands: links.map((link) => ({
        id: `booking-link ${link.id}`,
        ...named('Close the link to {who}, open until {until}', { who: link.to.join(', ') || link.id }, { until: until(link.until) }),
        group: t('Booking links'),
        run: () =>
          api(`booking/links/${encodeURIComponent(link.id)}`, undefined, 'DELETE')
            .then(() => notify(t('Closed the booking link')))
            .catch((e) => notify(e.message)),
      })),
    })
  }
  // Another view, picked anywhere, takes the calendar's place, and Tasks'.
  useEffect(() => (setCalendarOpen(false), setTasksOpen(false)), [viewKey])

  const refreshTasks = () =>
    api<TaskData>('tasks')
      .then(setTaskData)
      .catch(() => {})
  // What changes tasks, from Tasks, the reader and the palette; Tab in the line that makes one shows it in Tasks.
  const taskDialogs = useTaskActions({
    data: taskData,
    setData: (change) => setTaskData((d) => (d ? change(d) : d)),
    reload: refreshTasks,
    accounts: accounts ?? [],
    notify: (text, undo) => notify(text, undo, 6000),
    remember: (run) => remember({ run }),
    onShow: (id) => (openTasks(), setTimeout(() => tasksView.current?.show(id))),
  })
  // Moving a task and opening its conversation are the app's, which a task's menu offers wherever it shows.
  const taskActions: typeof taskDialogs.actions = { ...taskDialogs.actions, pickList: (task) => chooseTaskList(task), openMail: (mail) => openTaskMail(mail) }
  // Tasks on their days in the calendar and the day beside the mail, unless Settings → Views leaves them out.
  const calendarTasks =
    tasksOn && settings.calendarTasks !== false ? { data: taskData, actions: taskActions, onOpen: (task: Task) => (openTasks(), setTimeout(() => tasksView.current?.show(task.id))) } : undefined
  // The open tasks made from mail, by the mail's Message-ID: a conversation with one shows it.
  const mailTasks = useMemo(() => tasksByMail(tasksOn ? (taskData?.tasks ?? []) : []), [taskData, tasksOn])
  const taskOf = (t: Thread): Task | undefined => t.messages.map((m) => m.messageId && mailTasks.get(m.messageId)).find(Boolean) || undefined

  // Events made, changed and answered, from the calendar, the day beside the mail or the palette; and the day and event
  // a reminder or a link shows, once the calendar is there to show it.
  const eventDialogs = useEventActions({ calendars, accounts: accounts ?? [], notify: (text) => notify(text, false, 6000) })
  const [showInCalendar, setShowInCalendar] = useState<{ day: Date; id?: string; mode?: Mode; uid?: string } | null>(null)
  useEffect(() => {
    if (!showInCalendar || !calendarOpen || !calendarView.current) return
    if (showInCalendar.mode) calendarView.current.setMode(showInCalendar.mode)
    calendarView.current.show(showInCalendar.day, showInCalendar.id, showInCalendar.uid)
    setShowInCalendar(null)
  }, [showInCalendar, calendarOpen])
  function showEvent(day: Date, id?: string, mode?: Mode, uid?: string) {
    if (!calendarOn) return
    setOverlay(null)
    openCalendar()
    setShowInCalendar({ day, id, mode, uid })
  }
  /** An invitation in a message, in the calendar: its day, with the event open once it is in one. */
  const showInvite = (invite: Invite) => showEvent(new Date(invite.allDay ? `${invite.start.slice(0, 10)}T00:00:00` : invite.start), undefined, undefined, invite.uid)

  useEffect(() => {
    const source = events()
    source.onmessage = (e) => onEvent.current(JSON.parse(e.data))
    return () => source.close()
  }, [])
  useEffect(() => {
    if (ready) waiting.current.splice(0).forEach((event) => onEvent.current(event))
  }, [ready])

  useEffect(() => {
    const pending = pendingOpen.current
    if (!pending) return
    // By its Message-ID in any account, where it is not known which: a task's mail, from a list kept on a server.
    const matches = (m: Summary) => m.id === pending.id || Boolean(pending.messageId && (!pending.accountId || m.accountId === pending.accountId) && m.messageId === pending.messageId)
    const message = threads.flatMap((t) => t.messages).find(matches)
    if (!message) return
    pendingOpen.current = null
    setSelectedId(message.id)
    setReading(true)
  }, [threads])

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

  // The whole conversation, with the replies kept in other folders, for the reader.
  useEffect(() => {
    // Asked for again, it shows as it was until it comes.
    setConversation((c) => (c && c.threadId === openThread?.id ? c : null))
    if (!openThread) return
    const thread = openThread
    let current = true
    api<Summary[]>('conversation', { accountId: thread.accountId, folder: thread.folder, threadId: thread.latest.threadId, ids: idsOf(thread.messages) })
      .then((list) => {
        if (!current) return
        const missing = thread.messages.filter((m) => !list.some((c) => c.id === m.id || (m.messageId && c.messageId === m.messageId)))
        setConversation({ threadId: thread.id, messages: [...list, ...missing].sort(oldestFirst) })
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [openThread?.id, conversationAsked])

  useEffect(() => {
    if (reading && !openThread) setReading(false)
  }, [reading, openThread])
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

  /** What an action applies to: the open conversation, or those picked with X, or else the selected one. */
  function targets(): Thread[] {
    if (openThread) return [openThread]
    const picked = threads.filter((t) => checked.has(t.id))
    return picked.length ? picked : current ? [current] : []
  }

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

  function open(i: number) {
    const thread = threads[i]
    if (!thread) return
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

  /** Opens a draft in the composer, with `listen` dictating into it, or with `now` sends it as it is. */
  async function editDraft(m: Summary, now = false, listen = false) {
    try {
      const draft = await api<Draft>(`draft?${query({ account: m.accountId, folder: m.folder, uid: m.uid })}`)
      if (now) send({ ...draft, kept: draft.kept ?? crypto.randomUUID() })
      else showDraft({ draft, listen })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function step(delta: number) {
    const next = threads[index + delta]
    if (next) setSelectedId(next.latest.id)
    // Going down, the next page loads before the end of what has loaded: the list's foot, which loads it as it scrolls
    // into sight, may be out of sight while reading. At the end, the step waits for it.
    if (delta > 0 && hasMore && index + delta >= threads.length - AHEAD) {
      if (!next) stepWhenLoaded.current = true
      loadMore()
    }
  }
  const stepWhenLoaded = useRef(false)
  useEffect(() => {
    if (!stepWhenLoaded.current || loading) return
    stepWhenLoaded.current = false
    const next = threads[index + 1]
    if (next) setSelectedId(next.latest.id)
  }, [threads, loading])

  function check(i: number, range = false) {
    const thread = threads[i]
    if (!thread) return
    // React may run the update after the anchor below has moved to `i`, so the range starts from where it is now.
    const from = range ? anchor.current : null
    setChecked((picked) => {
      const next = new Set(picked)
      if (from !== null) {
        threads.slice(Math.min(from, i), Math.max(from, i) + 1).forEach((t) => next.add(t.id))
      } else if (next.has(thread.id)) next.delete(thread.id)
      else next.add(thread.id)
      return next
    })
    anchor.current = i
  }

  /** ⇧J and ⇧K pick the selected conversation and the next one, growing the selection as they go. */
  function extend(delta: number) {
    const here = threads[index]
    const next = threads[index + delta]
    if (!here) return
    setChecked((picked) => new Set(picked).add(here.id).add((next ?? here).id))
    if (next) setSelectedId(next.latest.id)
    anchor.current = index + (next ? delta : 0)
  }

  function onCheck(i: number, e: MouseEvent) {
    check(i, e.shiftKey)
  }

  /** The conversation that takes the place of those leaving the list, in the list and in the reader: the next below, or else above. */
  function nextAfter(leaving: Set<Thread>) {
    const at = index
    return leaving.has(threads[at]) ? (threads.slice(at + 1).find((t) => !leaving.has(t)) ?? threads.slice(0, at).findLast((t) => !leaving.has(t))) : threads[at]
  }

  /**
   * Deletes conversations: to Trash, from where Undo brings them back. What is in Trash already goes for good, which
   * can't be undone, so that is asked first.
   */
  function remove(list: Thread[], done: string) {
    if (!list.length) return
    if (list.every(isDrafts)) return discardDrafts(list.flatMap((t) => t.messages))
    const inTrash = list.filter((t) => roleOf(t.accountId, t.folder) === 'trash')
    if (!inTrash.length) return move(list, 'trash', done)
    setOverlay({ name: 'delete-for-good', threads: list, messages: inTrash.reduce((n, t) => n + t.messages.length, 0) })
  }

  /**
   * Deletes drafts, from Drafts or a conversation: for good, as Gmail discards them, not to Trash. Undo saves them to
   * Drafts again, as they were.
   */
  async function discardDrafts(gone: Summary[]) {
    const ids = new Set(gone.map((m) => m.id))
    const next = nextAfter(new Set(threads.filter((t) => t.messages.every((m) => ids.has(m.id)))))
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    setConversation((c) => c && { ...c, messages: c.messages.filter((m) => !ids.has(m.id)) })
    if (next) setSelectedId(next.latest.id)
    setChecked(new Set())
    const request = api<{ undo: string | null }>('drafts/delete', { items: gone.map(itemOf) })
    remember({
      run: async () => {
        const { undo } = await request
        if (!undo) return notify(t('That can’t be undone.'))
        await api('drafts/undelete', { undo })
        notify(tn(gone.length, 'Draft back in Drafts', '{n} drafts back in Drafts'))
        if (viewRole === 'drafts') latestLoad.current('merge')
        refreshUnread()
      },
    })
    notify(tn(gone.length, 'Draft deleted', '{n} drafts deleted'), true)
    try {
      await request
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    refreshUnread()
  }

  async function move(list: Thread[], to: Destination, done: string) {
    if (!list.length) return
    const gone = list.flatMap((t) => t.messages)
    const ids = new Set(gone.map((m) => m.id))
    const next = nextAfter(new Set(list))
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    setSelectedId(next?.latest.id ?? null)
    setChecked(new Set())
    const movedFrom = viewKey
    const snoozing = typeof to === 'object' && 'until' in to
    const muting = typeof to === 'object' && 'mute' in to
    // A muted mailing list takes the rest of its mail in the inbox with it, which the list then leaves out.
    const mailingList = muting && to.list ? { accountId: list[0].accountId, id: to.list.id, name: to.list.name } : undefined
    const request = snoozing
      ? api<{ undo: Moved[] }>('snooze', { threads: list.map(conversationOf), at: to.until.toISOString() })
      : muting
        ? api<{ undo: Moved[] }>('mute', { threads: list.map((t) => ({ ...conversationOf(t), subject: t.subject })), list: mailingList })
            .then((r) => (mailingList && latestLoad.current('merge'), r))
            .finally(refreshMuted)
        : api<{ undo: Moved[] }>('move', { items: gone.map(itemOf), to })
    // What was in Trash and is deleted goes for good: there is nothing to undo.
    const final = to === 'trash' && list.every((t) => roleOf(t.accountId, t.folder) === 'trash')
    if (!final) remember({
      run: async () => {
        const { undo } = await request
        if (muting) await api('unmute', mailingList ? { list: mailingList } : { threads: list.map(conversationOf) }).finally(refreshMuted)
        if (!undo.length) return notify(t('That can’t be undone.'))
        const { restored } = await api<{ restored: { accountId: string; folder: string; was: number; uid: number | null }[] }>('restore', { moves: undo })
        const back = restored.flatMap((r) => {
          const m = gone.find((g) => g.accountId === r.accountId && g.folder === r.folder && g.uid === r.was)
          return m && r.uid ? [{ ...m, uid: r.uid, id: `${m.accountId}:${m.folder}:${r.uid}` }] : []
        })
        // Back in the list it was moved from, and selected, if that list is still showing.
        if (latestView.current === movedFrom) {
          setMessages((ms) => [...ms.filter((m) => !back.some((b) => b.id === m.id)), ...back].sort(newestFirst))
          if (back[0]) setSelectedId(back[0].id)
          if (back.length < restored.length) latestLoad.current('merge')
        }
        notify(tn(list.length, 'Moved back', '{n} moved back'))
        refreshUnread()
      },
    })
    notify(done, !final)
    try {
      await request
      // The first snooze makes the account's Snoozed folder, which G H and the palette then go to.
      if (snoozing && list.some((t) => !folders[t.accountId]?.some((f) => f.role === 'snoozed'))) refreshFolders().catch(() => {})
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    refreshUnread()
  }

  /** Sets a flag on messages, in the list at once and then on the server, and lets Z set each back as it was. */
  async function flag(list: Summary[], name: 'seen' | 'starred', value: boolean, done?: string) {
    if (!list.length) return
    const before = list.filter((m) => m[name] !== value)
    const apply = async (ms: Summary[], to: boolean) => {
      const ids = new Set(ms.map((m) => m.id))
      setMessages((all) => all.map((m) => (ids.has(m.id) ? { ...m, [name]: to } : m)))
      try {
        await api('flag', { items: ms.map(itemOf), flag: name, value: to })
      } catch (e) {
        notify((e as Error).message)
      }
      if (name === 'seen') refreshUnread()
    }
    if (done) {
      remember({ run: () => (apply(before, !value), notify(t('Undone'))) })
      notify(done, true)
    }
    await apply(list, value)
  }

  function star(list: Thread[]) {
    if (!list.length) return
    // Starring stars each conversation's newest message; unstarring clears every star in them.
    const on = list.some((t) => !t.starred)
    const affected = on ? list.filter((t) => !t.starred).map((t) => t.latest) : list.flatMap((t) => t.messages.filter((m) => m.starred))
    flag(affected, 'starred', on, on ? tn(list.length, 'Starred', '{n} starred') : tn(list.length, 'Unstarred', '{n} unstarred'))
  }

  function toggleRead(list: Thread[]) {
    if (!list.length) return
    // Marking unread marks a conversation's newest message, and leaves the reader, as reading it would mark it read again.
    const on = list.some((t) => !t.seen)
    const affected = on ? list.flatMap((t) => t.messages.filter((m) => !m.seen)) : list.map((t) => t.latest)
    if (!on) setReading(false)
    setChecked(new Set())
    flag(affected, 'seen', on, on ? tn(list.length, 'Marked read', '{n} marked read') : tn(list.length, 'Marked unread', '{n} marked unread'))
  }

  /** E: marks conversations done. Feed items are never done, only read, so it marks them read, and they stay in their feed. */
  function markDone(list: Thread[]) {
    // A draft is sent or deleted; out of Drafts it would be lost from sight.
    if (list.length && list.every(isDraft)) return notify(t('Drafts aren’t marked done: send them or delete them.'))
    // Mail in Done is done already, sent mail is done as it goes, and mail in Spam or Trash is on its way out.
    if (list.length && list.every(isDoneless)) return notify(viewRole === 'archive' ? t('That’s done already.') : t('Mail in Sent, All mail, Spam or Trash isn’t marked done.'))
    list = list.filter((t) => !isDoneless(t))
    if (!list.some(isFeed)) return move(list, 'archive', tn(list.length, 'Marked done', '{n} marked done'))
    setChecked(new Set())
    flag(
      list.flatMap((t) => t.messages.filter((m) => !m.seen)),
      'seen',
      true,
      tn(list.length, 'Marked read', '{n} marked read'),
    )
  }

  /**
   * Remove from calendar on a called-off invitation: the meeting goes from the calendar at once, without asking, and its
   * conversation, read and done with, is marked done, as Outlook takes its cancelling away with it.
   */
  function removeInvite(invite: Invite) {
    if (!invite.event) return
    const thread = openThread
    const done = thread && !isDoneless(thread) && !isFeed(thread)
    eventDialogs.actions.remove({ id: invite.event, summary: invite.summary, repeats: invite.repeats }, { now: true, then: done ? () => markDone([thread]) : undefined })
  }

  /** A conversation in Drafts, whose messages are drafts. */
  const isDrafts = (t: Thread) => roleOf(t.accountId, t.folder) === 'drafts'
  /** A draft, in Drafts or wherever it is found: sent or deleted, never marked done. */
  const isDraft = (t: Thread) => isDrafts(t) || t.messages.every((m) => m.draft)
  /**
   * A conversation never marked done: a draft, or one in Sent, All mail, Done, Spam or Trash. Gmail's Done is All Mail without the
   * inbox, so there the view says it, not the folder.
   */
  const isDoneless = (t: Thread) => isDraft(t) || viewRole === 'archive' || viewRole === 'all' || ['sent', 'all', 'archive', 'spam', 'trash'].includes(roleOf(t.accountId, t.folder) ?? '')

  /**
   * Whether the conversation has a draft, which the list shows beside who is in it: one of its messages, as in Gmail's
   * All Mail, or one of the account's drafts that answers it. One whose newest message is a draft says so in its names.
   */
  const hasDraft = (t: Thread) =>
    !isDrafts(t) &&
    !t.latest.draft &&
    (t.messages.some((m) => m.draft) ||
      (draftReplies[t.accountId] ?? []).some(
        (d) => (d.threadId && t.messages.some((m) => m.threadId === d.threadId)) || t.messages.some((m) => m.messageId && d.ids.includes(m.messageId)),
      ))

  /** Whether the user has answered, or forwarded, the newest message someone else sent in the conversation, which the list marks with an arrow. */
  const newestFromOthers = (t: Thread) => t.messages.findLast((m) => !m.draft && !isOwn(m.from))
  const hasAnswer = (t: Thread) => Boolean(newestFromOthers(t)?.answered)
  const hasForward = (t: Thread) => Boolean(newestFromOthers(t)?.forwarded)

  const isMuted = (t: Thread) =>
    muted.some(
      (e) =>
        e.accountId === t.accountId &&
        ((e.threadId && e.threadId === t.latest.threadId) || t.messages.some((m) => [m.messageId, ...m.parents].some((id) => id && e.ids.includes(id)))),
    )

  /** ⇧M: mutes conversations, which marks them done and sends what comes in for them later to Done; unmutes muted ones. */
  function toggleMute(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be muted.'))) return
    if (!list.every(isMuted)) return move(list, { mute: true }, tn(list.length, 'Muted and marked done', '{n} muted and marked done'))
    setChecked(new Set())
    api('unmute', { threads: list.map(conversationOf) })
      .then(() => notify(tn(list.length, 'Unmuted', '{n} unmuted')))
      .catch((e) => notify(e.message))
      .finally(refreshMuted)
  }

  /** The mailing list a conversation came through, from its messages read so far, the newest first. */
  const mailingListOf = (thread: Thread) =>
    [...thread.messages]
      .reverse()
      .map((m) => bodies.ready(m)?.list)
      .find(Boolean)
  const isListMuted = (accountId: string, list: MailingList) => muted.some((e) => e.accountId === accountId && e.list === list.id)

  /**
   * Mutes the mailing list a conversation came through: the conversation and the list's other mail in the inbox are marked
   * done, and what the list sends later goes to Done, read. Unmutes a muted one.
   */
  function toggleMuteList(thread: Thread) {
    const list = mailingListOf(thread)
    if (!list) return notify(t('This conversation didn’t come through a mailing list.'))
    if (!isListMuted(thread.accountId, list)) return move([thread], { mute: true, list }, t('Muted {list} and marked its mail done', { list: list.name }))
    api('unmute', { list: { accountId: thread.accountId, id: list.id } })
      .then(() => notify(t('Unmuted {list}', { list: list.name })))
      .catch((e) => notify(e.message))
      .finally(refreshMuted)
  }

  const muteListLabel = (thread: Thread) => {
    const list = mailingListOf(thread)
    return list && isListMuted(thread.accountId, list) ? named('Unmute {list}', { list: list.name }) : named('Mute the list {list}', { list: list?.name ?? '' })
  }

  /** ⌘K, reading a conversation that came through a mailing list: replying to it, and muting it. */
  function listCommands(): Command[] {
    const list = current && !isFeed(current) && mailingListOf(current)
    if (!current || !list) return []
    return [
      ...(list.post ? [{ id: 'reply-list', ...named('Reply to {list}', { list: list.name }), group: t('Actions'), keys: k('reply-list'), run: () => reply('list') }] : []),
      { id: 'mute-list', ...muteListLabel(current), group: t('Actions'), run: () => toggleMuteList(current) },
    ]
  }

  function showOriginal() {
    const m = (openThread && reader.current?.focused()) || current?.latest
    if (m) setOverlay({ name: 'source', summary: m })
  }

  /** A web page in the browser: in the Mac app behind Dispatch, where Settings → Views has feeds' pages open so. */
  function openPage(url: string, behind = settings.feedsBehind === true) {
    if (!desktop.open) return void window.open(url, '_blank', 'noopener,noreferrer')
    api('open', { url, behind }).catch((e) => notify(e.message))
  }

  /** ⇧O: the pages feed items are about, in the browser, behind Dispatch where it says what opened; and for mail, the page
   * on its sender's site that its newest message points to, as Gmail's buttons do, from the list or read so far. */
  function openInBrowser(list: Thread[]) {
    const pages = (thread: Thread) => [...thread.messages].reverse().map((m) => m.action?.url ?? bodies.ready(m)?.action?.url).find(Boolean)
    const actions = list.filter((thread) => !isFeed(thread)).map(pages).filter((url): url is string => Boolean(url))
    const links = list.map((t) => t.latest.link).filter((link): link is string => Boolean(link))
    if (!links.length && !actions.length) return notify(list.some(isFeed) ? t('This item links to no page.') : t('This message points to no page.'))
    actions.forEach((url) => openPage(url, false))
    links.forEach((url) => openPage(url))
    if (links.length && desktop.open && settings.feedsBehind) notify(links.length > 1 ? t('Opened {n} pages behind Dispatch', { n: links.length }) : t('Opened {site} behind Dispatch', { site: hostOf(links[0]) }))
  }

  function spam(list: Thread[]) {
    if (feedsCannot(list, t('Feed items can’t be marked spam.'))) return
    if (viewRole === 'spam') move(list, 'inbox', tn(list.length, 'Moved to Inbox', '{n} moved to Inbox'))
    else move(list, 'spam', tn(list.length, 'Marked spam', '{n} marked spam'))
  }

  /** Whether `list` has feed items, which cannot be done what `saying` says; it says so. */
  function feedsCannot(list: Thread[], saying: string) {
    if (!list.some(isFeed)) return false
    notify(saying)
    return true
  }

  /** H: snoozes conversations until a time picked or typed. In Snoozed it changes when they wake. */
  function snooze(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be snoozed.'))) return
    const pick = (at: Date) => {
      const done = tn(list.length, 'Snoozed until {time}', '{n} snoozed until {time}', { time: timeOf(at) })
      if (viewRole !== 'snoozed') return move(list, { until: at }, done)
      setChecked(new Set())
      api('snooze', { threads: list.map(conversationOf), at: at.toISOString() })
        .then(() => notify(done))
        .catch((e) => notify(e.message))
    }
    setOverlay({ name: 'when', title: t('Snooze until'), choices: snoozeChoices(), onPick: pick })
  }

  /** When a conversation in Snoozed comes back. */
  function wakeOf(t: Thread) {
    const same = (m: { uid?: number; messageId: string | null }) => t.messages.some((s) => s.uid === m.uid || (m.messageId && s.messageId === m.messageId))
    const job = scheduled.snoozed.find((j) => j.accountId === t.accountId && j.folder === t.folder && j.messages.some(same))
    return job && describe(new Date(job.at))
  }

  /** ⌘U: unsubscribes from the lists the conversations came through, the best way each sender offers, and marks them done. */
  async function unsubscribe(list: Thread[]) {
    if (!list.length) return
    // A feed's items unsubscribe from the feed.
    if (list.some(isFeed)) return unfollow([...new Set(list.filter(isFeed).map((t) => t.latest.feed).filter((id): id is string => Boolean(id)))])
    notify(t('Unsubscribing…'), false, 15_000)
    const results = await Promise.all(
      list.map(async (thread): Promise<Unsubscribed> => {
        const m = thread.messages.findLast((m) => !m.draft && !isOwn(m.from)) ?? thread.latest
        const sender = displayName(m.from)
        try {
          return { thread, sender, ...(await api<{ how: Unsubscribed['how']; url?: string }>('unsubscribe', itemOf(m))) }
        } catch (e) {
          return { thread, sender, how: 'failed', error: (e as Error).message }
        }
      }),
    )
    // A sender that only offers a page gets it opened in the browser.
    for (const r of results) if (r.how === 'page' && r.url) window.open(r.url, '_blank', 'noopener')
    const done = results.filter((r) => r.how !== 'none' && r.how !== 'failed')
    const left = results.length - done.length
    const [one] = results
    if (results.length > 1) {
      if (!done.length) return notify(t('None of the {n} could be unsubscribed from', { n: left }), false, 6000)
      return move(
        done.map((r) => r.thread),
        'archive',
        left
          ? tn(done.length, 'Unsubscribed from {n} and marked it done; {left} could not be unsubscribed from', 'Unsubscribed from {n} and marked them done; {left} could not be unsubscribed from', { left })
          : tn(done.length, 'Unsubscribed from {n} and marked it done', 'Unsubscribed from {n} and marked them done'),
      )
    }
    if (one.how === 'failed') return notify(t('Could not unsubscribe: {error}', { error: one.error ?? '' }), false, 6000)
    if (one.how === 'none') return notify(t('{sender} offers no way to unsubscribe', { sender: one.sender }), false, 6000)
    const vars = { sender: one.sender }
    move(
      [one.thread],
      'archive',
      one.how === 'page'
        ? t('Opened {sender}’s unsubscribe page, marked done', vars)
        : one.how === 'mail'
          ? t('Unsubscribed from {sender} by mail, marked done', vars)
          : t('Unsubscribed from {sender}, marked done', vars),
    )
  }

  /** ⌘K → Folder color: the palette, listing the folders of every account, then the colors one can have. */
  function chooseFolderColor() {
    const commands = (accounts ?? []).flatMap((a) =>
      (folders[a.id] ?? [])
        .filter((f) => !f.role)
        .map((f) => ({ id: `color:${a.id}:${f.path}`, label: f.path, group: accountName(a), run: () => chooseColorOf(a, f) })),
    )
    setOverlay({ name: 'palette', commands, placeholder: t('Color for folder…') })
  }

  function chooseColorOf(account: Account, folder: Folder) {
    const set = (color: string | null) =>
      api('folders/color', { accountId: account.id, path: folder.path, color })
        .then(refreshFolders)
        .catch((e) => notify(e.message))
    const where = account.kind === 'google' ? t('In Gmail too') : t('In Dispatch')
    setOverlay({
      name: 'palette',
      commands: [
        ...FOLDER_COLORS.map((c) => ({ id: `color:${c.color}`, label: t(c.name), group: where, swatch: c.shown, run: () => set(c.color) })),
        { id: 'color:none', label: t('No color'), group: where, swatch: null, run: () => set(null) },
      ],
      placeholder: t('Color for {folder}…', { folder: folder.name }),
    })
  }

  // ——— Folders of the user's own: made, renamed, moved into another and deleted, from ⌘K and the sidebar's menu. ———

  /** The step after a folder command: which folder of the user's own, in any account. */
  function chooseOwnFolder(placeholder: string, onPick: (account: Account, folder: Folder) => void) {
    const commands = (accounts ?? []).flatMap((a) =>
      (folders[a.id] ?? []).filter((f) => !f.role).map((f) => ({ id: `own:${a.id}:${f.path}`, label: f.path, group: accountName(a), run: () => onPick(a, f) })),
    )
    if (!commands.length) return notify(shown(t('There are no folders of your own yet; ⌘K → New folder makes one.')))
    setOverlay({ name: 'palette', commands, placeholder })
  }

  /** Asks for a folder's name in the palette: what is typed is the name, ↵ takes it. */
  function askFolderName(placeholder: string, initial: string, label: (name: string) => Pick<Command, 'label' | 'shown'>, onName: (name: string) => void) {
    setOverlay({ name: 'palette', commands: [], text: initial, placeholder, typed: (name) => ({ id: 'name', ...label(name), group: t('Folder'), run: () => onName(name) }) })
  }

  /**
   * ⌘K → New folder: in which account, then its name; it goes among the account's own folders. From the sidebar the account
   * is known, and the folder it goes in.
   */
  function newFolder(account?: Account, parent: Folder | null = null) {
    if (!account) return chooseAccounts(t('New folder in…'), ([a]) => newFolder(a))
    const place = parent ? folderName(parent) : accountName(account)
    askFolderName(t('Name of the new folder in {place}…', { place }), '', (name) => named('New folder {name} in {place}', { name, place }), async (name) => {
      try {
        const { path } = await api<{ path: string }>('folders', { accountId: account.id, name, parent: parent?.path ?? null })
        await refreshFolders()
        notify(t('Made the folder {name}', { name }))
        show({ account: account.id, folder: path })
      } catch (e) {
        notify((e as Error).message)
      }
    })
  }

  /** Renames a folder, or with `parent` moves it there (null: out of any); the view follows it, and the sidebar keeps its place. */
  async function changeFolder(account: Account, folder: Folder, change: { name?: string; parent?: string | null }, done: string) {
    try {
      const { moved } = await api<{ path: string; moved: { from: string; to: string }[] }>('folders/rename', { accountId: account.id, path: folder.path, ...change })
      await Promise.all([refreshFolders(), api<Settings>('settings').then((s) => setSettings((before) => ({ ...before, sidebar: s.sidebar })))])
      const shown = view.account === account.id && moved.find((m) => m.from === view.folder)
      if (shown) setView({ account: account.id, folder: shown.to })
      notify(done)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** ⌘K → Rename folder. */
  function renameFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Rename folder…'), (a, f) => renameFolder(a, f))
    askFolderName(t('New name for {folder}…', { folder: folder.name }), folder.name, (name) => named('Rename {folder} to {name}', { folder: folder.name, name }), (name) =>
      changeFolder(account, folder, { name }, t('Renamed {folder} to {name}', { folder: folder.name, name })),
    )
  }

  /**
   * ⌘K → Move folder: into the inbox (not on Gmail, whose labels can't be in it) or another folder of the same account, or
   * out of the one it is in. Not into itself, nor into a folder in it.
   */
  function moveFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Move folder…'), (a, f) => moveFolder(a, f))
    const list = folders[account.id] ?? []
    // A folder's path goes on from its parent's with the server's delimiter.
    const inIt = (f: Folder) => f.path === folder.path || (f.parent && f.path.startsWith(folder.path + f.path.charAt(f.parent.length)))
    const places = list.filter((f) => (!f.role || (f.role === 'inbox' && account.kind !== 'google')) && !inIt(f) && f.path !== folder.parent)
    const parent = list.find((f) => f.path === folder.parent)
    const from = parent ? folderName(parent) : (folder.parent ?? '')
    const move = (to: Folder | null) =>
      changeFolder(
        account,
        folder,
        { parent: to?.path ?? null },
        to ? t('Moved {folder} into {to}', { folder: folder.name, to: folderName(to) }) : t('Moved {folder} out of {from}', { folder: folder.name, from }),
      )
    setOverlay({
      name: 'palette',
      commands: [
        ...(folder.parent ? [{ id: 'parent:none', ...named('Out of {from}', { from }), group: accountName(account), run: () => move(null) }] : []),
        ...places.map((f) => ({ id: `parent:${f.path}`, label: f.role ? folderName(f) : f.path, group: accountName(account), run: () => move(f) })),
      ],
      placeholder: t('Move {folder} into…', { folder: folder.name }),
    })
  }

  /** ⌘K → Delete folder: asks first, in the palette, saying how many folders and messages go with it. */
  function deleteFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Delete folder…'), (a, f) => deleteFolder(a, f))
    setOverlay({ name: 'delete-folder', account, folder })
    api<FolderSize>(`folders/size?${query({ account: account.id, path: folder.path })}`)
      .then((size) => setOverlay((o) => (o?.name === 'delete-folder' && o.folder === folder ? { ...o, size } : o)))
      .catch((e) => (setOverlay(null), notify(e.message)))
  }

  async function confirmDeleteFolder(account: Account, folder: Folder) {
    try {
      const { deleted } = await api<{ deleted: string[] }>('folders/delete', { accountId: account.id, path: folder.path })
      if (view.account === account.id && view.folder && deleted.includes(view.folder)) setView({ account: account.id })
      await Promise.all([refreshFolders(), api<Settings>('settings').then((s) => setSettings((before) => ({ ...before, sidebar: s.sidebar })))])
      notify(t('Deleted {folder}', { folder: folder.name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /**
   * Clear Trash, over an account's Trash or, in All accounts, every account's: asks first, saying how many messages go for
   * good, from each.
   */
  function clearTrash(trashes: Trash[]) {
    setOverlay({ name: 'clear-trash', trashes })
    trashes.forEach(({ account, folder }) =>
      api<FolderSize>(`folders/size?${query({ account: account.id, path: folder.path })}`)
        .then((size) =>
          setOverlay((o) => (o?.name === 'clear-trash' ? { ...o, trashes: o.trashes.map((t) => (t.folder === folder && t.account === account ? { ...t, size } : t)) } : o)),
        )
        .catch((e) => (setOverlay(null), notify(e.message))),
    )
  }

  async function confirmClearTrash(trashes: Trash[]) {
    notify(t('Clearing Trash…'), false, 15_000)
    let deleted = 0
    const failed: string[] = []
    // One account at a time, so one that fails leaves the others' done.
    for (const { account, folder } of trashes) {
      try {
        deleted += (await api<{ deleted: number }>('folders/empty', { accountId: account.id, path: folder.path })).deleted
      } catch (e) {
        failed.push(`${accountName(account)}: ${(e as Error).message}`)
      }
    }
    if (view.role === 'trash' || trashes.some(({ account, folder }) => view.account === account.id && view.folder === folder.path)) load()
    if (failed.length) notify(failed.join(' · '))
    else notify(deleted ? tn(deleted, 'Deleted {n} message in Trash for good', 'Deleted {n} messages in Trash for good') : t('Trash was already empty'))
  }

  /** A folder's right-click menu in the sidebar, or the account's: what can be done with it there. */
  function folderMenu(accountId: string, path?: string): Command[] {
    if (accountId === FEEDS) return feedMenu(path)
    const account = accounts?.find((a) => a.id === accountId)
    if (!account) return []
    const folder = path ? folders[accountId]?.find((f) => f.path === path) : undefined
    const canHold = !folder || !folder.role || (folder.role === 'inbox' && account.kind !== 'google')
    return [
      ...(canHold ? [{ id: 'menu:new', label: folder ? t('New folder inside…') : t('New folder…'), group: '', run: () => newFolder(account, folder ?? null) }] : []),
      ...(folder && !folder.role
        ? [
            { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFolder(account, folder) },
            { id: 'menu:move', label: t('Move to…'), group: '', run: () => moveFolder(account, folder) },
            { id: 'menu:color', label: t('Color…'), group: '', run: () => chooseColorOf(account, folder) },
            { id: 'menu:delete', label: t('Delete…'), group: '', run: () => deleteFolder(account, folder) },
          ]
        : []),
      ...(folder ? folderFileCommands(account, folder) : []),
    ]
  }

  /** What a folder's menu offers besides making and changing folders: mail in and out of it, and Trash's Clear Trash. */
  function folderFileCommands(account: Account, folder: Folder): Command[] {
    const group = 'file'
    const shownHere = importFolder()
    return [
      ...(shownHere?.account === account.id && shownHere.folder.path === folder.path
        ? [{ id: 'menu:import', label: t('Import mail…'), group, keys: k('import-mail'), run: () => importInput.current?.click() }]
        : []),
      { id: 'menu:export', label: t('Export as mbox'), group, keys: shownHere?.account === account.id && shownHere.folder.path === folder.path ? k('export-folder') : undefined, run: () => download(mboxUrl({ account: account.id, folder: folder.path, name: folderName(folder) })) },
      ...(folder.role === 'trash' ? [{ id: 'menu:clear', label: t('Clear Trash…'), group, danger: true, run: () => clearTrash([{ account, folder }]) }] : []),
    ]
  }

  /**
   * The step after a command that acts on accounts: which one, or with `all` all of them too. With one account to pick
   * from there is no step.
   */
  function chooseAccounts(placeholder: string, onPick: (list: Account[]) => void, { all = false, among = accounts ?? [] } = {}) {
    if (among.length === 1) return onPick(among)
    setOverlay({
      name: 'palette',
      commands: [
        ...(all ? [{ id: 'accounts:all', label: t('All accounts'), group: tn(among.length, '{n} account', '{n} accounts'), run: () => onPick(among) }] : []),
        ...among.map((a) => ({ id: `accounts:${a.id}`, label: accountName(a), group: a.label ? a.email : KIND_NAMES[a.kind], run: () => onPick([a]) })),
      ],
      placeholder,
    })
  }

  /** V: the palette, listing the folders of the conversations' account to move them to. */
  // ——— Conversations dragged from the list onto a folder in the sidebar, as V moves them. ———
  const draggedThreads = useRef<Thread[] | null>(null)

  /**
   * A row dragged: those picked, if it is one of them, else it alone; feeds have no folders to go to. Dropped on a folder
   * in the Finder, or the desktop, they are saved there: a conversation of one message as an .eml file, else as mbox.
   */
  function dragRows(i: number, e: DragEvent<HTMLElement>) {
    const row = threads[i]
    const list = checked.has(row.id) ? threads.filter((t) => checked.has(t.id)) : [row]
    if (list.some(isFeed)) return e.preventDefault()
    draggedThreads.current = list
    e.dataTransfer.setData('text/plain', list.map((t) => t.subject).join('\n'))
    if (desktop.filesKey) e.dataTransfer.setData('DownloadURL', downloadOf(list, desktop.filesKey))
    e.dataTransfer.effectAllowed = 'copyMove'
    if (list.length < 2) return
    // More than one shows as how many, rather than as the row the pointer took.
    const badge = Object.assign(document.createElement('div'), { className: 'drag-count', textContent: tn(list.length, '{n} conversation', '{n} conversations') })
    document.body.append(badge)
    e.dataTransfer.setDragImage(badge, 12, 12)
    setTimeout(() => badge.remove())
  }

  /** What the Finder saves of conversations dropped there, as the browser takes it: "type:name:address". */
  function downloadOf(list: Thread[], key: string) {
    const messages = list.flatMap((t) => t.messages)
    if (messages.length === 1) return `message/rfc822:${fileName(messages[0].subject, 'eml')}:${emlUrl(messages[0], key)}`
    const name = list.length === 1 ? list[0].subject || t('(no subject)') : t('{n} conversations', { n: list.length })
    return `application/mbox:${fileName(name, 'mbox')}:${mboxUrl({ messages, name }, key)}`
  }

  const folderAt = (to: View) => (folders[to.account ?? ''] ?? []).find((f) => (to.folder ? f.path === to.folder : f.role === 'inbox'))
  /** Whether the conversations dragged go into this folder: one of their account's, where they aren't, and not Drafts, Starred or Snoozed. */
  function takesThreads(to: View) {
    const list = draggedThreads.current
    const folder = folderAt(to)
    if (!list || !folder || folder.role === 'drafts' || folder.role === 'starred' || folder.role === 'snoozed') return false
    return list.every((t) => t.accountId === to.account && t.folder !== folder.path)
  }

  function dropThreads(to: View) {
    const list = draggedThreads.current
    const folder = folderAt(to)
    draggedThreads.current = null
    if (list && folder) move(list, { path: folder.path }, tn(list.length, 'Moved to {folder}', '{n} moved to {folder}', { folder: folderName(folder) }))
  }

  function chooseFolder(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be moved to a folder.'))) return
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify(t('Pick conversations from one account to move them to a folder.'))
    const [accountId] = accountIds
    const here = new Set(list.map((t) => t.folder))
    // Snoozed is H's: a conversation put there by hand would have no time to come back at.
    const commands = (folders[accountId] ?? [])
      .filter((f) => !here.has(f.path) && f.role !== 'drafts' && f.role !== 'starred' && f.role !== 'snoozed')
      .map((f) => ({ id: f.path, label: folderName(f), group: nameOf(accountId), run: () => move(list, { path: f.path }, tn(list.length, 'Moved to {folder}', '{n} moved to {folder}', { folder: folderName(f) })) }))
    // A name no folder has yet makes that folder, among the account's own, and moves them there.
    const typed = (name: string) =>
      (folders[accountId] ?? []).some((f) => [f.name, f.path, folderName(f)].some((n) => n.toLowerCase() === name.toLowerCase()))
        ? null
        : {
            id: 'new-folder',
            ...named('New folder {name}', { name }),
            group: nameOf(accountId),
            run: async () => {
              try {
                const { path } = await api<{ path: string }>('folders', { accountId, name, parent: null })
                await refreshFolders()
                move(list, { path }, tn(list.length, 'Moved to the new folder {name}', '{n} moved to the new folder {name}', { name }))
              } catch (e) {
                notify((e as Error).message)
              }
            },
          }
    setOverlay({ name: 'palette', commands, placeholder: t('Move to folder…'), typed })
  }

  const isGmail = (accountId?: string) => accounts?.find((a) => a.id === accountId)?.kind === 'google'
  /** A Gmail account's labels of the user's own: its folders without a role, which on Gmail are labels, but Gmail's own. */
  const labelFolders = (accountId: string, known = folders) => (known[accountId] ?? []).filter((f) => !f.role && !GMAIL_OWN.test(f.path))
  /** Labels as the list and the reader show them: by path, as Gmail names a label in another, in their colors. */
  const shownLabels = (accountId: string, paths: string[]) =>
    paths.map((path) => ({ name: path, color: shownColor(folders[accountId]?.find((f) => f.path === path)?.color) }))

  /**
   * L: the palette, listing the account's labels with a check by those the conversations have; picking one puts it on them,
   * or takes it off if all have it, and the palette stays for the next. A name no label has yet makes that label.
   * `known` is the folders as just listed, before they show.
   */
  function chooseLabels(list: Thread[], known = folders) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be labelled.'))) return
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify(t('Pick conversations from one account to label them.'))
    const [accountId] = accountIds
    if (!isGmail(accountId)) return notify(t('Only Gmail has labels. V moves conversations to a folder.'))
    const labelled = (t: Thread) => labelsOn(t === openThread ? (openConversation ?? t.messages) : t.messages)
    const commands = labelFolders(accountId, known).map((f) => {
      const on = list.filter((t) => labelled(t).includes(f.path)).length
      const all = on === list.length
      return {
        id: f.path,
        label: f.path,
        group: nameOf(accountId),
        checked: all ? true : on ? ('some' as const) : false,
        // Taking off the label being looked at takes them out of the list, and the palette with them.
        run: () => relabel(list, all ? { add: [], remove: [f.path] } : { add: [f.path], remove: [] }).then((now) => (all && view.folder === f.path) || chooseLabels(now, known)),
      }
    })
    const typed = (name: string) =>
      labelFolders(accountId, known).some((f) => f.path.toLowerCase() === name.toLowerCase())
        ? null
        : {
            id: 'new-label',
            ...named('New label {name}', { name }),
            group: nameOf(accountId),
            run: async () => {
              try {
                const { path } = await api<{ path: string }>('folders', { accountId, name, parent: null })
                const listed = await refreshFolders()
                chooseLabels(await relabel(list, { add: [path], remove: [] }), listed)
              } catch (e) {
                notify((e as Error).message)
              }
            },
          }
    setOverlay({ name: 'palette', commands, placeholder: t('Label as…'), typed })
  }

  /**
   * Puts Gmail labels on conversations and takes others off, in the list and the reader at once and then on the server, and
   * lets Z put each conversation's labels back as they were. Taking off the label being looked at takes them out of its list.
   * Resolves to the conversations as they are now.
   */
  async function relabel(list: Thread[], change: { add: string[]; remove: string[] }, { undoable = true } = {}): Promise<Thread[]> {
    const accountId = list[0].accountId
    const before = new Map(list.map((t) => [t, labelsOn(t === openThread ? (openConversation ?? t.messages) : t.messages)]))
    const threadIds = new Set(list.map((t) => t.latest.threadId).filter(Boolean))
    const ids = new Set(list.flatMap((t) => t.messages.map((m) => m.id)))
    const touched = (m: Summary) => ids.has(m.id) || (m.accountId === accountId && m.threadId != null && threadIds.has(m.threadId))
    const after = (m: Summary): Summary =>
      touched(m) ? { ...m, labels: [...new Set([...(m.labels ?? []), ...change.add])].filter((l) => !change.remove.includes(l)).sort() } : m
    const leaving = view.account === accountId && change.remove.includes(view.folder ?? '')
    const labelledIn = viewKey
    if (leaving) {
      const next = nextAfter(new Set(list))
      setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
      setSelectedId(next?.latest.id ?? null)
      setChecked(new Set())
    } else {
      setMessages((ms) => ms.map(after))
    }
    setConversation((c) => c && { ...c, messages: c.messages.map(after) })
    const send = (threads: Thread[], { add, remove }: typeof change) =>
      api('labels', { accountId, conversations: threads.map((t) => ({ threadId: t.latest.threadId, ids: idsOf(t.messages), subject: t.subject })), add, remove })
    const request = send(list, change)
    const several = list.length > 1
    const vars = { n: list.length, labels: (change.add.length ? change.add : change.remove).join(', ') }
    const done = change.add.length
      ? several
        ? t('Labelled {n} conversations {labels}', vars)
        : t('Labelled {labels}', vars)
      : several
        ? t('Took {labels} off {n} conversations', vars)
        : t('Took {labels} off', vars)
    if (undoable) {
      remember({
        run: async () => {
          await request
          // Each conversation gets back what it had: what was added and not on it before goes, what went and was on it comes back.
          const groups = Map.groupBy(list, (t) => {
            const had = before.get(t)!
            return JSON.stringify({ add: change.remove.filter((l) => had.includes(l)), remove: change.add.filter((l) => !had.includes(l)) })
          })
          for (const [key, threads] of groups) {
            const back = JSON.parse(key) as typeof change
            if (back.add.length || back.remove.length) await relabel(threads, back, { undoable: false })
          }
          if (leaving && latestView.current === labelledIn) latestLoad.current('merge')
          notify(several ? t('{n} conversations labelled as before', vars) : t('Labelled as before'))
        },
      })
      notify(done, true)
    }
    try {
      await request
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    return list.map((t) => ({ ...t, messages: t.messages.map(after) }))
  }

  /** A reply, a reply to all or a forward of the conversation read; with `listen`, dictation starts as it opens. */
  async function reply(kind: ReplyKind, listen = false) {
    const thread = current
    if (thread && feedsCannot([thread], kind === 'forward' ? t('Feed items can’t be forwarded.') : t('Feed items can’t be answered.'))) return
    const account = accounts?.find((a) => a.id === thread?.accountId)
    if (!thread || !account) return
    // The newest message answers for the conversation, as in Gmail.
    const list = openConversation ?? thread.messages
    // A reply begun already is written on, as in Gmail, rather than another beside it.
    const begun = kind !== 'forward' && list.findLast((m) => m.draft)
    if (begun) return editDraft(begun, false, listen)
    const target = list.findLast((m) => !m.draft) ?? thread.latest
    try {
      const message = await bodies.get(target)
      if (kind === 'list' && !message.list) return notify(t('This conversation didn’t come through a mailing list.'))
      if (kind === 'list' && !message.list?.post) return notify(t('{list} takes no replies: only its owners write to it.', { list: message.list?.name ?? '' }))
      // From the address it was sent to, with that address's signature.
      const from = identityFor(message, account, identities[account.id] ?? [])
      const draft = replyDraft(kind, message, account, signatureOf(settings.signatures ?? {}, account.id, from), from)
      if (kind !== 'forward' || !message.attachments.length) return showDraft({ draft, listen })
      // A forward opens at once, and its message's files follow.
      const where = query({ account: target.accountId, folder: target.folder, uid: target.uid })
      const files = api<Attachment[]>(`attachments?${where}`).catch((e: Error) => e)
      showDraft({ draft, attaching: { names: message.attachments.map((a) => a.filename), files } })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function compose(listen = false) {
    const id = writingAccount()
    if (id) showDraft({ draft: blankDraft(id, settings.signatures?.[id]), listen })
  }

  /** Files dropped on the window, with no message being written: a new one with them attached. */
  async function composeWith(files: FileList | File[]) {
    const id = writingAccount()
    if (!id) return
    try {
      const attachments = await Promise.all([...files].map(read))
      showDraft({ draft: { ...blankDraft(id, settings.signatures?.[id]), attachments } })
    } catch (e) {
      notify((e as Error).message)
    }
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

  /** A new message in a window of its own, where the Mac app has them; else in the composer here. */
  function composeInWindow() {
    const id = writingAccount()
    if (!id) return
    if (desktop.windows) openWindow(blankDraft(id, settings.signatures?.[id]))
    else compose()
  }

  /**
   * A draft to write on, in the composer; while another is being written there, in a window of its own, or, where there
   * are none, kept to go to Drafts, so that neither is lost. Every draft shown has an ID it is kept on this Mac by.
   */
  function showDraft({ draft, ...rest }: Composing) {
    const shown = { ...rest, draft: { ...draft, kept: draft.kept ?? crypto.randomUUID() } }
    if (!composingNow.current) return setComposing((composingNow.current = shown))
    if (desktop.windows) return openWindow(shown.draft, shown.error)
    keepAside(shown.draft, shown.error)
  }

  /** A draft there is nowhere to show: kept on this Mac, which saves it to Drafts, and ⌘K opens it until then. */
  function keepAside(draft: Draft, error?: string) {
    const id = draft.kept ?? crypto.randomUUID()
    const subject = draft.subject || t('(no subject)')
    api('kept', { id, draft: { ...draft, kept: id }, open: false })
      .then(() => notify(error ? t('“{subject}” was not sent ({error}), and goes to Drafts.', { subject, error }) : t('“{subject}” goes to Drafts.', { subject }), false, 8000))
      .catch((e) => notify((e as Error).message))
  }

  /** A draft in a window of its own, beside this one, with what went wrong sending it; here, if it cannot have one. */
  function openWindow(draft: Draft, error?: string) {
    api('windows', { draft, ...(error && { error }) }).catch(() => keepAside(draft, error))
  }

  const refreshTemplates = useCallback(() => {
    api<TemplateInfo[]>('templates')
      .then(setTemplates)
      .catch(() => {})
  }, [])

  async function saveTemplate(name: string, draft: Draft) {
    await api('templates', { name, draft })
    refreshTemplates()
  }

  /** A new message from a template: from its account and address, if they are still there, with its signature after its text. */
  async function startFrom(template: TemplateInfo) {
    try {
      const { id, name, accountId: kept, from: keptFrom, ...fields } = await api<Template>(`templates/${encodeURIComponent(template.id)}`)
      const accountId = kept && accounts?.some((a) => a.id === kept) ? kept : writingAccount()
      if (!accountId) return
      const from = accountId === kept ? keptFrom : undefined
      const draft = { ...blankDraft(accountId, signatureOf(settings.signatures ?? {}, accountId, from)), ...(from && { from }) }
      const text = fields.to ? fields.text.replace(/\{first_name\}/g, firstName(fields.to)) : fields.text
      const started = { ...draft, ...fields, text: text + draft.text }
      if (composing) openWindow(started)
      else showDraft({ draft: started })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** A mail link opened elsewhere: the composer, filled in as the link says, unless a message is being written. */
  function writeTo(url: string) {
    const id = writingAccount()
    if (id) writeLink(id, undefined, parseMailto(url))
  }

  /** Written in a window of its own while a message is being written here, where the Mac app has them. */
  function writeLink(accountId: string, from: string | undefined, { body, ...fields }: MailLink) {
    if (composing && !desktop.windows) return notify(fields.to ? t('Send or close this message to write to {to}.', { to: fields.to }) : t('Send or close this message to write to that link.'), false, 6000)
    const draft = { ...blankDraft(accountId, signatureOf(settings.signatures ?? {}, accountId, from)), ...(from && { from }) }
    if (composing) return openWindow({ ...draft, ...fields, text: body + draft.text })
    setOverlay(null)
    showDraft({ draft: { ...draft, ...fields, text: body + draft.text } })
  }

  /** A dispatch: link, from Shortcuts or a script: the composer, a search or a folder, which leaves a message being written alone. */
  function openLink(url: string) {
    setArrived(true)
    const link = parseLink(url)
    if (!link) return notify(t('Dispatch does not know the link {url}.', { url }), false, 6000)
    const target = resolveLink(link, { accounts: accounts ?? [], folders, identities, current: inFeeds ? undefined : view.account })
    if ('error' in target) return notify(target.error, false, 6000)
    if ('calendar' in target) {
      const asked = target.calendar
      if (!calendarOn) return notify(t('The calendar is off: Settings → Views turns it on.'), false, 6000)
      if (composing) return notify(t('Send or close this message first.'), false, 6000)
      if (asked.action === 'event') return eventDialogs.actions.create(asked.draft, true)
      return showEvent(asked.date ?? new Date(), undefined, asked.view ?? undefined)
    }
    if ('tasks' in target) {
      const asked = target.tasks
      if (!tasksOn) return notify(t('Tasks are off: Settings → Views turns them on.'), false, 6000)
      if (composing) return notify('Send or close this message first.', false, 6000)
      if (asked.action === 'tasks') {
        setOverlay(null)
        openTasks()
        setTimeout(() => tasksView.current?.setMode(asked.view ?? 'today'))
        return
      }
      const lists = taskData?.lists ?? []
      const named = (l: TaskList) => [l.id, l.name, listName(l, accounts ?? [])].some((n) => n.toLowerCase() === asked.list.toLowerCase())
      const list = asked.list ? lists.find(named) : undefined
      if (asked.list && !list) notify(t('There is no list {list}; the task goes in the one shown.', { list: asked.list }), false, 6000)
      return taskActions.create({ text: asked.title, due: asked.due, notes: asked.notes, list: list?.id })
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

  /** A reply typed into a notification: written above the quote, as R would, and sent as the composer sends. */
  async function replyFromNotification(item: Extract<ServerEvent, { type: 'reply' }>['item'], text: string) {
    const account = accounts?.find((a) => a.id === item.accountId)
    if (!account) return
    try {
      const message = await api<Message>(`message?${query({ account: item.accountId, folder: item.folder, uid: item.uid })}`)
      const draft = replyDraft('reply', message, account, settings.signatures?.[account.id])
      send({ ...draft, text: text.trim() + draft.text })
    } catch (e) {
      notify(t('The reply was not sent: {error}', { error: (e as Error).message }), false, 6000)
    }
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

  async function quickLook(summary: Summary, index: number) {
    try {
      await api('quicklook', { account: summary.accountId, folder: summary.folder, uid: summary.uid, index })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /**
   * ⌘P prints the conversation being read, and Save as PDF saves it, as a page of its own: every message, folded or
   * not, or with `one` only the one N and P are on. The Mac app renders it out of sight and shows the print dialog, or
   * makes the PDF, which is downloaded as attachments are, and so saved where the save dialog says.
   */
  async function print(as: 'print' | 'pdf', one = false) {
    const printable = openThread && reader.current?.printable(one)
    if (!openThread || !printable?.messages.length) return
    const subject = openThread.subject || t('(no subject)')
    if (as === 'pdf') notify(t('Making the PDF…'))
    try {
      const messages = await Promise.all(printable.messages.map((m) => bodies.get(m)))
      const page = printDocument(subject, printable.messages.map((summary, i) => ({ summary, message: messages[i], images: printable.images(summary, messages[i]) })))
      if (as === 'print') return void (await api('print', { ...page, title: subject }))
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await apiFile('pdf', page))
      link.download = pdfName(subject)
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
      setToast(null)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  // Mail to keep, or to take to another app, is downloaded as a PDF is, and saved where the save dialog says.
  function download(url: string) {
    const link = document.createElement('a')
    link.href = url
    // Empty, it takes the name the server gives: the subject's, or the folder's.
    link.download = ''
    link.click()
  }

  /** Saves the message N and P are on as an .eml file, which every mail app opens. */
  function saveEml() {
    const [message] = reader.current?.printable(true).messages ?? []
    if (message && message.accountId !== FEEDS) download(emlUrl(message))
  }

  /** Saves conversations as one mbox file: every message of the one open, from whatever folder, or of those picked. */
  function saveMbox(list: Thread[]) {
    const messages = list.filter((t) => !isFeed(t)).flatMap((t) => (t === openThread ? (openConversation ?? t.messages) : t.messages))
    if (!messages.length) return
    download(mboxUrl({ messages, name: list.length === 1 ? list[0].subject || t('(no subject)') : t('{n} conversations', { n: list.length }) }))
  }

  /**
   * The message whose attachments Save all saves: the one N and P are on, or else the latest of the conversation that
   * has any, as far as the bodies fetched show.
   */
  function withFiles() {
    const focused = reader.current?.focused()
    const has = (m?: Summary) => Boolean(m && m.accountId !== FEEDS && bodies.ready(m)?.attachments.length)
    return has(focused) ? focused : reader.current?.printable().messages.findLast(has)
  }

  /**
   * Save all: every attachment of a message into one folder, as Apple Mail's Save All… does. The app asks which,
   * Downloads to begin with, and gives a file the folder has already a number rather than writing over it. A browser
   * downloads each one, as clicking it would.
   */
  async function saveAttachments(summary = withFiles()) {
    if (!summary) return
    try {
      const message = await bodies.get(summary)
      if (!desktop.saveAll) {
        for (const a of message.attachments) {
          const link = document.createElement('a')
          link.href = attachmentUrl(summary, a.index)
          link.download = a.filename
          link.click()
        }
        return
      }
      const saved = await api<{ folder?: string; files: string[] }>('attachments/save', { account: summary.accountId, folder: summary.folder, uid: summary.uid })
      if (saved.folder) notify(tn(saved.files.length, 'Saved {n} file to {folder}', 'Saved {n} files to {folder}', { folder: saved.folder }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** The folder shown, where mail is imported to: one account's, not All accounts' or a feed's. */
  function importFolder() {
    if (!view.account || view.account === FEEDS || (!view.folder && view.role && view.role !== 'inbox')) return undefined
    // An account's view without a folder is its inbox.
    const folder = folders[view.account]?.find((f) => (view.folder ? f.path === view.folder : f.role === 'inbox'))
    return folder && { account: view.account, folder, name: folderName(folder) }
  }

  /**
   * Imports files of mail, .eml, .emlx and mbox, as other mail apps export it, into the folder shown, one file after
   * another. Mail the folder has already is left out, so a file imported again adds only what is new. Outlook's archives,
   * .pst and .olm, go into a folder named after the file, with their own folders in it; the one that took the most shows.
   */
  async function importFiles(files: File[]) {
    const into = importFolder()
    if (!into || !files.length) return
    const total = { imported: 0, skipped: 0, failed: 0 }
    let made: string | undefined
    let shown: string | undefined
    let where = into.name
    try {
      for (const file of files) {
        notify(t('Importing {file} into {folder}…', { file: file.name, folder: into.name }), false, 3_600_000)
        const counts = await importMail(into.account, into.folder.path, file)
        for (const key of ['imported', 'skipped', 'failed'] as const) total[key] += counts[key]
        made = counts.folder ?? made
        shown = counts.shown ?? shown
      }
      if (made) {
        const listed = await refreshFolders()
        where = listed[into.account]?.find((f) => f.path === made)?.name ?? where
        show({ account: into.account, folder: shown ?? made })
      }
      const number = (n: number) => n.toLocaleString(locale())
      const also = [
        total.skipped && t('{n} already there', { n: number(total.skipped) }),
        total.failed && t('{n} refused by the server', { n: number(total.failed) }),
      ].filter(Boolean)
      const imported = tn(total.imported, '{n} message imported into {folder}', '{n} messages imported into {folder}', { n: number(total.imported), folder: where })
      notify(`${imported}${also.length ? ` (${also.join(', ')})` : ''}`, false, 6000)
    } catch (e) {
      notify((e as Error).message, false, 6000)
    }
    latestLoad.current('merge')
  }
  const importInput = useRef<HTMLInputElement>(null)

  /**
   * Sends after a few seconds, as many as Settings has, in which Z brings the message back to the composer, or to
   * `back`, as to the window of its own it was sent from; one that was not sent goes back there too.
   */
  function send(draft: Draft, back = (draft: Draft, error?: string) => showDraft({ draft, error })) {
    const delay = (settings.undoSend ?? 5) * 1000
    // The conversation the draft is in shows it on its way, and once sent as sent: the copy it was saved as, or the one of
    // the open conversation that answers what it answers, as Gmail's All Mail has it while Drafts has another.
    const { saved, inReplyTo } = draft
    const savedAs = saved && `${saved.accountId}:${saved.folder}:${saved.uid}`
    const copies = (openConversation ?? []).filter((m) => m.draft && (m.id === savedAs || (inReplyTo && m.parents.includes(inReplyTo))))
    const going: Outgoing = { key: crypto.randomUUID(), thread: openThread?.id, ids: [...(savedAs ? [savedAs] : []), ...copies.map((m) => m.id)], shown: copies.find((m) => m.id === savedAs) ?? copies.at(-1), state: 'sending' }
    const update = (change: Partial<Outgoing> | null) =>
      setOutgoing((list) => (change ? list.map((o) => (o.key === going.key ? { ...o, ...change } : o)) : list.filter((o) => o.key !== going.key)))
    setOutgoing((list) => [...list, going])
    const undo: Undo = {
      run: () => {
        clearTimeout(timer)
        update(null)
        back(draft)
        notify(t('Sending undone'))
      },
    }
    const timer = setTimeout(async () => {
      undos.current = undos.current.filter((u) => u !== undo)
      try {
        // A warning, such as its copy missing from Sent, still means it went out: the composer stays closed.
        const { warning, queued, messageId } = await api<{ warning?: string; queued?: boolean; messageId?: string }>('send', draft)
        if (queued) update({ state: 'waiting' })
        else {
          update({ state: 'sent', messageId, at: new Date().toISOString() })
          setConversationAsked((n) => n + 1)
        }
        // Without its server, it waits with what is sent later, and goes once the server answers.
        if (queued) {
          const email = accounts?.find((a) => a.id === draft.accountId)?.email
          notify(email ? t('Not sent yet: {email} can’t be reached. It goes once it can.', { email }) : t('Not sent yet: its account can’t be reached. It goes once it can.'), false, 6000)
        }
        else if (warning) notify(warning, false, 6000)
        else notify(draft.remind ? t('Sent. It comes back {time} if nobody answers.', { time: timeOf(new Date(draft.remind)) }) : t('Sent'))
        if (draft.remind || queued) refreshScheduled()
        // The message it answers, or passes on, is marked so on the server, as the list shows at once; and the conversation has one more.
        const marks = [draft.inReplyTo && ([draft.inReplyTo, 'answered'] as const), draft.forwarding && ([draft.forwarding, 'forwarded'] as const)].filter((x) => !!x)
        if (marks.length && !queued) {
          setMessages((ms) => ms.map((m) => marks.reduce((m, [id, mark]) => (m.accountId === draft.accountId && m.messageId === id ? { ...m, [mark]: true } : m), m)))
          if (draft.inReplyTo) askSizes((n) => n + 1)
        }
        if (draft.saved && viewRole === 'drafts') latestLoad.current()
        // Its draft has gone, and with it the conversation's mark.
        if (draft.saved) refreshUnread()
      } catch (e) {
        update(null)
        back(draft, (e as Error).message)
      }
    }, delay)
    remember(undo)
    notify(t('Sending…'), true, delay)
  }

  /** Keeps a message to send at `at`; Z, or the palette, brings it back to the composer. */
  async function sendLater(draft: Draft, at: Date, back = (draft: Draft, error?: string) => showDraft({ draft, error })) {
    try {
      const { id } = await api<{ id: string }>('schedule', { draft, at: at.toISOString() })
      remember({ run: () => editScheduled(id) })
      notify(t('Scheduled for {time}', { time: timeOf(at) }), true)
      if (draft.saved && viewRole === 'drafts') latestLoad.current()
    } catch (e) {
      back(draft, (e as Error).message)
    }
  }

  /** A draft kept on this Mac, back in the composer, which saves it to Drafts from then on as it does any. */
  async function openKept(id: string) {
    try {
      showDraft({ draft: await api<Draft>(`kept/${id}/open`, {}) })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Takes a message off the schedule and back to the composer, to send it, schedule it again or keep it as a draft. */
  async function editScheduled(id: string) {
    try {
      showDraft({ draft: await api<Draft>('unschedule', { id }) })
      notify(t('No longer scheduled'))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Calls off something done offline that waits for its server; the list shows it as it was before. */
  function callOff(id: string) {
    api('outbox/cancel', { id })
      .then(() => (notify(t('Called off')), load('merge')))
      .catch((e) => notify(e.message))
      .finally(refreshOutbox)
  }

  /** Tries the accounts that can't be reached again now, rather than within half a minute. */
  function tryAgain() {
    notify(t('Trying again…'), false)
    // What waited, once done, the server tells of itself.
    const waited = outbox.waiting.length > 0
    api<{ offline: string[] }>('outbox/retry', {})
      .then(({ offline }) => (offline.length ? notify(t('{accounts} still can’t be reached.', { accounts: offline.map(emailOf).join(', ') })) : !waited && notify(t('Back online'))))
      .catch((e) => notify(e.message))
      .finally(() => (refreshOutbox(), refreshScheduled()))
  }

  /** What waits for an offline account's server, in the palette, each to call off; and trying again. */
  function showWaiting(accountId?: string) {
    const commands = waitingCommands.filter((c) => !accountId || !c.accountId || c.accountId === accountId)
    setOverlay({ name: 'palette', commands, placeholder: t('Waiting for a connection…') })
  }

  function cancelReminder(id: string) {
    api('unremind', { id })
      .then(() => notify(t('No longer waiting for a reply')))
      .catch((e) => notify(e.message))
      .finally(refreshScheduled)
  }

  function saveSettings(changes: Partial<Settings>) {
    setSettings((s) => ({ ...s, ...changes }))
    api('settings', changes).catch((e) => notify(e.message))
  }

  const saveWriting = (changes: Pick<Settings, 'signatures' | 'snippets'>) => saveSettings(changes)

  /** Settings → Feeds: turns the feeds on or off; their folders come or go once the server has it. */
  async function turnFeeds(on: boolean) {
    setSettings((s) => ({ ...s, feeds: on }))
    try {
      await api('settings', { feeds: on })
    } catch (e) {
      return notify((e as Error).message)
    }
    refreshFolders().catch(() => {})
    refreshUnread()
  }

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

  function closeComposer(saved?: Saved, kept?: boolean) {
    setComposing((composingNow.current = null))
    if (kept) notify(computer(t('Drafts can’t take it now: it’s kept on this Mac, and goes to Drafts once it can.')), false, 6000)
    else if (saved) notify(t('Saved to Drafts'))
    if (viewRole === 'drafts') load()
    refreshUnread()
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

  /** A feed dragged in the sidebar, or moved from its menu, into the folder of feeds named `folder`, or with '' out of its folder. */
  async function moveFeed(id: string, folder: string) {
    const feed = folders[FEEDS]?.find((f) => f.path === id)
    const from = folders[FEEDS]?.find((f) => f.path === feed?.parent)?.name
    try {
      await api(`feeds/${id}`, { folder }, 'PATCH')
      await refreshFolders()
      refreshUnread()
      const name = feed?.name ?? t('the feed')
      notify(folder ? t('Moved {feed} to {folder}', { feed: name, folder }) : t('Took {feed} out of {folder}', { feed: name, folder: from ?? t('its folder') }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  // ——— A conversation's right-click menu in the list, as Mail has it: what the keys do, for the one under the pointer. ———
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)

  /**
   * Right-clicking a conversation acts on it, or, if it is one of those picked, on all of those; any other is selected in
   * place of the picked ones, as in the Finder.
   */
  function openRowMenu(i: number, x: number, y: number) {
    const row = threads[i]
    if (!row) return
    const list = checked.has(row.id) ? threads.filter((t) => checked.has(t.id)) : [row]
    if (!checked.has(row.id)) {
      setChecked(new Set())
      setSelectedId(row.latest.id)
    }
    setRowMenu({ x, y, items: rowCommands(i, list) })
  }

  function rowCommands(i: number, list: Thread[]): Command[] {
    const one = list.length === 1
    const mail = !list.some(isFeed)
    const group = (name: string) => ({ group: name })
    const unseen = list.some((t) => !t.seen)
    const unstarred = list.some((t) => !t.starred)
    const pages = list.some((thread) => thread.latest.link || thread.messages.some((m) => m.action ?? bodies.ready(m)?.action))
    const doneLabel = mail ? t('Done') : t('Mark read')
    return [
      ...(one ? [{ id: 'row-open', label: t('Open'), ...group('open'), keys: k('open'), run: () => open(i) }] : []),
      { id: 'row-read', label: unseen ? t('Mark read') : t('Mark unread'), ...group('mark'), keys: k('read'), run: () => toggleRead(list) },
      { id: 'row-star', label: unstarred ? t('Star') : t('Unstar'), ...group('mark'), keys: k('star'), run: () => star(list) },
      ...(list.every(isDoneless) ? [] : [{ id: 'row-done', label: doneLabel, ...group('mark'), keys: k('done'), run: () => markDone(list) }]),
      ...(mail
        ? [
            { id: 'row-move', label: t('Move to folder…'), ...group('file'), keys: k('move'), run: () => chooseFolder(list) },
            ...(list.every((t) => isGmail(t.accountId)) ? [{ id: 'row-label', label: t('Label…'), ...group('file'), keys: k('label'), run: () => chooseLabels(list) }] : []),
            { id: 'row-snooze', label: t('Snooze…'), ...group('file'), keys: k('snooze'), run: () => snooze(list) },
            { id: 'row-mute', label: list.every(isMuted) ? t('Unmute') : t('Mute'), ...group('file'), keys: k('mute'), run: () => toggleMute(list) },
            ...(one && mailingListOf(list[0])
              ? [{ id: 'row-mute-list', ...muteListLabel(list[0]), ...group('file'), run: () => toggleMuteList(list[0]) }]
              : []),
            ...(tasksOn && one ? [{ id: 'row-task', label: t('Task from this conversation'), ...group('file'), keys: k('task'), run: () => void taskFrom(list[0]) }] : []),
          ]
        : []),
      ...(pages ? [{ id: 'row-browser', label: t('Open in the browser'), ...group('other'), keys: k('browser'), run: () => openInBrowser(list) }] : []),
      ...(mail ? [{ id: 'row-unsubscribe', label: t('Unsubscribe'), ...group('other'), keys: k('unsubscribe'), run: () => unsubscribe(list) }] : []),
      ...(mail ? [{ id: 'row-spam', label: viewRole === 'spam' ? t('Not spam') : t('Mark as spam'), ...group('bad'), keys: k('spam'), danger: true, run: () => spam(list) }] : []),
      { id: 'row-trash', label: t('Delete'), ...group('bad'), keys: k('delete'), run: () => remove(list, t('Deleted')) },
    ]
  }

  // ——— Folders of feeds, and the feeds, from the sidebar's right-click menu, as NetNewsWire has them. ———

  /** A right-click in the feeds: on their head with no path, else on a folder of feeds or a feed. */
  function feedMenu(path?: string): Command[] {
    const item = path ? folders[FEEDS]?.find((f) => f.path === path) : undefined
    if (!item)
      return [
        { id: 'menu:new', label: t('New folder…'), group: '', run: newFeedFolder },
        { id: 'menu:subscribe', label: t('Subscribe to a feed…'), group: '', run: () => setOverlay({ name: 'subscribe' }) },
        { id: 'menu:manage', label: t('Feed settings…'), group: '', run: () => openSettings('feeds') },
      ]
    if (item.role === 'folder')
      return [
        { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFeedFolder(item.name) },
        { id: 'menu:delete', label: t('Delete folder'), group: '', run: () => deleteFeedFolder(item.name) },
      ]
    if (item.role) return []
    return [
      { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFeed(item) },
      { id: 'menu:move', label: t('Move to folder…'), group: '', run: () => chooseFeedFolder(item) },
      { id: 'menu:refresh', label: t('Fetch now'), group: '', run: () => refreshFeed(item) },
      ...(item.url ? [{ id: 'menu:copy', label: t('Copy the feed’s address'), group: '', run: () => copyFeedAddress(item.url!) }] : []),
      { id: 'menu:delete', label: t('Unsubscribe…'), group: '', run: () => confirmUnfollow(item) },
    ]
  }

  /** ⌘K → New feed folder, or New folder… on the feeds' head: its name, typed in the palette. */
  function newFeedFolder() {
    askFolderName(t('Name of the new folder of feeds…'), '', (name) => named('New folder {name}', { name }), async (name) => {
      try {
        const made = await api<{ name: string }>('feeds/folders', { name })
        await refreshFolders()
        notify(t('Made the folder {name}', { name: made.name }))
      } catch (e) {
        notify((e as Error).message)
      }
    })
  }

  /** Renames a folder of feeds; shown, it stays shown by its new name, and folded, folded. */
  function renameFeedFolder(from: string) {
    askFolderName(t('New name for {folder}…', { folder: from }), from, (name) => named('Rename {folder} to {name}', { folder: from, name }), async (name) => {
      try {
        const now = (await api<{ name: string }>('feeds/folders/rename', { from, name })).name
        const was = `folder:${from}`
        const shut = sidebar.collapsed ?? []
        if (shut.includes(`${FEEDS}:${was}`)) saveSidebar({ collapsed: shut.map((c) => (c === `${FEEDS}:${was}` ? `${FEEDS}:folder:${now}` : c)) })
        await refreshFolders()
        refreshUnread()
        if (view.account === FEEDS && view.folder === was) setView({ account: FEEDS, folder: `folder:${now}` })
        notify(t('Renamed {folder} to {name}', { folder: from, name: now }))
      } catch (e) {
        notify((e as Error).message)
      }
    })
  }

  /** Deletes a folder of feeds; its feeds stay, out of any folder. */
  async function deleteFeedFolder(name: string) {
    try {
      await api('feeds/folders/delete', { name })
      await refreshFolders()
      refreshUnread()
      notify(t('Deleted {folder}; its feeds are in no folder now', { folder: name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function renameFeed(feed: Folder) {
    setOverlay({
      name: 'palette',
      commands: [],
      text: feed.name,
      placeholder: t('New name for {feed}…', { feed: feed.name }),
      typed: (name) => ({
        id: 'name',
        ...named('Rename {feed} to {name}', { feed: feed.name, name }),
        group: t('Feed'),
        run: async () => {
          try {
            await api(`feeds/${feed.path}`, { title: name }, 'PATCH')
            await refreshFolders()
            notify(t('Renamed {feed} to {name}', { feed: feed.name, name }))
          } catch (e) {
            notify((e as Error).message)
          }
        },
      }),
    })
  }

  /** The folders of feeds to move one into, or out of the one it is in; a name no folder has makes that folder. */
  function chooseFeedFolder(feed: Folder) {
    const feedFolders = (folders[FEEDS] ?? []).filter((f) => f.role === 'folder')
    const from = feedFolders.find((f) => f.path === feed.parent)
    setOverlay({
      name: 'palette',
      commands: [
        ...(from ? [{ id: 'out', ...named('Out of {from}', { from: from.name }), group: feed.name, run: () => moveFeed(feed.path, '') }] : []),
        ...feedFolders.filter((f) => f !== from).map((f) => ({ id: f.path, label: f.name, group: feed.name, run: () => moveFeed(feed.path, f.name) })),
      ],
      placeholder: t('Move {feed} to…', { feed: feed.name }),
      typed: (name) =>
        feedFolders.some((f) => f.name.toLowerCase() === name.trim().toLowerCase())
          ? null
          : { id: 'new-folder', ...named('New folder {name}', { name }), group: feed.name, run: () => moveFeed(feed.path, name) },
    })
  }

  async function refreshFeed(feed: Folder) {
    try {
      await api('feeds/refresh', { id: feed.path })
      await refreshFolders()
      refreshUnread()
      if (view.account === FEEDS) load()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function copyFeedAddress(url: string) {
    navigator.clipboard
      .writeText(url)
      .then(() => notify(t('Copied the feed’s address')))
      .catch((e) => notify(e.message))
  }

  /** Unsubscribing forgets everything a feed brought, so it asks once more, in the palette. */
  function confirmUnfollow(feed: Folder) {
    setOverlay({
      name: 'palette',
      commands: [{ id: 'unsubscribe', label: t('Unsubscribe and forget its items'), group: feed.name, run: () => unfollow([feed.path]) }],
      placeholder: t('Unsubscribe from {feed}?', { feed: feed.name }),
    })
  }

  /** A feed just followed: its folder is listed, and shown. */
  async function followed(feed: Feed) {
    await refreshFolders().catch(() => {})
    refreshUnread()
    show({ account: FEEDS, folder: feed.id })
    notify(t('Subscribed to {feed}', { feed: feed.title }))
  }

  /** Stops following feeds, which forgets what they brought; the view of one goes back to all feeds, or to the inbox after the last. */
  async function unfollow(ids: string[]) {
    if (!ids.length) return
    const names = ids.map((id) => folders[FEEDS]?.find((f) => f.path === id)?.name ?? t('the feed'))
    try {
      for (const id of ids) await api(`feeds/${id}`, undefined, 'DELETE')
    } catch (e) {
      return notify((e as Error).message)
    }
    // Its view, if it is shown, goes as the folders are listed without it.
    if (!inFeeds) load()
    await refreshFolders().catch(() => {})
    refreshUnread()
    notify(ids.length > 1 ? t('Unsubscribed from {n} feeds', { n: ids.length }) : t('Unsubscribed from {feed}', { feed: names[0] }))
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

  // The person panel; see PERSON.md.
  const personSettings = settings.person ?? {}
  const ownAddresses = new Set([...(accounts ?? []).map((a) => a.email), ...Object.values(identities).flat().map((i) => i.email)])
  const isMe = (p: Person) => ownAddresses.has(p.address?.toLowerCase() ?? '')
  // In a list of mail, the panel shows the people of the selected conversation, where the list keeps its room beside it.
  // A feed's item has nobody to show.
  const listThread = !openThread && !elsewhere && !inContacts && !besideList && threads[index] && !isFeed(threads[index]) ? threads[index] : null
  const personThread = openThread ?? listThread
  const readList = openThread && !isFeed(openThread) ? (openConversation ?? openThread.messages) : (listThread?.messages ?? [])
  /** Whose a message is: its sender, or for one of yours, the first person it went to. */
  const personOfMessage = (m?: Summary | null) => (m ? (isMe(m.from) ? m.to.find((p) => p.address && !isMe(p)) : m.from) : undefined)
  const peopleHere = [
    ...new Map(
      readList
        .flatMap((m) => [m.from, ...m.to, ...(copiedTo[m.id] ?? [])])
        .filter((p) => p.address && !isMe(p))
        .map((p) => [p.address!.toLowerCase(), p]),
    ).values(),
  ]
  const focusedHere = focusedMessage && readList.some((m) => m.id === focusedMessage.id) ? focusedMessage : null
  // In Contacts, the panel shows the contact picked, always.
  const shownContacts = useMemo(() => {
    const listed = filterContacts((contacts ?? []).filter((c) => contactsShown === 'all' || c.saved), contactFilter)
    const known = new Set(contacts?.map((c) => c.address))
    return [...listed, ...(contactsShown === 'all' ? directory.filter((c) => !known.has(c.address)) : [])]
  }, [contacts, contactFilter, contactsShown, directory])
  const contactAt = Math.min(contactIndex, Math.max(shownContacts.length - 1, 0))
  const pickedContact = inContacts && !elsewhere ? shownContacts[contactAt] : undefined
  const shownPerson: Person | undefined = pickedContact
    ? { name: pickedContact.name, address: pickedContact.address }
    : (peopleHere.find((p) => p.address!.toLowerCase() === personPicked) ??
      personOfMessage(focusedHere) ??
      personOfMessage(readList.findLast((m) => !m.draft && !isMe(m.from)) ?? readList.at(-1)))
  const shownAddress = shownPerson?.address?.toLowerCase() ?? null
  const personInfo = shownAddress ? (people[shownAddress] ?? null) : null
  // The day, with 0, takes the person panel's place; in Contacts, the panel shows the contact picked, always.
  const personVisible =
    Boolean(pickedContact && !dayShown) ||
    Boolean(openThread && shownPerson && !dayShown && (!personSettings.hidden || personOver)) ||
    Boolean(listThread && shownPerson && !dayShown && ((!personSettings.hidden && roomForPerson()) || personOver))
  // Where the conversation would get too narrow beside the person panel or the day, they show over it instead; in People,
  // the panel gives way where the list would have less than 312 px left.
  const cramped = !panelFits(dayShown ? sizeOf('day') : sizeOf('person'))
  const squeezed = room.width - sizeOf('person') < 312
  const personRows = rowsOf(personInfo, { threadId: personThread?.latest.threadId ?? null, ids: idsOf(readList) })

  // Each conversation starts with the person it names, and the keys in it; in the list, as each is selected.
  useEffect(() => {
    setPersonPicked(null)
    setPersonRow(null)
    if (!personThread) setPersonOver(false)
  }, [personThread?.id])

  // What is known shows at once, and is asked again each time someone is shown, as mail with them may have come since.
  useEffect(() => {
    if (!personVisible || !shownAddress) return
    let current = true
    api<PersonInfo>(`person?${query({ address: shownAddress })}`)
      .then((info) => current && setPeople((known) => ({ ...known, [shownAddress]: info })))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [personVisible, shownAddress])

  function savePerson(changes: NonNullable<Settings['person']>) {
    const next = { ...settings.person, ...changes }
    setSettings((s) => ({ ...s, person: next }))
    api('settings', { person: next }).catch((e) => notify(e.message))
  }

  /** I: hides or shows the panel where it fits beside the conversation, and shows it over a conversation it doesn't. */
  function togglePerson() {
    if (personOver) return (setPersonOver(false), setPersonRow(null))
    if (roomForPerson()) savePerson({ hidden: !personSettings.hidden })
    else setPersonOver(true)
  }

  /** [ and ]: the previous or next person in the conversation. */
  function stepPerson(delta: number) {
    if (peopleHere.length < 2) return
    const at = peopleHere.findIndex((p) => p.address!.toLowerCase() === shownAddress)
    setPersonPicked(peopleHere[(at + delta + peopleHere.length) % peopleHere.length].address!.toLowerCase())
    setPersonRow(null)
  }

  /** A new message to someone, from the account the conversation shown is in, else the one a new message would be from. */
  function writeToPerson(person = shownPerson) {
    const id = personThread ? personThread.accountId : openThread && !isFeed(openThread) ? openThread.accountId : writingAccount()
    if (!person?.address || !id) return
    const address = person.address.toLowerCase()
    showDraft({ draft: { ...blankDraft(id, settings.signatures?.[id]), to: formatPerson({ name: people[address]?.name || person.name, address }) } })
  }

  /** Searches all accounts for mail with someone, from wherever this is, the panel going with it. */
  function searchWith(query: string) {
    setPersonOver(false)
    setPersonRow(null)
    setView({})
    searchFor(query)
  }

  /** What can be done with someone: what a click on their profile, a right-click on them, . and ⌘K offer. */
  function personCommands(person: Person): Command[] {
    const address = person.address?.toLowerCase()
    if (!address) return []
    const name = people[address]?.name || displayName(person)
    const first = name.split(/\s+/)[0]
    const group = t('People')
    return [
      { id: 'person-write', ...named('Write to {name}', { name }), group, keys: 'C', run: () => writeToPerson(person) },
      { id: 'person-mail', ...named('All mail with {name}', { name }), group, keys: `with:${address}`, run: () => searchWith(`with:${address}`) },
      { id: 'person-files', ...named('Files with {name}', { name }), group, run: () => searchWith(`with:${address} has:attachment`) },
      { id: 'person-copy', ...named('Copy {address}', { address }), group, run: () => copyAddress(address) },
      ...(!imagesAllowed(address, settings.imagesFrom ?? [])
        ? [{ id: 'person-images', ...named('Always show images from {name}', { name: first }), group, run: () => trust(address) }]
        : []),
      ...(savable(address).length ? [{ id: 'person-save', ...named('Save {name} to contacts', { name }), group, run: () => chooseWhereToSave(person) }] : []),
      settings.blocked?.[address]
        ? { id: 'person-unblock', ...named('Unblock {name}', { name }), group, run: () => unblockPerson(address) }
        : { id: 'person-block', ...named('Block {name}', { name }), group, run: () => blockPerson(address, name) },
    ]
  }

  /**
   * Where Save to contacts may add someone: Google and Microsoft accounts and the CardDAV address books that may be written
   * to, while they are known to be saved in none, and aren't a list or a machine.
   */
  function savable(address: string): (Account | AddressBook)[] {
    const info = people[address]
    const saved = info?.saved ?? shownContacts.find((c) => c.address === address)?.saved
    if (saved !== false || info?.bulk) return []
    return [...(accounts ?? []).filter((a) => a.kind !== 'password'), ...addressBooks.filter((b) => b.kind === 'carddav' && b.writable)]
  }

  /** Asks where to save someone, when there is more than one place, then saves them there. */
  function chooseWhereToSave(person: Person) {
    const among = savable(person.address!.toLowerCase())
    if (among.length === 1) return saveToContacts(person, among[0])
    setOverlay({
      name: 'palette',
      placeholder: t('Save to the contacts of…'),
      commands: among.map((place) =>
        'email' in place
          ? { id: `save:${place.id}`, label: accountName(place), group: place.label ? place.email : KIND_NAMES[place.kind], run: () => saveToContacts(person, place) }
          : { id: `save:${place.id}`, label: place.name, group: t('Address books'), run: () => saveToContacts(person, place) },
      ),
    })
  }

  /** Adds someone to an account's contacts or an address book, asking for the permission first where the account hasn't given it. */
  async function saveToContacts(person: Person, place: Account | AddressBook) {
    const address = person.address!.toLowerCase()
    const info = people[address]
    const contact = shownContacts.find((c) => c.address === address)
    const name = info?.name || contact?.name || displayName(person)
    try {
      await api('contacts/save', { ...('email' in place ? { accountId: place.id } : { bookId: place.id }), address, name, organization: info?.organization ?? contact?.organization ?? '' })
      setPeople((known) => (known[address] ? { ...known, [address]: { ...known[address], saved: true } } : known))
      setContacts((list) => list?.map((c) => (c.address === address ? { ...c, saved: true } : c)) ?? null)
      setDirectory((list) => list.map((c) => (c.address === address ? { ...c, saved: true } : c)))
      notify('email' in place ? t('Saved {name} to {account}’s contacts', { name, account: accountName(place) }) : t('Saved {name} to {book}', { name, book: place.name }))
    } catch (e) {
      const error = e as Error & { access?: string }
      if (error.access && 'email' in place) setOverlay({ name: 'save-contact', account: place, person: { name, address }, error: error.message })
      else notify(error.message)
    }
  }

  async function refreshBlocked() {
    const { blocked } = await api<Settings>('settings')
    setSettings((s) => ({ ...s, blocked }))
  }

  /**
   * Blocks someone: a filter in every account sends their mail to Trash from now on, and what is in the inbox from them goes
   * there now. Z takes both back.
   */
  async function blockPerson(address: string, name: string) {
    try {
      const { blocked, failed } = await api<{ blocked: boolean; failed: { email: string; error: string }[] }>('block', { address })
      await refreshBlocked()
      failed.forEach((f) => notify(`${f.email}: ${f.error}`, false, 6000))
      if (!blocked) return
      const { messages } = await api<Page>(`messages?${query({ q: `from:${address}` })}`)
      const gone = messages.filter((m) => m.from.address?.toLowerCase() === address)
      const ids = new Set(gone.map((m) => m.id))
      setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
      if (openThread?.messages.some((m) => ids.has(m.id))) setReading(false)
      const moved = gone.length ? api<{ undo: Moved[] }>('move', { items: gone.map(itemOf), to: 'trash' }) : Promise.resolve({ undo: [] as Moved[] })
      remember({
        run: async () => {
          await unblockPerson(address, false)
          const { undo } = await moved
          if (undo.length) await api('restore', { moves: undo })
          latestLoad.current('merge')
          notify(t('{name} is no longer blocked', { name }))
        },
      })
      await moved
      notify(gone.length ? tn(gone.length, 'Blocked {name}; {n} message moved to Trash', 'Blocked {name}; {n} messages moved to Trash', { name }) : t('Blocked {name}', { name }), true)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function unblockPerson(address: string, tell = true) {
    try {
      const { failed } = await api<{ failed: { accountId: string; error: string }[] }>('unblock', { address })
      await refreshBlocked()
      failed.forEach((f) => notify(`${nameOf(f.accountId)}: ${f.error}`, false, 6000))
      if (tell) notify(t('{name} is no longer blocked', { name: address }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** The menu of what can be done with someone, at `at`, or with . under their name in the panel, else the contact picked. */
  function openPersonMenu(person: Person | undefined, at?: { x: number; y: number }) {
    if (!person?.address) return
    const under = document.querySelector('.contacts [data-selected] .more') ?? document.querySelector('.person h2')
    const box = under?.getBoundingClientRect()
    setPersonMenu({ person, ...(at ?? (box ? { x: box.left, y: box.bottom + 4 } : { x: 200, y: 120 })) })
  }

  /** Keys in Contacts: up and down the list, and what to do with the one picked. */
  function onContactsKey(key: string): boolean {
    switch (key) {
      case 'j':
      case 'ArrowDown':
        setContactIndex(Math.min(contactAt + 1, Math.max(shownContacts.length - 1, 0)))
        return true
      case 'k':
      case 'ArrowUp':
        setContactIndex(Math.max(contactAt - 1, 0))
        return true
      case 'Enter':
      case 'o':
        if (pickedContact) searchWith(`with:${pickedContact.address}`)
        return true
      case 'c':
        if (pickedContact) writeToPerson(shownPerson)
        return true
      case '.':
        openPersonMenu(shownPerson)
        return true
      case '/':
        contactField.current?.focus()
        return true
      case 'Escape':
        if (!contactFilter) return false
        setContactFilter('')
        return true
    }
    return false
  }

  /** A conversation or file in the panel: its conversation, found among all mail with them, so U goes back to that. */
  function openPersonRow(row: PersonRow) {
    const m = row.kind === 'conversation' ? row.summary : row.file.message
    pendingOpen.current = { id: m.id, accountId: m.accountId, messageId: m.messageId }
    setPersonRow(null)
    setPersonOver(false)
    setView({})
    searchFor(`with:${shownAddress}`)
  }

  async function quickLookPersonFile(file: PersonFile) {
    try {
      const message = await bodies.get(file.message)
      const attachment = message.attachments.find((a) => a.filename === file.name)
      if (attachment) quickLook(file.message, attachment.index)
      else notify(t('{file} is no longer in that message.', { file: file.name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function copyAddress(address: string) {
    navigator.clipboard
      ?.writeText(address)
      .then(() => notify(t('Copied {address}', { address })))
      .catch(() => {})
  }

  /** Keys while they are in the panel, after ⇧I: up and down its rows, and what to do with the one they are on. */
  function onPersonKey(key: string): boolean {
    const row = personRow === null ? undefined : personRows[personRow]
    switch (key) {
      case 'j':
      case 'ArrowDown':
        setPersonRow((r) => Math.min((r ?? 0) + 1, Math.max(personRows.length - 1, 0)))
        return true
      case 'k':
      case 'ArrowUp':
        setPersonRow((r) => Math.max((r ?? 0) - 1, 0))
        return true
      case 'Enter':
      case 'o':
        if (row) openPersonRow(row)
        return true
      case ' ':
        if (row?.kind === 'file' && desktop.quickLook) quickLookPersonFile(row.file)
        return true
      case 'c':
        writeToPerson()
        return true
      case '.':
        openPersonMenu(shownPerson)
        return true
      case '/':
        setPersonRow(null)
        searchFor(`with:${shownAddress}`)
        return true
      case 'Escape':
      case 'I':
        setPersonRow(null)
        setPersonOver(false)
        return true
    }
    return false
  }

  function openCalendar() {
    if (!calendarOn) return
    setReading(false)
    setTasksOpen(false)
    setCalendarOpen(true)
  }

  function openTasks() {
    if (!tasksOn) return
    setReading(false)
    setCalendarOpen(false)
    setTasksOpen(true)
  }

  // ——— Task lists on this Mac: made, renamed, colored and deleted as folders are, from ⌘K and the menu on a list in Tasks. ———

  /** The step after a list command: which list on this Mac; one alone needs no choosing. */
  function chooseOwnList(placeholder: string, onPick: (list: TaskList) => void) {
    const own = (taskData?.lists ?? []).filter((l) => l.source === 'local')
    if (own.length === 1) return onPick(own[0])
    setOverlay({ name: 'palette', commands: own.map((l) => ({ id: `list:${l.id}`, label: listName(l, accounts ?? []), group: t('On this Mac'), swatch: listColor(l, accounts ?? []), run: () => onPick(l) })), placeholder })
  }

  async function changeTaskList(list: TaskList, patch: Partial<Pick<TaskList, 'name' | 'color'>>, done: string) {
    try {
      await api(`tasks/lists/${encodeURIComponent(list.id)}`, patch, 'PATCH')
      await refreshTasks()
      notify(done)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** ⌘K → Rename task list, or Rename… on a list in Tasks: its new name in the palette. */
  function renameTaskList(list?: TaskList) {
    if (!list) return chooseOwnList(t('Rename task list…'), renameTaskList)
    const name = listName(list, accounts ?? [])
    setOverlay({
      name: 'palette',
      commands: [],
      text: name,
      placeholder: t('New name for {list}…', { list: name }),
      typed: (to) => ({ id: 'name', ...named('Rename {list} to {name}', { list: name, name: to }), group: t('Tasks'), run: () => changeTaskList(list, { name: to }, t('Renamed {list} to {name}', { list: name, name: to })) }),
    })
  }

  /** ⌘K → Task list color, or Color… on a list in Tasks: the folders' colors, or none for the accent. */
  function colorTaskList(list?: TaskList) {
    if (!list) return chooseOwnList(t('Color for which list…'), colorTaskList)
    const name = listName(list, accounts ?? [])
    const set = (color: string | null) => changeTaskList(list, { color }, color ? t('Colored {list}', { list: name }) : t('Took the color off {list}', { list: name }))
    setOverlay({
      name: 'palette',
      commands: [
        ...FOLDER_COLORS.map((c) => ({ id: `color:${c.color}`, label: t(c.name), group: t('On this Mac'), swatch: c.shown, run: () => set(c.shown) })),
        { id: 'color:none', label: t('No color'), group: t('On this Mac'), swatch: null, run: () => set(null) },
      ],
      placeholder: t('Color for {list}…', { list: name }),
    })
  }

  /** ⌘K → Delete task list, or Delete… on a list in Tasks: asks first, saying how many tasks go with it. The last stays. */
  function deleteTaskList(list?: TaskList) {
    if (!list) return chooseOwnList(t('Delete task list…'), deleteTaskList)
    if ((taskData?.lists ?? []).filter((l) => l.source === 'local').length < 2) return notify(t('The last list on this Mac can’t be deleted.'))
    setOverlay({ name: 'delete-task-list', list })
  }

  async function confirmDeleteTaskList(list: TaskList) {
    try {
      await api(`tasks/lists/${encodeURIComponent(list.id)}`, undefined, 'DELETE')
      await refreshTasks()
      notify(t('Deleted {list}', { list: listName(list, accounts ?? []) }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** A list's right-click menu in Tasks: a task in it, another list, and for one on this Mac what a folder's menu has. */
  function taskListMenu(list: TaskList): Command[] {
    const own = list.source === 'local'
    const more = (taskData?.lists ?? []).filter((l) => l.source === 'local').length > 1
    return [
      ...(list.writable ? [{ id: 'menu:task', label: t('New task in it…'), group: '', run: () => taskActions.create({ list: list.id }) }] : []),
      { id: 'menu:new', label: t('New list…'), group: '', run: newTaskList },
      ...(own
        ? [
            { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameTaskList(list) },
            { id: 'menu:color', label: t('Color…'), group: '', run: () => colorTaskList(list) },
            ...(more ? [{ id: 'menu:delete', label: t('Delete…'), group: '', run: () => deleteTaskList(list) }] : []),
          ]
        : []),
    ]
  }

  /** ⌘K → New task list: its name, then it is made on this Mac and shown in Tasks' Lists, where C makes a task in it. */
  function newTaskList() {
    setOverlay({
      name: 'palette',
      commands: [],
      text: '',
      placeholder: t('Name of the new list on this Mac…'),
      typed: (name) => ({
        id: 'name',
        ...named('New list {name}', { name }),
        group: t('Tasks'),
        run: async () => {
          try {
            const list = await api<TaskList>('tasks/lists', { name })
            await refreshTasks()
            notify(t('Made the list {name}', { name: list.name }))
            openTasks()
            setTimeout(() => tasksView.current?.setMode('lists'))
          } catch (e) {
            notify((e as Error).message)
          }
        },
      }),
    })
  }

  /** A task's conversation, found by its Message-ID among all mail, so U goes back to that. */
  const openTaskMail = (mail: TaskMail) => openMail(mail.messageId, mail.accountId ?? undefined)

  /** The conversation of the message with this Message-ID, found among all mail, in `accountId` if it is known. */
  function openMail(messageId: string, accountId?: string) {
    pendingOpen.current = { id: '', accountId, messageId }
    setTasksOpen(false)
    setCalendarOpen(false)
    setView({})
    searchFor(`rfc822msgid:${messageId}`)
    // The search shows what found it, but the keys go to the conversation, as after searching with ↵.
    setTimeout(() => (document.activeElement as HTMLElement | null)?.closest('.search') && (document.activeElement as HTMLElement).blur())
  }

  /** What a task made from a conversation links to: its newest message with a Message-ID; none without one. */
  function mailOf(thread: Thread): TaskMail | undefined {
    const message = thread.messages.findLast((m) => !m.draft && m.messageId) ?? thread.latest
    if (!message.messageId) return undefined
    return { messageId: message.messageId, accountId: thread.accountId, subject: thread.subject || null, from: message.from ? displayName(message.from) : null, date: message.date }
  }

  // ——— Windows of their own, in the app: each another main window, sent where a dispatch: link says. ———

  /** Another main window, at `link`, or at the inbox without one. */
  function newWindow(link?: string) {
    api('windows/main', link ? { link } : {}).catch((e) => notify((e as Error).message))
  }

  const addressOf = (accountId: string) => accounts?.find((a) => a.id === accountId)?.email

  /** The link to a place in the sidebar, the calendar or Tasks; none for feeds, or what every account has together. */
  function linkOf(to: View | 'calendar' | 'tasks'): string | undefined {
    if (to === 'calendar' || to === 'tasks') return `dispatch://${to}`
    if (to.account === CONTACTS) return 'dispatch://people'
    if (to.account === FEEDS || to.role) return undefined
    return `dispatch://open${to.account ? `?${query({ account: addressOf(to.account), folder: to.folder })}` : ''}`
  }

  /** The link to a conversation: its newest message's Message-ID; none without one, or for a feed's item. */
  function linkToThread(thread: Thread | undefined) {
    const mail = thread && !isFeed(thread) ? mailOf(thread) : undefined
    return mail && `dispatch://message?${query({ id: mail.messageId, account: addressOf(thread!.accountId) })}`
  }

  /**
   * The link to what shows: the calendar, Tasks or People, the conversation open or picked in the list, or else the search
   * or the folder.
   */
  function linkHere(): string | undefined {
    if (calendarOpen || tasksOpen) return linkOf(calendarOpen ? 'calendar' : 'tasks')
    if (inContacts) return linkOf(view)
    const conversation = linkToThread(current)
    if (conversation) return conversation
    if (search && !inFeeds) return `dispatch://search?${query({ q: search, account: view.account && addressOf(view.account) })}`
    return linkOf(view)
  }

  /** ⇧⌘O: what shows, in a new window; nothing where it can't be. */
  function openHereInWindow() {
    const link = linkHere()
    if (link) newWindow(link)
    return Boolean(link)
  }

  /** T: a task from a conversation, linked to its newest message, which ⌘↵ makes and marks the conversation Done. */
  function taskFrom(thread: Thread | undefined) {
    if (!tasksOn || !thread || isFeed(thread)) return false
    const mail = mailOf(thread)
    if (!mail) return notify(t('That message has no Message-ID to link a task to.')), true
    const subject = (thread.subject || '').replace(/^((re|fwd?|aw|wg|sv|vs)\s*:\s*)+/i, '').trim()
    taskActions.create({ text: subject, mail, andDone: { label: t('and mark the conversation Done'), run: () => markDone([thread]) } })
    return true
  }

  /** V in Tasks: another list for a task, from the palette. */
  function chooseTaskList(task: Task) {
    const lists = (taskData?.lists ?? []).filter((l) => l.writable && !l.hidden && l.id !== task.list)
    if (!lists.length) return notify(t('There is no other list to move it to.'))
    setOverlay({
      name: 'palette',
      placeholder: t('Move “{title}” to…', { title: task.title }),
      commands: lists.map((l) => ({ id: `task-list ${l.id}`, label: listName(l, accounts ?? []), group: t('Lists'), swatch: listColor(l, accounts ?? []), run: () => void taskActions.change(task, { list: l.id }).then((moved) => moved && notify(t('Moved to {list}', { list: listName(l, accounts ?? []) }))) })),
    })
  }

  /** Shows the day beside the mail, or hides it: today's, or that of the invitation being read. */
  function toggleDay() {
    if (dayShown) return setDayShown(null)
    if (!calendarOn) return
    const invite = invited && openThread?.id === invited.threadId ? invited : null
    setDayShown(startOfDay(invite ? new Date(invite.start) : new Date()))
  }

  /** A view picked in the sidebar, which ends a search. */
  function show(next: View) {
    // The view picked may be the one under the calendar already, which then shows again.
    setCalendarOpen(false)
    setTasksOpen(false)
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

  /** G and a key, as the sidebar picks: with several accounts a folder has to be picked per account, so the palette opens filtered to it. */
  function goTo(role: string) {
    if (role === 'calendar') return openCalendar()
    if (role === 'tasks') return openTasks()
    if (role === 'inbox') return show(view.account && !inContacts ? { account: view.account } : {})
    const candidates = inFeeds ? [FEEDS] : (accounts ?? []).filter((a) => !view.account || inContacts || a.id === view.account).map((a) => a.id)
    const found = candidates.flatMap((id) => (folders[id] ?? []).filter((f) => f.role === role).map((f) => ({ account: id, folder: f.path })))
    if (found.length === 1) show(found[0])
    // From All accounts, theirs together, where it has it.
    else if (found.length > 1 && together && !inFeeds && (!view.account || inContacts) && TOGETHER.includes(role)) show({ role })
    // The palette finds folders by the names it shows them by.
    else if (found.length > 1) setOverlay({ name: 'palette', text: roleName(role) })
    else notify(t('There is no {folder} folder.', { folder: roleName(role) }))
  }

  function openSearch() {
    setLeavingSearch(false)
    setSearchText(search)
  }

  /** A message Ask your mail answered from: its conversation, found by the search that found it, so U goes back to that. */
  function openFound({ summary, query }: Found) {
    setOverlay(null)
    pendingOpen.current = { id: summary.id, accountId: summary.accountId, messageId: summary.messageId }
    setView({})
    searchFor(query)
  }

  /** Search as you'd say it: `?` and words become one search in Dispatch's words, which the field then shows. */
  async function searchAsSaid(text: string) {
    setAsking(true)
    try {
      const { query } = await api<{ query: string }>('ai/query', { text })
      searchFor(query)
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

  // Saved searches: kept in the settings, under Searches in the sidebar and in ⌘K.
  const searches = settings.searches ?? []
  const shownSaved = savedShown(searches, view, search)
  // Those that split an inbox take what they find there into lists of their own (server/splits.js), which count apart.
  const saveSearches = (list: SavedSearch[]) => {
    setSettings((s) => ({ ...s, searches: list }))
    api('settings', { searches: list })
      .then(refreshUnread)
      .catch((e) => notify(e.message))
  }

  // The splits of the inbox shown, and the one whose list shows; an inbox without the split asked for shows its own list.
  const inboxView: View = { account: view.account, folder: view.folder, role: view.role }
  const splits = splitsIn(searches, inboxView)
  const splitShown = splits.find((s) => s.id === view.split)
  const splitsShown = settings.splitsShown ?? 'tabs'
  useEffect(() => {
    if (settingsLoaded && view.split && !splitShown) setView(({ split, ...rest }) => rest)
  }, [settingsLoaded, view.split, splitShown])

  /** ⌘1 to ⌘9, a tab or the sidebar: the inbox's own list, or a split of it. */
  function showSplit(id?: string) {
    setReading(false)
    show({ ...inboxView, ...(id && { split: id }) })
  }

  /** The split-off sheet: a search to take out of the inbox shown into a split, what is searched for to begin with. */
  const splitOff = (query = '') => setOverlay({ name: 'split', query })

  /** Splits the inbox by a search: a saved one with these words here, or a new one, which then shows. */
  function makeSplit({ name, query, notify: loud }: { name: string; query: string; notify: boolean }) {
    const known = searches.find((s) => s.query.trim() === query && splittable(viewOf(s)) && (s.account ?? '') === (inboxView.account ?? ''))
    const split = known ? { ...known, name: name || known.name, split: true, notify: loud } : { ...savedOf(searches, name || query, query, inboxView), split: true, notify: loud }
    saveSearches(known ? searches.map((s) => (s.id === known.id ? split : s)) : [...searches, split])
    setOverlay(null)
    showSplit(split.id)
    notify(t('Split off {name}', { name: split.name }))
  }

  /** Done with all of a split: every conversation of it, not only those loaded, marked done at once, as E would. */
  async function doneWithAll() {
    const all: Summary[] = []
    let at: Cursor | null = null
    do {
      const page: Page = await api<Page>(`messages?${query({ account: view.account, split: view.split, cursor: at ? JSON.stringify(at) : undefined })}`)
      all.push(...page.messages)
      at = page.cursor
    } while (at && all.length < 5000)
    const list = threadsOf(all)
    if (list.length) markDone(list)
  }

  /** A search typed, or picked from the recent ones: it searches, and is the newest of the recent searches. */
  function searchTyped(query: string) {
    setLeavingSearch(false)
    setSearch(query)
    if (query) saveSettings({ recentSearches: withRecent(settings.recentSearches ?? [], query) })
  }

  /** ⌘S, or ⌘K → Save this search: what the field says, or what was searched for, by a name typed in the palette. */
  function saveSearch() {
    const query = (searchText ?? search).trim()
    if (!query) return notify(t('Search for something first, then save it.'))
    const known = savedShown(searches, view, query)
    if (known) return notify(t('This search is saved as {name}', { name: known.name }))
    setOverlay({
      name: 'palette',
      commands: [],
      text: query,
      placeholder: t('Name of the saved search…'),
      typed: (name) => ({
        id: 'name',
        ...named('Save as {name}', { name }),
        group: t('Searches'),
        run: () => {
          saveSearches([...searches, savedOf(searches, name, query, view)])
          searchFor(query)
          notify(t('Saved the search {name}', { name }))
        },
      }),
    })
  }

  /**
   * A saved search, picked in the sidebar or ⌘K: its words, in the list it was saved in, or all accounts' if that list has
   * gone; one that splits the inbox, its split.
   */
  function openSaved(saved: SavedSearch) {
    const there = viewOf(saved)
    const gone = there.account && there.account !== FEEDS && !accounts?.some((a) => a.id === there.account)
    setCalendarOpen(false)
    setReading(false)
    if (saved.split && !gone && splitsIn(searches, there).includes(saved)) return show({ ...there, split: saved.id })
    setView(gone ? {} : there)
    searchFor(saved.query)
  }

  /** Make a filter from a search: a new filter for the accounts it searches, for what of it a filter can be for. */
  function filterIn(where: { account?: string; query: string }) {
    const accountIds = where.account && where.account !== FEEDS && where.account !== CONTACTS ? [where.account] : (accounts ?? []).map((a) => a.id)
    setOverlay({ name: 'new-filter', accountIds, query: where.query })
  }

  /** Where a saved search searches, in words, as Settings → Searches lists it. */
  function whereOf(saved: SavedSearch) {
    const account = accounts?.find((a) => a.id === saved.account)
    if (!account) return saved.role ? t('{folder}, all accounts', { folder: roleName(saved.role) }) : t('All accounts')
    const folder = saved.folder && folders[account.id]?.find((f) => f.path === saved.folder)
    return folder ? `${accountName(account)}, ${folderName(folder)}` : accountName(account)
  }

  /** ⌘K's saved searches: each to open, saving the search shown, a filter from it, and the saved ones in Settings. */
  const searchCommands = (): Command[] => [
    ...(search && !inFeeds && !inContacts
      ? [
          ...(shownSaved ? [] : [{ id: 'save-search', label: t('Save this search'), group: t('Searches'), keys: k('save-search'), run: saveSearch }]),
          { id: 'filter-from-search', label: t('Make a filter from this search'), group: t('Searches'), run: () => filterIn({ ...view, query: search }) },
          ...(splittable(view) ? [{ id: 'split-search', label: t('Split the inbox by this search'), group: t('Searches'), run: () => splitOff(search) }] : []),
        ]
      : []),
    ...(splittable(view) && !inContacts ? [{ id: 'split-off', label: t('Split off a search'), group: t('Searches'), run: () => splitOff(search) }] : []),
    ...(view.split && splitShown && !search
      ? [{ id: 'split-done', ...named('Done with all of {name}', { name: splitShown.name }), group: t('Searches'), run: () => doneWithAll().catch((e) => notify(e.message)) }]
      : []),
    ...(searches.some((s) => s.split)
      ? [
          {
            id: 'splits-shown',
            label: splitsShown === 'sidebar' ? t('Show splits above the list') : t('Show splits in the sidebar'),
            group: t('Searches'),
            run: () => saveSettings({ splitsShown: splitsShown === 'sidebar' ? 'tabs' : 'sidebar' }),
          },
        ]
      : []),
    ...searches.map((s) => ({ id: `saved:${s.id}`, label: s.name, group: t('Saved searches'), run: () => openSaved(s) })),
    ...(settings.recentSearches?.length
      ? [{ id: 'clear-recent-searches', label: t('Clear recent searches'), group: t('Searches'), run: () => (saveSettings({ recentSearches: [] }), notify(t('Cleared recent searches'))) }]
      : []),
  ]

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
        if (!openThread) extend(id === 'select-next' ? 1 : -1)
        return true
      case 'select':
        if (!openThread) check(index)
        return true
      case 'select-all':
        if (!openThread) setChecked(new Set(threads.map((t) => t.id)))
        return true
      case 'open':
        if (!openThread) open(index)
        return true
      case 'back':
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
        reply(id === 'reply' ? 'reply' : id === 'reply-all' ? 'all' : id === 'reply-list' ? 'list' : 'forward')
        return true
      case 'compose':
        compose()
        return true
      // ⌘D, reading: a reply, already listening.
      case 'dictate-reply':
        if (!openThread || !dictating || isFeed(openThread)) return false
        reply('reply', true)
        return true
      case 'new-event':
        if (calendarOn) eventDialogs.actions.create()
        return calendarOn
      case 'new-task':
        if (tasksOn) taskActions.create()
        return tasksOn
      case 'task':
        return taskFrom(targets()[0])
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
      case 'day-panel':
        toggleDay()
        return true
      case 'person-panel':
        if (personThread) togglePerson()
        return Boolean(personThread)
      case 'person-into':
        if (!personThread || !shownPerson) return false
        if (!personVisible || !roomForPerson()) setPersonOver(true)
        setPersonRow(0)
        return true
      case 'person-previous':
      case 'person-next':
        stepPerson(id === 'person-next' ? 1 : -1)
        return Boolean(personThread)
      case 'person-menu':
        if (personThread) openPersonMenu(shownPerson)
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
      const found = lookup(keymap, key, place) ?? (ctrl && lookup(keymap, ctrl, place))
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
      if (overlay || eventDialogs.open || taskDialogs.open) {
        if (e.key === 'Escape') setOverlay(null)
        return
      }
      // ⌘S saves the search typed, from its field too.
      if (inField && !((found === 'sidebar' || found === 'save-search') && commanded(key))) return
      if (key === 'Tab' || key === '⇧Tab') {
        e.preventDefault()
        if (tasksOpen) {
          if (key === 'Tab') tasksView.current?.act('task-step')
        } else if (!openThread && !calendarOpen) cycleInbox(e.shiftKey ? -1 : 1)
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
      if (personThread && personRow !== null && onPersonKey(typed)) {
        e.preventDefault()
        return
      }
      if (personThread && personOver && key === 'Esc') {
        e.preventDefault()
        setPersonOver(false)
        return
      }
      // In People, its own keys come first.
      if (inContacts && !openThread && onContactsKey(typed)) {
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
  const sender = current ? senderOf(current, isOwn) : undefined
  const picked = openThread ? 0 : threads.filter((t) => checked.has(t.id)).length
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

  // What waits for servers that can't be reached: what was done offline, to call off, and mail sent offline, to edit.
  const emailOf = (id: string) => accounts?.find((a) => a.id === id)?.email ?? id
  const waitingCommands: (Command & { accountId?: string })[] = [
    ...outbox.waiting.map((w) => ({ id: `outbox:${w.id}`, label: t('Call off: {what}', { what: w.what }), group: t('Waiting for {account}', { account: emailOf(w.accountId) }), accountId: w.accountId, run: () => callOff(w.id) })),
    ...scheduled.sends
      .filter((s) => s.soon)
      .map((s) => ({
        id: `send:${s.id}`,
        ...named('Edit {subject} to {to}', { subject: s.subject || t('(no subject)'), to: s.to.replace(/[\s,]+$/, '') }),
        group: t('Waiting for {account} to send', { account: emailOf(s.accountId) }),
        accountId: s.accountId,
        run: () => editScheduled(s.id),
      })),
    ...(outbox.offline.length || outbox.waiting.length ? [{ id: 'outbox-retry', label: t('Try again now'), group: t('Offline'), run: tryAgain }] : []),
  ]

  /** The calendar's commands, while it is on: what moves about it while it shows, and the day beside the mail otherwise. */
  const calendarCommands = (): Command[] => [
    { id: 'calendar', label: t('Calendar'), group: t('Calendar'), keys: k('calendar'), run: openCalendar },
    ...(calendarOpen
      ? [
          { id: 'calendar-today', label: t('Today'), group: t('Calendar'), keys: k('calendar-today'), run: () => calendarView.current?.today() },
          { id: 'calendar-day', label: t('Day'), group: t('Calendar'), keys: k('calendar-day'), run: () => calendarView.current?.setMode('day') },
          { id: 'calendar-week', label: t('Week'), group: t('Calendar'), keys: k('calendar-week'), run: () => calendarView.current?.setMode('week') },
          { id: 'calendar-agenda', label: t('Agenda'), group: t('Calendar'), keys: k('calendar-agenda'), run: () => calendarView.current?.setMode('agenda') },
        ]
      : [{ id: 'day-panel', label: dayShown ? t('Hide the day') : t('Show the day'), group: t('Calendar'), keys: k('day-panel'), run: toggleDay }]),
    { id: 'new-event', label: t('New event'), group: t('Calendar'), keys: k('new-event'), run: () => eventDialogs.actions.create() },
    { id: 'new-event-editor', label: t('New event in the editor'), group: t('Calendar'), run: () => eventDialogs.actions.create(undefined, true) },
    { id: 'subscribe-calendar', label: t('Subscribe to a calendar'), group: t('Calendar'), run: () => setOverlay({ name: 'subscribe-calendar' }) },
    { id: 'manage-calendars', label: t('Manage calendars'), group: t('Calendar'), run: () => openSettings('calendars') },
  ]

  /** In the app: a new window, and what shows, the calendar, Tasks or People in one of their own. */
  const windowCommands = (): Command[] => {
    const here = linkHere()
    const thread = !elsewhere && !inContacts && linkToThread(current)
    return [
      { id: 'window-new', label: t('New window'), group: t('Windows'), keys: k('window-new'), run: () => newWindow() },
      ...(here
        ? [{ id: 'window-open', label: thread ? t('Open the conversation in a new window') : t('Open in a new window'), group: t('Windows'), keys: k('window-open'), run: () => newWindow(here) }]
        : []),
      ...(calendarOn && !calendarOpen ? [{ id: 'window-calendar', label: t('Calendar in a new window'), group: t('Windows'), run: () => newWindow(linkOf('calendar')) }] : []),
      ...(tasksOn && !tasksOpen ? [{ id: 'window-tasks', label: t('Tasks in a new window'), group: t('Windows'), run: () => newWindow(linkOf('tasks')) }] : []),
      ...(peopleOn && !inContacts ? [{ id: 'window-people', label: t('People in a new window'), group: t('Windows'), run: () => newWindow(linkOf({ account: CONTACTS })) }] : []),
    ]
  }

  /** Tasks' commands, while they are on: what shows them, and what moves about them while they show. */
  const taskCommands = (): Command[] => [
    { id: 'tasks', label: t('Tasks'), group: t('Tasks'), keys: k('tasks'), run: openTasks },
    { id: 'new-task', label: t('New task'), group: t('Tasks'), keys: k('new-task'), run: () => taskActions.create() },
    ...(!elsewhere && mailOnly && current ? [{ id: 'task', label: t('Task from this conversation'), group: t('Tasks'), keys: k('task'), run: () => void taskFrom(targets()[0]) }] : []),
    ...(openThread && mailOnly && settings.ai?.ready ? [{ id: 'ai-tasks', label: t('Suggest tasks from this conversation'), group: t('Tasks'), run: () => void reader.current?.act('ai-tasks') }] : []),
    ...(tasksOpen
      ? (['today', 'upcoming', 'anytime', 'lists'] as const).map((mode) => ({
          id: `tasks-${mode}`,
          label: t('Tasks: {view}', { view: t(TASK_MODES.find((m) => m.mode === mode)!.label) }),
          group: t('Tasks'),
          keys: k(`tasks-${mode}`),
          run: () => tasksView.current?.setMode(mode),
        }))
      : []),
    { id: 'task-lists', label: t('Manage task lists'), group: t('Tasks'), run: () => openSettings('tasks') },
    { id: 'new-task-list', label: t('New task list'), group: t('Tasks'), run: newTaskList },
    { id: 'rename-task-list', label: t('Rename task list'), group: t('Tasks'), run: () => renameTaskList() },
    { id: 'task-list-color', label: t('Task list color'), group: t('Tasks'), run: () => colorTaskList() },
    ...((taskData?.lists ?? []).filter((l) => l.source === 'local').length > 1 ? [{ id: 'delete-task-list', label: t('Delete task list'), group: t('Tasks'), run: () => deleteTaskList() }] : []),
    { id: 'tasks-refresh', label: t('Fetch tasks again'), group: t('Tasks'), run: () => void api<{ changed: boolean }>('tasks/refresh', {}).then(refreshTasks).catch((e) => notify((e as Error).message)) },
  ]

  const commands: Command[] = withWords([
    { id: 'compose', label: t('Compose'), group: t('Actions'), keys: k('compose'), run: () => compose() },
    ...(dictating
      ? [
          { id: 'dictate', label: t('Dictate a message'), group: t('Actions'), run: () => compose(true) },
          ...(openThread && !isFeed(openThread) ? [{ id: 'dictate-reply', label: t('Dictate a reply'), group: t('Actions'), keys: k('dictate-reply'), run: () => reply('reply', true) }] : []),
        ]
      : []),
    { id: 'voice-settings', label: t('Dictation settings'), group: t('Settings'), run: () => openSettings('writing') },
    ...(desktop.windows ? [{ id: 'compose-window', label: t('Compose in its own window'), group: t('Actions'), keys: k('compose-window'), run: composeInWindow }] : []),
    ...(desktop.windows ? windowCommands() : []),
    ...templates.map((template) => ({ id: `template ${template.id}`, ...named('New message from ;{name}', { name: template.name }), group: t('Templates'), run: () => startFrom(template) })),
    ...(calendarOn ? calendarCommands() : [{ id: 'calendar-on', label: t('Turn on the calendar'), group: t('Calendar'), run: () => openSettings('views') }]),
    ...(tasksOn ? taskCommands() : [{ id: 'tasks-on', label: t('Turn on Tasks'), group: t('Tasks'), run: () => openSettings('views') }]),
    ...(peopleOn ? [] : [{ id: 'people-on', label: t('Turn on People'), group: t('People'), run: () => openSettings('views') }]),
    { id: 'address-books', label: t('Address books'), group: t('People'), run: () => setOverlay({ name: 'address-books' }) },
    ...(bookable
      ? [
          { id: 'copy-booking-link', label: t('Copy booking link'), group: t('Booking'), run: () => copyBookingLink() },
          { id: 'booking-link-new', label: t('Get a booking link'), group: t('Booking'), run: () => setOverlay({ name: 'booking-link' }) },
          { id: 'booking-links', label: t('Booking links'), group: t('Booking'), run: showBookingLinks },
          { id: 'booking-settings', label: t('Booking settings'), group: t('Settings'), run: () => openSettings('booking') },
          ...(composing && bookable.personal.open ? [{ id: 'share-availability', label: t('Share availability'), group: t('Booking'), run: () => setShareRequest((n) => n + 1) }] : []),
        ]
      : []),
    { id: 'search', label: t('Search'), group: t('Actions'), keys: k('search'), run: openSearch },
    ...searchCommands(),
    { id: 'undo', label: t('Undo'), group: t('Actions'), keys: k('undo'), run: undoLast },
    { id: 'select-all', label: t('Select all'), group: t('Actions'), keys: k('select-all'), run: () => setChecked(new Set(threads.map((t) => t.id))) },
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
          ...(current ? [{ id: 'source', label: t('Show original'), group: t('Actions'), run: showOriginal }] : []),
          { id: 'spam', label: viewRole === 'spam' ? t('Not spam') : t('Mark as spam'), group: t('Actions'), keys: k('spam'), run: () => spam(targets()) },
        ]
      : []),
    ...(openThread && desktop.print
      ? [
          { id: 'print', label: t('Print'), group: t('Actions'), keys: k('print'), run: () => print('print') },
          ...(openConversationLength > 1 ? [{ id: 'print-message', label: t('Print this message'), group: t('Actions'), run: () => print('print', true) }] : []),
        ]
      : []),
    ...(openThread && desktop.pdf
      ? [
          { id: 'save-pdf', label: t('Save as PDF'), group: t('Actions'), run: () => print('pdf') },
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
    { id: 'refresh', label: t('Refresh'), group: t('Actions'), run: refresh },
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
          { id: 'new-feed-folder', label: t('New folder of feeds'), group: t('Feeds'), run: newFeedFolder },
          { id: 'manage-feeds', label: t('Feed settings'), group: t('Feeds'), run: () => openSettings('feeds') },
        ]
      : [{ id: 'feeds-on', label: t('Turn on feeds'), group: t('Feeds'), run: () => openSettings('feeds') }]),
    // Off, AI's commands give way to the one that turns it on.
    ...(settings.ai?.ready
      ? openThread && !isFeed(openThread)
        ? [{ id: 'ai', label: t('Summarize this conversation'), group: t('Actions'), keys: k('ai'), run: () => reader.current?.act('ai') }]
        : [{ id: 'ai', label: t('Ask your mail'), group: t('Actions'), keys: k('ai'), run: () => setOverlay({ name: 'ask' }) }]
      : []),
    settings.ai?.on
      ? { id: 'ai-settings', label: t('AI settings'), group: t('Settings'), run: () => openSettings('ai') }
      : { id: 'ai-on', label: t('Turn on AI'), group: t('Settings'), run: () => openSettings('ai') },
    ...(feedOfView ? [{ id: 'unfollow', ...named('Unsubscribe from {feed}', { feed: feedOfView.name }), group: t('Feeds'), run: () => unfollow([feedOfView.path]) }] : []),
    { id: 'sidebar', label: sidebar.hidden ? t('Show sidebar') : t('Hide sidebar'), group: t('Actions'), keys: k('sidebar'), run: toggleSidebar },
    {
      id: 'sidebar-rail',
      label: rail ? t('Show the sidebar in full') : t('Show the sidebar as icons'),
      group: t('Actions'),
      run: () => saveSettings({ sidebar: { ...sidebar, hidden: false }, sizes: { ...settings.sizes, sidebar: rail ? undefined : SIDEBAR_RAIL } }),
    },
    ...(personThread ? [{ id: 'person-panel', label: personVisible ? t('Hide person panel') : t('Show person panel'), group: t('Actions'), keys: k('person-panel'), run: togglePerson }] : []),
    ...(shownPerson ? personCommands(shownPerson) : []),
    { id: 'settings', label: t('Settings'), group: t('Settings'), keys: k('settings'), run: () => openSettings('general') },
    { id: 'appearance', label: t('Appearance'), group: t('Settings'), run: () => openSettings('appearance') },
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
      run: () => chooseAccounts(t('Settings for…'), ([a]) => openSettings('accounts', { name: 'settings', id: a.id })),
    },
    { id: 'accounts', label: t('Accounts'), group: t('Settings'), run: () => openSettings('accounts') },
    { id: 'add-account', label: t('Add account'), group: t('Settings'), run: () => openSettings('accounts', { name: 'email' }) },
    { id: 'writing', label: t('Signatures, snippets and templates'), group: t('Settings'), run: () => openSettings('writing') },
    { id: 'identities', label: t('Send-as addresses'), group: t('Settings'), run: () => openSettings('identities') },
    {
      id: 'autoreply',
      label: t('Auto-reply'),
      group: t('Settings'),
      run: () => chooseAccounts(t('Auto-reply for…'), (list) => setOverlay({ name: 'autoreply', accountIds: list.map((a) => a.id) }), { all: true }),
    },
    { id: 'filters', label: t('Filters'), group: t('Settings'), run: () => setOverlay({ name: 'filters' }) },
    {
      id: 'new-filter',
      label: t('New filter'),
      group: t('Settings'),
      run: () => chooseAccounts(t('New filter for…'), (list) => setOverlay({ name: 'new-filter', accountIds: list.map((a) => a.id) }), { all: true }),
    },
    { id: 'folder-color', label: t('Folder color'), group: t('Settings'), run: chooseFolderColor },
    { id: 'new-folder', label: t('New folder'), group: t('Folders'), run: () => newFolder() },
    { id: 'rename-folder', label: t('Rename folder'), group: t('Folders'), run: () => renameFolder() },
    { id: 'move-folder', label: t('Move folder'), group: t('Folders'), run: () => moveFolder() },
    { id: 'delete-folder', label: t('Delete folder'), group: t('Folders'), run: () => deleteFolder() },
    { id: 'shortcuts', label: t('Keyboard shortcuts'), group: t('Help'), keys: k('shortcuts'), run: () => setOverlay({ name: 'shortcuts' }) },
    ...TOURS.map(([tour, label]) => ({ id: tour === 'window' ? 'tour' : `tour-${tour}`, label: t(label), group: t('Help'), run: () => setTouring(tour) })),
    ...waitingCommands,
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
    ...accounts.flatMap((a) =>
      (folders[a.id] ?? []).map((f) => ({
        id: `${a.id}:${f.path}`,
        label: folderName(f),
        group: accountName(a),
        run: () => setView(f.role === 'inbox' ? { account: a.id } : { account: a.id, folder: f.path }),
      })),
    ),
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
        unread={(split) => unreadIn(splitUnread, inboxView, split)}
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
      wake={viewRole === 'snoozed' ? wakeOf : undefined}
      drafted={hasDraft}
      doneless={isDoneless}
      answered={hasAnswer}
      forwarded={hasForward}
      size={(t) => sizes[sizeKey(t)]}
      task={(t) => {
        const task = taskOf(t)
        return task && taskMark(task)
      }}
      loading={loading}
      hasMore={hasMore}
      // “All done.” is for an inbox cleared by acting on it; Sent or Spam being empty is nothing to congratulate.
      empty={search ? t('Nothing matches.') : viewRole === 'inbox' && !inFeeds ? t('All done. {folder} is empty.', { folder: title }) : t('{folder} is empty.', { folder: title })}
      emptyKind={search ? 'search' : inFeeds ? 'folder' : emptyKindOf(viewRole)}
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
              <button className="link" onClick={() => clearTrash(trashesOfView)}>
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
      onDragEnd={() => (draggedThreads.current = null)}
      onMore={loadMore}
      onDone={(t) => markDone([t])}
      onStar={(t) => star([t])}
      onDelete={(thread) => remove([thread], t('Deleted'))}
    />
    </>
  )
  // The tour's steps: the list, a conversation, the toolbar and the hints, with the keys as they are set.
  const kb = (id: string) => k(id) && <kbd key={id}>{shown(k(id)!)}</kbd>
  // Which row is selected, by its place in the list; -1 before the list has loaded and picked one.
  const selectedAt = () => [...document.querySelectorAll('.list .row')].findIndex((row) => row.hasAttribute('data-selected'))
  const tourSteps: TourStep[] = [
    {
      target: '.list .row[data-selected]',
      title: t('Your inbox'),
      text: <>{tx('Press {next} and {previous} to go down and up the list. Try it now.', { next: kb('next'), previous: kb('previous') })}</>,
      optional: true,
      watch: () => {
        let from = selectedAt()
        return () => {
          const now = selectedAt()
          if (from < 0) from = now
          return now !== from
        }
      },
    },
    {
      target: '.list .row[data-selected]',
      title: t('Open a conversation'),
      text: <>{tx('Press {key}, or click it, to read it.', { key: kb('open') })}</>,
      optional: true,
      watch: () => () => Boolean(document.querySelector('.reader')),
    },
    {
      target: '.reader',
      title: t('Back to the list'),
      text: <>{tx('Press {key} to go back to the list.', { key: kb('back') })}</>,
      optional: true,
      watch: () => () => !document.querySelector('.reader'),
    },
    {
      // The toolbar's buttons are found by their names, in the language shown.
      target: `header button[aria-label="${t('Done')}"]`,
      title: t('Done with it'),
      text: <>{tx('{done} takes a conversation out of the inbox into Done. Nothing is deleted, and {undo} undoes it.', { done: kb('done'), undo: kb('undo') })}</>,
      optional: true,
    },
    { target: `header button[aria-label="${t('Compose')}"]`, title: t('Write'), text: <>{tx('{key} starts a new message, from anywhere.', { key: kb('compose') })}</> },
    {
      target: `header button[aria-label="${t('Commands')}"]`,
      title: t('Everything else'),
      text: <>{tx('{key} finds any command or folder by its name.', { key: kb('palette') })}</>,
      optional: true,
    },
    {
      target: '.hints',
      title: t('Keys at hand'),
      text: <>{tx('The keys worth knowing stay down here, and {key} lists every one.', { key: kb('shortcuts') })}</>,
      ...(desktop.mailApp === 'other' && { action: { label: t('Open mail links in Dispatch'), run: makeDefaultMailApp } }),
    },
  ]

  // The tour of AI: asking all the mail, a conversation's summary, writing and search, and where it is set up. With AI
  // ready, each step that asks for a key goes on once it is pressed; before, the steps say what AI would do, and the first
  // offers to set it up.
  const aiReady = settings.ai?.ready === true
  const setUpAi = { label: t('Set up AI'), run: () => (setTouring(null), openSettings('ai')) }
  const aiTourSteps: TourStep[] = [
    ...(!aiReady
      ? [
          {
            title: t('AI, with your own key'),
            text: <>{t('Write, summarize and ask about your mail with your own key or a model on this Mac. Only what you ask about is sent. Set it up first, or see what it does.')}</>,
            action: setUpAi,
          },
        ]
      : []),
    {
      target: '.list',
      title: t('Ask your mail'),
      text: <>{tx('In the list, {key} asks all your mail a question, like “when does my lease end?”. The answer names its sources.', { key: kb('ai') })}</>,
      optional: true,
    },
    ...(aiReady
      ? [
          {
            target: '.list .row[data-selected]',
            title: t('A conversation in three lines'),
            text: <>{tx('Open a conversation with {key} to sum it up.', { key: kb('open') })}</>,
            optional: true,
            watch: () => () => Boolean(document.querySelector('.reader')),
          },
          {
            target: '.reader',
            title: t('Sum it up'),
            text: <>{tx('Press {key}: what it is about, where it stands, and what is asked of you.', { key: kb('ai') })}</>,
            optional: true,
            watch: () => () => Boolean(document.querySelector('.ai-panel')),
          },
          {
            target: '.ai-panel',
            title: t('Ask about it'),
            text: <>{t('Ask about the conversation below the summary. Suggest tasks finds what it asks of you.')}</>,
            optional: true,
          },
        ]
      : [
          {
            target: '.list',
            title: t('A conversation in three lines'),
            text: <>{tx('In a conversation, {key} sums it up, and takes questions about it.', { key: kb('ai') })}</>,
            optional: true,
          },
        ]),
    {
      target: `header button[aria-label="${t('Compose')}"]`,
      title: t('Write with AI'),
      text: <>{tx('In a message, {key} writes from a line of what it should say, or rewrites what you wrote: shorter, friendlier, in German. You read it before it goes.', { key: kb('ai') })}</>,
    },
    {
      target: `header .search, header button[aria-label="${t('Search')}"]`,
      title: t('Search as you’d say it'),
      text: <>{tx('Search with {key}, then type ? and what you want: “? invoices from last spring with a PDF”.', { key: kb('search') })}</>,
      optional: true,
    },
    {
      target: `nav .item[title^="${t('Settings')}"]`,
      title: t('Settings → AI'),
      text: <>{t('The provider, its models, whose mail may be sent, and what this month has cost.')}</>,
      action: aiReady ? { label: t('AI settings'), run: setUpAi.run } : setUpAi,
    },
  ]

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
          waiting={waitingCommands.flatMap((c) => (c.accountId ? [c.accountId] : []))}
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
          folderMenu={folderMenu}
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
          onMoveFeed={moveFeed}
          calendar={calendarOn}
          people={peopleOn}
          calendarOpen={calendarOpen}
          onCalendar={openCalendar}
          tasks={tasksOn}
          tasksOpen={tasksOpen}
          tasksDue={dueCount(taskData?.tasks ?? [])}
          onTasks={openTasks}
          onManageCalendars={() => openSettings('calendars')}
          onHide={toggleSidebar}
          settingsOpen={overlay?.name === 'settings'}
          onSettingsWindow={() => openSettings('general')}
          rail={rail}
          conversations={{ fits: takesThreads, onDrop: dropThreads }}
          splits={splitsShown === 'sidebar' ? (inbox) => splitsIn(searches, inbox).map((s) => ({ id: s.id, name: s.name, unread: unreadIn(splitUnread, inbox, s.id) })) : undefined}
          inboxUnread={(inbox) => (splitsIn(searches, inbox).length ? unreadIn(splitUnread, inbox) : undefined)}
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
              <Action icon={<Trash2 size={18} />} label={t('Delete')} keys={k('delete')} onClick={() => remove([openThread], t('Deleted'))} />
              {mailOnly && <Action icon={<Clock size={18} />} label={t('Snooze')} keys={k('snooze')} onClick={() => snooze([openThread])} />}
              <Action icon={<Star size={18} className={openThread.starred ? 'star' : undefined} />} label={t('Star')} keys={k('star')} onClick={() => star([openThread])} />
              {mailOnly && tasksOn && <Action icon={<CircleCheck size={18} />} label={t('Task')} keys={k('task')} onClick={() => taskFrom(openThread)} />}
              <Action icon={<Mail size={18} />} label={t('Mark unread')} keys={k('read')} onClick={() => toggleRead([{ ...openThread, seen: true }])} />
              {mailOnly && (
                <span className="group occasional">
                  <span className="divider" />
                  <Action icon={<FolderInput size={18} />} label={t('Move to folder')} keys={k('move')} onClick={() => chooseFolder([openThread])} />
                  {isGmail(openThread.accountId) && <Action icon={<Tag size={18} />} label={t('Label')} keys={k('label')} onClick={() => chooseLabels([openThread])} />}
                  <Action
                    icon={isMuted(openThread) ? <Bell size={18} /> : <BellOff size={18} />}
                    label={isMuted(openThread) ? t('Unmute') : t('Mute')}
                    keys={k('mute')}
                    onClick={() => toggleMute([openThread])}
                  />
                  <Action icon={<ShieldAlert size={18} />} label={spamLabel} keys={k('spam')} onClick={() => spam([openThread])} />
                </span>
              )}
              {/* A narrow window keeps R, A and F, and the reply below the conversation. */}
              {mailOnly && (
                <span className="group optional">
                  <span className="divider" />
                  <Action icon={<Reply size={18} />} label={t('Reply')} keys={k('reply')} onClick={() => reply('reply')} />
                  <Action icon={<ReplyAll size={18} />} label={t('Reply all')} keys={k('reply-all')} onClick={() => reply('all')} />
                  <Action icon={<Forward size={18} />} label={t('Forward')} keys={k('forward')} onClick={() => reply('forward')} />
                </span>
              )}
            </div>
          ) : inContacts ? null : (
            <div className="actions">
              <PickAll picked={picked} total={threads.length} onPick={() => setChecked(new Set(threads.map((t) => t.id)))} onClear={() => setChecked(new Set())} />
              {picked > 0 && <span className="picked">{t('{n} selected', { n: picked })}</span>}
              <span className="divider" />
              {/* In Drafts, Sent, Done, Spam or Trash, or with only such mail picked, there is nothing to mark done. */}
              {mailOnly && <Action icon={<Check size={18} />} label={t('Done')} keys={k('done')} disabled={!current || ['drafts', 'sent', 'all', 'archive', 'spam', 'trash'].includes(viewRole ?? '') || listed.every(isDoneless)} onClick={() => markDone(listed)} />}
              <Action icon={<Trash2 size={18} />} label={t('Delete')} keys={k('delete')} disabled={!current} onClick={() => remove(listed, tn(listed.length, 'Deleted', '{n} deleted'))} />
              {mailOnly && <Action icon={<Clock size={18} />} label={t('Snooze')} keys={k('snooze')} disabled={!current} onClick={() => snooze(listed)} />}
              <Action icon={<Star size={18} className={listed.length && listed.every((t) => t.starred) ? 'star' : undefined} />} label={t('Star')} keys={k('star')} disabled={!current} onClick={() => star(listed)} />
              <Action
                icon={marksRead ? <MailOpen size={18} /> : <Mail size={18} />}
                label={marksRead ? t('Mark read') : t('Mark unread')}
                keys={k('read')}
                disabled={!current}
                onClick={() => toggleRead(listed)}
              />
              {mailOnly && (
                <span className="group occasional">
                  <span className="divider" />
                  <Action icon={<FolderInput size={18} />} label={t('Move to folder')} keys={k('move')} disabled={!current} onClick={() => chooseFolder(listed)} />
                  {labelling && <Action icon={<Tag size={18} />} label={t('Label')} keys={k('label')} disabled={!current} onClick={() => chooseLabels(listed)} />}
                  <Action icon={<ShieldAlert size={18} />} label={spamLabel} keys={k('spam')} disabled={!current} onClick={() => spam(listed)} />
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
              <Action icon={<PanelRight size={18} />} label={personVisible ? t('Hide person') : t('Show person')} keys={k('person-panel')} onClick={togglePerson} />
            </div>
          )}
          {lone ? null : searchText !== null ? (
            <SearchField
              text={searchText}
              onText={setSearchText}
              asking={asking}
              placeholder={settings.ai?.ready ? t('Search, as in Gmail: from:, is:unread… or ? and words') : t('Search, as in Gmail: from:, is:unread, is:other…')}
              searches={searches}
              recent={settings.recentSearches ?? []}
              shown={shownSaved}
              savable={!shownSaved && !inFeeds && !inContacts && Boolean(search || searchText.trim())}
              saveKey={k('save-search')}
              onSubmit={(text = searchText) => {
                const said = settings.ai?.ready && text.trim().match(/^\?\s*(.+)/)?.[1]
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
          <button className="compose" title={titled(t('Compose'), k('compose'))} aria-label={t('Compose')} onClick={() => compose()}>
            <SquarePen size={17} />
            <span className="dispensable">{t('Compose')}</span>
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
            <CalendarView ref={calendarView} calendars={calendars} accounts={accounts} version={calendarVersion} actions={eventDialogs.actions}
              pending={eventDialogs.pending}
              onSettled={eventDialogs.settle}
              onManage={() => openSettings('calendars')}
              onBookingLink={bookable ? () => setOverlay({ name: 'booking-link' }) : undefined}
              tasks={calendarTasks}
            />
          ) : tasksOpen ? (
            <TasksView ref={tasksView} data={taskData} accounts={accounts} actions={taskActions} onOpenMail={openTaskMail} onPickList={chooseTaskList} onManage={() => openSettings('tasks')} onNewList={newTaskList} listMenu={taskListMenu} />
          ) : openThread ? (
            <Reader
              key={openThread.id}
              thread={openThread}
              conversation={shownConversation}
              sending={(m) => outgoingOf(m)?.state}
              account={accounts.find((a) => a.id === openThread.accountId)}
              bodies={bodies}
              imagesFrom={settings.imagesFrom ?? []}
              muted={isMuted(openThread)}
              labels={shownLabels(openThread.accountId, labelsOn(openConversation ?? openThread.messages))}
              onLabel={(path) => showLabel(openThread.accountId, path)}
              ai={settings.ai?.ready === true && !isFeed(openThread)}
              voice={settings.voice}
              control={reader}
              // Fetched without being marked read, a message is marked read as it shows, later or not at all as Settings → General say.
              onLoaded={(summary, message) => {
                if (message.cc.length) setCopiedTo((known) => ({ ...known, [summary.id]: message.cc }))
                const invite = message.invite
                if (invite && !invite.allDay && invite.end && !invite.cancelled) {
                  setInvited({ threadId: openThread.id, start: invite.start, end: invite.end, summary: invite.summary })
                  if (dayShown) setDayShown(startOfDay(new Date(invite.start)))
                }
                if (!summary.seen) readOnOpen(summary)
              }}
              onTrust={trust}
              onReply={reply}
              onDraft={editDraft}
              onDiscard={(m) => discardDrafts([m])}
              onQuickLook={desktop.quickLook ? quickLook : undefined}
              onSaveAll={saveAttachments}
              onFocused={(m) => (setFocusedMessage(m), setPersonPicked(null))}
              onPerson={(p) => {
                if (p.address && !isMe(p)) setPersonPicked(p.address.toLowerCase())
                if (!personVisible) setPersonOver(true)
              }}
              onPersonMenu={isFeed(openThread) ? undefined : (p, at) => !isMe(p) && openPersonMenu(p, at)}
              onShowInvite={calendarOn ? showInvite : undefined}
              onRemoveInvite={calendarOn ? removeInvite : undefined}
              calendarVersion={calendarVersion}
              onUnsubscribe={() => unsubscribe([openThread])}
              onOpenLink={openPage}
              onFindMail={(messageId) => openMail(messageId, openThread.accountId)}
              onShowEvent={calendarOn ? (start, id) => showEvent(new Date(start), id) : undefined}
              onSuggested={
                tasksOn && settings.ai?.ready && !isFeed(openThread)
                  ? {
                      make: async (s) => void (await taskActions.make({ title: s.title, due: s.due }, mailOf(openThread))),
                      edit: (s) => taskActions.create({ text: s.title, due: s.due, mail: mailOf(openThread) }),
                    }
                  : undefined
              }
              strip={(() => {
                const task = taskOf(openThread)
                return task && <TaskStrip task={task} lists={taskData?.lists ?? []} actions={taskActions} onOpen={() => (openTasks(), setTimeout(() => tasksView.current?.show(task.id)))} />
              })()}
            />
          ) : inContacts ? (
            <Contacts
              contacts={contacts && shownContacts}
              filter={contactFilter}
              shown={contactsShown}
              onShow={(shown) => (setContactsShown(shown), setContactIndex(0))}
              onManage={() => setOverlay({ name: 'address-books' })}
              index={contactAt}
              field={contactField}
              onFilter={(text) => (setContactFilter(text), setContactIndex(0))}
              onSelect={setContactIndex}
              onOpen={(c) => searchWith(`with:${c.address}`)}
              onMenu={(c, at) => openPersonMenu({ name: c.name, address: c.address }, at)}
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
            onDone={(size) => (size === 0 ? (setDragged({}), setPersonOver(false), savePerson({ hidden: true })) : sash('person').onDone(size))}
          />
        )}
        {personVisible && shownPerson && (
          <PersonPanel
            person={shownPerson}
            people={peopleHere}
            info={personInfo}
            rows={personRows}
            accounts={accounts}
            isOwn={isMe}
            selected={personRow}
            over={personOver}
            always={inContacts}
            onPerson={(p) => (setPersonPicked(p.address!.toLowerCase()), setPersonRow(null))}
            onWrite={() => writeToPerson()}
            onSearch={searchWith}
            onMenu={(at) => openPersonMenu(shownPerson, at)}
            onOpen={openPersonRow}
            onCopy={copyAddress}
            onQuickLook={desktop.quickLook ? quickLookPersonFile : undefined}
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
            proposed={invited && openThread?.id === invited.threadId ? invited : null}
            calendars={calendars}
            accounts={accounts}
            version={calendarVersion}
            actions={eventDialogs.actions}
            pending={eventDialogs.pending}
            onSettled={eventDialogs.settle}
            onDay={setDayShown}
            onClose={() => setDayShown(null)}
            tasks={calendarTasks}
          />
        )}
        </div>

        {calendarOpen ? (
          <footer className="hints">
            {hint(t('Commands'), 'palette')}
            {hint(t('Back, ahead'), 'calendar-back', 'calendar-ahead')}
            {hint(t('Today'), 'calendar-today')}
            {hint(t('Events'), 'calendar-next', 'calendar-previous')}
            {hint(t('Day, week, agenda'), 'calendar-day', 'calendar-week', 'calendar-agenda')}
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
            <span><kbd>C</kbd> {t('Write')}</span>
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

      {touring && <Tour key={touring} steps={touring === 'ai' ? aiTourSteps : tourSteps} onClose={() => setTouring(null)} />}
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
      {overlay?.name === 'source' && <Source summary={overlay.summary} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'subscribe' && <Subscribe onDone={followed} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'delete-folder' && (
        <Confirm
          title={t('Delete {folder}?', { folder: overlay.folder.name })}
          detail={[
            overlay.size && overlay.size.folders > 1 ? tn(overlay.size.folders - 1, 'The {n} folder in it goes too.', 'The {n} folders in it go too.') : '',
            overlay.size ? whatGoes(overlay.account, overlay.size) : t('Counting…'),
          ]
            .filter(Boolean)
            .join(' ')}
          confirm={t('Delete {folder}', { folder: overlay.folder.name })}
          cancel={t('Keep')}
          danger
          waiting={!overlay.size}
          onConfirm={() => confirmDeleteFolder(overlay.account, overlay.folder)}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'delete-task-list' &&
        (() => {
          const count = (taskData?.tasks ?? []).filter((task) => task.list === overlay.list.id && !task.parent).length
          const name = listName(overlay.list, accounts ?? [])
          return (
            <Confirm
              title={t('Delete {list}?', { list: name })}
              detail={count ? tn(count, 'Its {n} task goes too. This can’t be undone.', 'Its {n} tasks go too. This can’t be undone.') : t('It holds no tasks.')}
              confirm={t('Delete {list}', { list: name })}
              cancel={t('Keep')}
              danger
              onConfirm={() => confirmDeleteTaskList(overlay.list)}
              onClose={() => setOverlay(null)}
            />
          )
        })()}
      {overlay?.name === 'delete-for-good' && (
        <Confirm
          title={tn(overlay.messages, 'Delete {n} message for good?', 'Delete {n} messages for good?')}
          detail={tn(overlay.messages, 'It is in Trash already, so it goes for good. This can’t be undone.', 'They are in Trash already, so they go for good. This can’t be undone.')}
          confirm={t('Delete for good')}
          cancel={t('Keep')}
          danger
          onConfirm={() => move(overlay.threads, 'trash', tn(overlay.messages, 'Deleted {n} message for good', 'Deleted {n} messages for good'))}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'clear-trash' && <ClearTrash trashes={overlay.trashes} onConfirm={() => confirmClearTrash(overlay.trashes)} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'save-contact' && (
        <SaveContactAccess
          account={overlay.account}
          name={overlay.person.name || overlay.person.address!}
          error={overlay.error}
          onAllowed={() => (setOverlay(null), saveToContacts(overlay.person, overlay.account))}
          onClose={() => setOverlay(null)}
        />
      )}
      {eventDialogs.element}
      {taskDialogs.element}
      {overlay?.name === 'booking-link' && bookable && (
        <Availability
          copying
          to={[]}
          accountId={accounts[0]?.id ?? ''}
          ownLink={bookable.personal.open ? bookable.url : null}
          onCopyOwn={() => (setOverlay(null), copyBookingLink())}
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
      {overlay?.name === 'subscribe-calendar' && <SubscribeCalendar onDone={(c) => (refreshCalendars(), notify(t('Subscribed to {feed}', { feed: c.name })))} onClose={() => openSettings('calendars')} />}
      {overlay?.name === 'address-books' && (
        <AddressBookSettings
          accounts={accounts ?? []}
          onChanged={() => {
            refreshAddressBooks()
            // What People and the panel knew of people may have changed with them.
            setPeople({})
            if (inContacts)
              api<Correspondent[]>('people')
                .then(setContacts)
                .catch(() => {})
          }}
          onClose={() => setOverlay(null)}
        />
      )}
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
        <SettingsWindow section={overlay.section} hidden={bookable ? [] : ['booking']} onSection={(section) => openSettings(section)} onClose={() => (setOverlay(null), refreshBooking())}>
          {overlay.section === 'general' && (
            <GeneralSettings settings={settings} mailApp={desktop.mailApp} login={desktop.login} updates={desktop.updates ?? null} keyring={desktop.keyring} onMakeDefault={makeDefaultMailApp} onLogin={openAtLogin} onUpdates={updateDispatch} onSave={saveSettings} />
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
            <CalendarSettings accounts={accounts} onSubscribe={() => setOverlay({ name: 'subscribe-calendar' })} onChanged={() => (refreshCalendars(), refreshAccounts())} />
          )}
          {overlay.section === 'tasks' && <TaskListSettings accounts={accounts} onChanged={() => (refreshTasks(), refreshAccounts())} onManageCalendars={() => openSettings('calendars')} />}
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
              onManageAddressBooks={() => setOverlay({ name: 'address-books' })}
              onUnblock={(address) => unblockPerson(address)}
            />
          )}
          {overlay.section === 'feeds' && (
            <FeedSettings
              on={settings.feeds === true}
              onTurn={turnFeeds}
              behind={settings.feedsBehind === true}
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
            />
          )}
          {overlay.section === 'booking' && <BookingSettings onCopy={copyBookingLink} />}
          {overlay.section === 'server' && <ServerSettings />}
          {overlay.section === 'ai' && <AiSettings state={settings.ai ?? OFF} accounts={accounts} onChange={(ai) => setSettings((s) => ({ ...s, ai }))} onTour={() => (setOverlay(null), setTouring('ai'))} />}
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
          onSend={(draft) => (setComposing((composingNow.current = null)), send(draft))}
          onSendLater={(draft, at) => (setComposing((composingNow.current = null)), sendLater(draft, at))}
          onClose={closeComposer}
          onPopOut={desktop.windows ? (draft) => (setComposing((composingNow.current = null)), openWindow(draft)) : undefined}
          bookingLink={bookable?.personal.open ? bookable.url : null}
          shareRequest={shareRequest}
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
      {rowMenu && <ContextMenu x={rowMenu.x} y={rowMenu.y} items={rowMenu.items} withKeys onClose={() => setRowMenu(null)} />}
      {personMenu && <ContextMenu x={personMenu.x} y={personMenu.y} items={personCommands(personMenu.person)} onClose={() => setPersonMenu(null)} />}
      <Tooltip />
    </div>
    </Keys.Provider>
  )
}

/**
 * Asks before Clear Trash: of one account, how many messages go for good; of all of them, how many from each, with a
 * warning in red.
 */
function ClearTrash({ trashes, onConfirm, onClose }: { trashes: Trash[]; onConfirm: () => void; onClose: () => void }) {
  const counted = trashes.every((trash) => trash.size)
  const total = trashes.reduce((sum, trash) => sum + (trash.size?.messages ?? 0), 0)
  if (trashes.length === 1) {
    const [{ account, size }] = trashes
    return (
      <Confirm
        title={t('Clear Trash of {account}?', { account: accountName(account) })}
        detail={
          size
            ? size.messages
              ? tn(size.messages, 'Its {n} message is deleted for good. This can’t be undone.', 'Its {n} messages are deleted for good. This can’t be undone.')
              : t('It holds no messages, so nothing is deleted for good. This can’t be undone.')
            : t('Everything in it is deleted for good. This can’t be undone.')
        }
        confirm={t('Delete for good')}
        cancel={t('Keep')}
        danger
        waiting={!size}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    )
  }
  const each = trashes.map((trash) => t('{n} in {account}', { n: trash.size ? trash.size.messages : '…', account: accountName(trash.account) })).join(', ')
  return (
    <Confirm
      title={t('Clear Trash of all {n} accounts?', { n: trashes.length })}
      detail={t('Everything in each account’s Trash is deleted for good: {each}.', { each })}
      careful={
        counted
          ? tn(total, 'The {n} message goes at once, from every account, and can’t be brought back.', 'All {n} messages go at once, from every account, and can’t be brought back.')
          : t('All of it goes at once, from every account, and can’t be brought back.')
      }
      confirm={counted ? tn(total, 'Delete {n} message for good', 'Delete {n} messages for good') : t('Delete all for good')}
      cancel={t('Keep')}
      danger
      waiting={!counted}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}
