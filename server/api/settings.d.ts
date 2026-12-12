// Settings' routes (server/routes/settings.ts): reading and changing settings, and settings as a file.
import type { AiState } from './ai.js'
import type { ListOrder } from './mail.js'
import type { App as AppOf, Elsewhere } from './routes.js'
import type { VoiceState } from './voice.js'
import type { Translator } from '../translation/translators.ts'

export type Snippet = { name: string; text: string }
/** Search results by the best match (the words in a title first, then the newest), or by time either way. */
export type SearchOrder = 'best' | ListOrder
/** What clicking a feed item does: read it in Dispatch, or open its page. */
export type FeedClick = 'read' | 'page'
/** Settings → Appearance; omitted fields use the default. */
export type Appearance = {
  /** Follow the system's scheme, or always light or dark. */
  theme?: 'system' | 'light' | 'dark'
  /** False when HTML mail keeps its own colors in the dark scheme until the sun icon above it is clicked. */
  darkMail?: boolean
  textSize?: 'small' | 'medium' | 'large'
  density?: 'comfortable' | 'compact'
  /** Where a conversation opens: replacing the list, or to the right of or below it with the list kept beside it. */
  readingPane?: 'off' | 'right' | 'below'
  /**
   * How a conversation's messages are laid out: by time (a line above a message that answers something other than the
   * one before it); as a tree (replies under what they answer); or by time with each branch in its own lane.
   */
  conversation?: 'time' | 'tree' | 'lanes'
  /** Conversations in the list: one row each, or (like Outlook) a row with its messages listed beneath it. */
  listing?: 'row' | 'messages'
  /** False when the sidebar omits All accounts (the accounts' inboxes and other folders combined) above the accounts. */
  allAccounts?: boolean
}
export type Settings = {
  /** Opt-in download of a public phishing feed for local URL matching. */
  linkSafety?: boolean
  /** Remote images in mail: shown at once, or only from senders in `imagesFrom` and once asked. */
  images?: 'ask' | 'always'
  imagesFrom?: string[]
  /** Messages whose warning notes were dismissed; listed URLs still ask before opening. */
  dismissedWarnings?: string[]
  /** Senders trusted from a warning in the reader; their mail is warned about only when it can't be confirmed as theirs or forwards a doubtful message. */
  trustedSenders?: string[]
  /** Keyed by account ID, or `${accountId} ${email}` for an identity whose signature differs. */
  signatures?: Record<string, string>
  /** Addresses typed in to send from, by account ID. */
  identities?: Record<string, { name: string; email: string }[]>
  snippets?: Snippet[]
  /** The language Dispatch shows (Settings → General); the system's unless set. */
  language?: 'system' | 'en' | 'de'
  /** Tags of the languages the user reads besides their own, whose mail the reader doesn't offer to translate. */
  untranslated?: string[]
  /** Tags of the languages whose mail the reader shows translated as it opens. */
  alwaysTranslated?: string[]
  /** What translates mail (Settings → General): Apple's translation on this Mac, or AI; Apple's where it is unless set. */
  translator?: Translator
  /**
   * Whether the sidebar is hidden, which accounts and folders are collapsed (folders by `foldKey`), the order the accounts were dragged
   * into (in Mail, Calendar and Tasks alike), the order Mail's folders were dragged into, the other sections' sidebars' orders, and the
   * favorites above Mail's accounts in the order dragged into.
   */
  sidebar?: { hidden?: boolean; collapsed?: string[]; accounts?: string[]; folders?: Record<string, string[]>; order?: SidebarOrder; favorites?: Favorite[] }
  /** Panel sizes in pixels, as dragged at the panels' edges; omitted ones use the standard size. */
  sizes?: Sizes
  /** Whether the person panel is hidden where there is room for it. */
  person?: { hidden?: boolean }
  /** What Done in the person panel does with their message awaiting your answer: keep it in the inbox unless 'archive'. */
  answerDone?: 'keep' | 'archive'
  /** How People is ordered: by last correspondence unless 'name' (A to Z). */
  peopleOrder?: 'recent' | 'name'
  /** When an opened message is marked read: as it opens unless 'later' (after three seconds open) or 'never'. */
  markRead?: 'open' | 'later' | 'never'
  /** What to do when mail requests a read receipt: ask unless 'always' (send where safe) or 'never'. */
  receipts?: 'ask' | 'always' | 'never'
  /** Whether Dispatch checks for and downloads updates by itself; on unless false. Only where it updates itself. */
  autoUpdate?: boolean
  /** What the Dock shows for unread inbox mail: the count unless 'dot' or 'none'. */
  badge?: 'count' | 'dot' | 'none'
  /** The IDs of the extensions turned on in Settings → Extensions. */
  extensions?: string[]
  /** Whether to show the unread count in the menu bar (the tray off the Mac), with the newest unread mail a click away. Off unless set. */
  menuBar?: boolean
  /** Settings → Notifications (server/system/notifications.ts). */
  notifications?: Notifications
  /** Whether the composer underlines misspelled words, with suggestions on right-click (Settings → Writing). On unless turned off. */
  spellcheck?: boolean
  /** Whether the composer asks before sending a reply that reaches many people or a mailing list, a mistyped address, or an outsider in a company thread (Settings → Writing). On unless turned off. */
  nudges?: boolean
  /** Days the local copy keeps the text, HTML and part images of mail (Settings → Advanced). 365 unless set; 0 keeps everything. */
  keepMail?: number
  /**
   * Days the copy keeps mail as received, attachments included, so it opens fully offline (Settings → Advanced).
   * 90 unless set, at most `keepMail`; 0 keeps none.
   */
  keepOriginals?: number
  /** The account new mail is written from outside an account's own mailbox (Settings → Writing); the first account added unless set. */
  defaultSendingAccount?: string
  /** Seconds after Send that Z can take a message back; 5 unless set. */
  undoSend?: number
  /** Whether feeds show in the sidebar and palette and are fetched (Settings → Feeds). The server always reports a value, set or not. */
  feeds?: boolean
  /** Whether a feed item's page opens in the browser behind Dispatch, without bringing the browser forward. */
  feedsBehind?: boolean
  /** Mail list order: newest first unless 'oldest' (Settings → General, and ⌘K). */
  listOrder?: ListOrder
  /** How search results are put in order; the best match by default. */
  searchOrder?: SearchOrder
  /** Whether the locally kept mail is indexed in Spotlight (Settings → General). Off unless set. */
  spotlight?: boolean
  /** Names of the tours taken at least once ('window', 'ai'); Settings no longer offers them. */
  toursTaken?: string[]
  /** Feed list order: newest first unless 'oldest' (Settings → Views → Feeds, and ⌘K). */
  feedOrder?: ListOrder
  /** What clicking a feed item does: 'read' it here unless 'page' (Settings → Feeds). */
  feedClick?: FeedClick
  /** Whether Calendar and People show in the rail and palette (Settings → Sections). On unless turned off. */
  calendar?: boolean
  /** IDs of task lists whose tasks the calendar omits (unticked in its sidebar); every other list's tasks show on their day. */
  calendarTasksHidden?: string[]
  /** Whether the calendar omits completed tasks (Settings → Calendars). On unless turned off. */
  calendarDoneHidden?: boolean
  /** Whether the calendar omits events you declined (Settings → Calendars). On unless turned off. */
  calendarDeclinedHidden?: boolean
  /** A second time zone (IANA name) whose hours the week view shows beside this Mac's (Settings → Calendars). None unless set. */
  calendarZone?: string
  /** The day weeks start on in the calendar and date pickers, 0 for Sunday to 6 for Saturday (Settings → Calendars). Monday unless set. */
  weekStart?: number
  /** The zone picked for each person, by lowercased address, to show their local time in the event editor, proposed times and the person panel. It outweighs Dispatch's guess (server/contacts/zones.ts); no provider stores one for a contact. */
  peopleZones?: Record<string, string>
  /** Whether Tasks show in the rail and palette (Settings → Sections). On unless turned off. */
  tasks?: boolean
  people?: boolean
  /** Section IDs in the order they were dragged into on the rail; sections not in it follow in their own order. */
  sectionOrder?: string[]
  /** Blocked senders by address, with the filters earlier blocks created, until they are removed (server/mail/block.ts). */
  blocked?: Record<string, { accountId: string; id: string }[]>
  appearance?: Appearance
  /** Keys customized in Settings → Shortcuts, by shortcut ID (server/keys.ts). */
  keys?: Record<string, string[]>
  /** Settings → AI as the server shows it; changed through PUT /api/ai, not with the rest. */
  ai?: AiState
  /** Settings → Writing → Dictation as the server shows it; changed through PUT /api/voice, not with the rest. */
  voice?: VoiceState
  /** The languages Apple's translation has on this Mac, as the server shows them; none elsewhere. */
  appleTranslates?: string[]
  /** Named saved searches, shown in the sidebar under Searches and in ⌘K, in the order saved. */
  searches?: SavedSearch[]
  /** Recently typed searches, newest first, suggested below the search field. */
  recentSearches?: string[]
  /** Recently typed searches in Feeds, newest first, kept apart from mail's. */
  recentFeedSearches?: string[]
  /** Where inbox splits show: as tabs above the list unless 'sidebar' (under Inbox in the sidebar). */
  splitsShown?: 'tabs' | 'sidebar'
}
/**
 * Keys in the order they were dragged into in a sidebar other than Mail's: calendars, Tasks' groups that aren't an
 * account's (`listGroups`' IDs), task lists (in Tasks and Calendar both), People's groups, and feeds and their folders (paths).
 */
export type SidebarOrder = Partial<Record<'calendars' | 'taskGroups' | 'taskLists' | 'peopleGroups' | 'feeds', string[]>>
/**
 * A named saved search:the query, and the list it was run in (an account's, a folder, or all accounts'). A search saved
 * in an inbox may `split` it: the mail it finds leaves the inbox's own list for one of its own, which notifies of new
 * mail and counts in the Dock only with `notify`. See server/mail/splits.ts.
 */
/** What a search looks through: everything, or one kind. */
export type SearchScope = 'all' | 'mail' | 'calendar' | 'tasks' | 'people'
/** `scope`: what it looks through, everything when unset. */
/**
 * A place in Mail kept among the favorites: All accounts' inbox (empty), an account's inbox (`account` alone) or folder,
 * a role across all accounts (`role` alone), or a saved search or split by its ID.
 */
export type Favorite = { account?: string; folder?: string; role?: string; label?: string } | { search: string }
export type SavedSearch ={ id: string; name: string; query: string; account?: string; folder?: string; role?: string; split?: boolean; notify?: boolean; scope?: SearchScope }
/**
 * Which new mail notifies: by default on, with a sound, from everyone, in every account except those in `left`; with
 * `from` 'people', only mail from someone the user has written to.
 */
export type Notifications = {
  on?: boolean
  /** Whether mail notifications make a sound (`sound`) and whether reminders do (`reminderSound`). */
  sound?: boolean
  reminderSound?: boolean
  /** The sound for mail and reminder notifications, by ID in server/tones.ts; unset uses the system's. */
  tone?: string
  reminderTone?: string
  from?: 'everyone' | 'people' | 'vips'
  left?: string[]
  tasksAt?: string | null
  /** Whether events remind before they start, per each event's own setting; on unless false. */
  events?: boolean
  /** Whether a notification shows the start of the message; on unless false. */
  preview?: boolean
  /** Lowercased addresses whose mail always notifies. */
  vips?: string[]
}
/** Panel sizes: the sidebar's width, the list's width beside the reader or its height above it, and the person panel's and day panel's widths. */
export type Sizes = { sidebar?: number; list?: number; listHeight?: number; person?: number; day?: number; tasks?: number }
/**
 * The result of importing a settings file: counts of settings, templates and followed feeds, the addresses of accounts
 * in the file that this Mac lacks (their part was skipped), and the resulting settings.
 */
export type SettingsImported = { settings: number; templates: number; feeds: number; missing: string[]; shown: Settings }

export type Routes = {
  'GET /api/settings': { answer: Settings }
  // The changes; `ai` is ignored because it changes through PUT /api/ai. Returns the resulting settings.
  'POST /api/settings': { body: Settings; answer: Settings }
  // A settings file for another Mac.
  'GET /api/settings/file': { answer: Elsewhere }
  // Imports the text of such a file.
  'POST /api/settings/file': { body: { text: string }; answer: SettingsImported }
}
export type App = AppOf<Routes>
