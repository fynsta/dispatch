// Settings' routes (server/routes/settings.js): reading and changing them, and settings as a file.
import type { AiState } from './ai.js'
import type { ListOrder } from './mail.js'
import type { App as AppOf, Elsewhere } from './routes.js'
import type { VoiceState } from './voice.js'

export type Snippet = { name: string; text: string }
/** What a click on a feed's item does: reads it in Dispatch, or opens the page it is about. */
export type FeedClick = 'read' | 'page'
/** How the app looks, as Settings → Appearance sets it; what is left out is the default. */
export type Appearance = {
  /** The system's scheme, or always one. */
  theme?: 'system' | 'light' | 'dark'
  /** False when HTML mail keeps its own colors in the dark scheme until the sun above it is clicked. */
  darkMail?: boolean
  textSize?: 'small' | 'medium' | 'large'
  density?: 'comfortable' | 'compact'
  /** Where a conversation opens: in place of the list, or to its right or below it, with the list kept beside it. */
  readingPane?: 'off' | 'right' | 'below'
  /**
   * How a conversation's messages are laid out: by time, with a line above one that answers another than the one before
   * it; as a tree, replies under what they answer; or by time, each branch in a lane of its own.
   */
  conversation?: 'time' | 'tree' | 'lanes'
  /** Conversations in the list: a row each, or, as in Outlook, a row with its messages below it, opened out. */
  listing?: 'row' | 'messages'
  /** False when the sidebar leaves out All accounts, their inboxes and other folders together, above the accounts. */
  allAccounts?: boolean
}
export type Settings = {
  /** Opt-in download of a public phishing feed for local URL matching. */
  linkSafety?: boolean
  imagesFrom?: string[]
  /** Messages whose warning notes were dismissed; listed URLs still ask before opening. */
  dismissedWarnings?: string[]
  /** Senders trusted from a warning in the reader, whose mail is warned of only where it couldn't be confirmed as theirs or forwards a doubtful message. */
  trustedSenders?: string[]
  /** By account ID, or by account ID and an identity's address, as `${accountId} ${email}`, for one that differs. */
  signatures?: Record<string, string>
  /** Addresses typed in to send from, by account ID. */
  identities?: Record<string, { name: string; email: string }[]>
  snippets?: Snippet[]
  /** The language Dispatch shows in, Settings → General; the system's unless set. */
  language?: 'system' | 'en' | 'de'
  /**
   * Whether the sidebar is hidden, which accounts' folders it folds away, the order accounts and folders were dragged into,
   * and whether its Add account line, there without All accounts, was dismissed.
   */
  sidebar?: { hidden?: boolean; collapsed?: string[]; accounts?: string[]; folders?: Record<string, string[]> }
  /** The sizes dragged at the panels' edges, in pixels; what is left out has its standard size. */
  sizes?: Sizes
  /** Whether the person panel is hidden where there is room for it. */
  person?: { hidden?: boolean }
  /** What Done in the person panel does with their message that waits for your answer: keeps it in the inbox, unless 'archive'. */
  answerDone?: 'keep' | 'archive'
  /** How People lists everyone: the last you wrote with first, unless 'name', A to Z. */
  peopleOrder?: 'recent' | 'name'
  /** When an opened message is marked read: as it opens, unless 'later', once it has been open three seconds, or 'never'. */
  markRead?: 'open' | 'later' | 'never'
  /** What to do when mail asks for a read receipt: ask, unless 'always' send one where that is safe, or 'never'. */
  receipts?: 'ask' | 'always' | 'never'
  /** Whether Dispatch looks for updates by itself, and downloads them; on unless false. Only where it updates itself. */
  autoUpdate?: boolean
  /** What the Dock shows of unread mail in the inboxes: the count, unless 'dot' or 'none'. */
  badge?: 'count' | 'dot' | 'none'
  /** Whether Dispatch shows the unread count in the menu bar (the tray, off the Mac), with the newest unread mail a click away. Off unless set. */
  menuBar?: boolean
  /** Settings → Notifications; see server/notifications.js. */
  notifications?: Notifications
  /** Whether the composer underlines misspelled words, with suggestions on a right-click: Settings → Writing. On unless turned off. */
  spellcheck?: boolean
  /** Whether the composer asks before sending a reply that reaches many people or a mailing list, a mistyped address, or an outsider in a company thread: Settings → Writing. On unless turned off. */
  nudges?: boolean
  /** How many days the copy on this Mac keeps the text and HTML of mail, and the images in its parts: Settings → Advanced. 365 unless set; 0 is all of it. */
  keepMail?: number
  /**
   * How many days the copy keeps mail as it came, attachments and all, so it opens offline in full: Settings → Advanced.
   * 90 unless set, and no more than keepMail; 0 is none.
   */
  keepOriginals?: number
  /** How many seconds Z can take a message back after Send; 5 unless set. */
  undoSend?: number
  /** Whether feeds show, in the sidebar and the palette, and are fetched: Settings → Feeds. The server says, set or not. */
  feeds?: boolean
  /** Whether a feed's item's page opens in the browser behind Dispatch, without bringing the browser forward. */
  feedsBehind?: boolean
  /** The order mail lists in, newest first unless 'oldest': Settings → General, and ⌘K. */
  listOrder?: ListOrder
  /** Whether the mail kept on this Mac goes into Spotlight: Settings → General. Off unless set. */
  spotlight?: boolean
  /** The tours taken at least once, by name ('window', 'ai'), which Settings then no longer offers. */
  toursTaken?: string[]
  /** The order feeds list in, newest first unless 'oldest': Settings → Views → Feeds, and ⌘K. */
  feedOrder?: ListOrder
  /** What a click on a feed's item does, 'read' it here unless 'page': Settings → Feeds. */
  feedClick?: FeedClick
  /** Whether Calendar and People show, in the rail and the palette: Settings → Sections. On unless turned off. */
  calendar?: boolean
  /** The task lists whose tasks the calendar leaves out, by ID, as its sidebar unticks them; every other list's show there on their day. */
  calendarTasksHidden?: string[]
  /** Whether the calendar leaves out tasks that are done: Settings → Calendars. On unless turned off. */
  calendarDoneHidden?: boolean
  /** Whether the calendar leaves out events you declined: Settings → Calendars. On unless turned off. */
  calendarDeclinedHidden?: boolean
  /** A second time zone the week's hours show beside this Mac's, an IANA name: Settings → Calendars. None unless set. */
  calendarZone?: string
  /** The zone picked for each person, by lowercased address, for the time it is where they are: in the event editor, a proposed new time and the person panel. It outweighs what Dispatch guesses (server/contacts/zones.js); no provider keeps one for a contact. */
  peopleZones?: Record<string, string>
  /** Whether Tasks show, in the rail and the palette: Settings → Sections. On unless turned off. */
  tasks?: boolean
  people?: boolean
  /** Who is blocked, by address, with the filters blocks made before had of their own, until they go; see server/mail/block.js. */
  blocked?: Record<string, { accountId: string; id: string }[]>
  appearance?: Appearance
  /** The keyboard shortcuts given other keys than their own in Settings → Shortcuts, by shortcut; see server/keys.js. */
  keys?: Record<string, string[]>
  /** Settings → AI, as the server shows it; it changes through PUT /api/ai, not with the rest. */
  ai?: AiState
  /** Settings → Writing → Dictation, as the server shows it; it changes through PUT /api/voice, not with the rest. */
  voice?: VoiceState
  /** The searches kept by a name, in the sidebar under Searches and in ⌘K, in the order they were saved. */
  searches?: SavedSearch[]
  /** The searches typed lately, newest first, suggested below the search field. */
  recentSearches?: string[]
  /** Where the splits of the inbox show: as tabs above the list, unless 'sidebar', under Inbox in the sidebar. */
  splitsShown?: 'tabs' | 'sidebar'
}
/**
 * A search kept by a name: the words searched for, and the list they were searched in, an account's, a folder or all accounts'.
 * One saved in an inbox may `split` it: the mail it finds there leaves the inbox's own list for one of its own, which tells
 * of new mail and counts in the Dock only with `notify`. See server/mail/splits.js.
 */
export type SavedSearch = { id: string; name: string; query: string; account?: string; folder?: string; role?: string; split?: boolean; notify?: boolean }
/**
 * Which new mail notifies: on, with a sound, from everyone, in every account but those `left` out, unless set otherwise;
 * with `from` 'people', only mail from someone the user has written to.
 */
export type Notifications = {
  on?: boolean
  /** Whether mail's notifications make a sound, and reminders'. */
  sound?: boolean
  reminderSound?: boolean
  /** The sound of mail's and of reminders' notifications, by its ID in server/tones.js; the system's for none. */
  tone?: string
  reminderTone?: string
  from?: 'everyone' | 'people' | 'vips'
  left?: string[]
  tasksAt?: string | null
  /** Whether events remind before they start, as each says; on unless false. */
  events?: boolean
  /** Whether a notification shows the start of the message; on unless false. */
  preview?: boolean
  /** The addresses, lowercased, whose mail always notifies. */
  vips?: string[]
}
/** The sidebar's width, the list's beside the reader or its height above it, and the person panel's and the day's widths. */
export type Sizes = { sidebar?: number; list?: number; listHeight?: number; person?: number; day?: number; event?: number; tasks?: number }
/**
 * What importing a settings file took: how many settings and templates, how many feeds it followed, the addresses of
 * accounts it has and this Mac doesn't, whose part of it was left out, and the settings as they are now.
 */
export type SettingsImported = { settings: number; templates: number; feeds: number; missing: string[]; shown: Settings }

export type Routes = {
  'GET /api/settings': { answer: Settings }
  // What changed; `ai` is left, as it changes through PUT /api/ai. Answers the settings as they are now.
  'POST /api/settings': { body: Settings; answer: Settings }
  // A file to take to another Mac.
  'GET /api/settings/file': { answer: Elsewhere }
  // The text of such a file.
  'POST /api/settings/file': { body: { text: string }; answer: SettingsImported }
}
export type App = AppOf<Routes>
