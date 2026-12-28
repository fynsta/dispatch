// Settings' routes (server/routes/settings.ts): reading and changing settings, and settings as a file.
import * as v from 'valibot'
import { AI_OFF, AiState } from './ai.ts'
import { LONGEST_GAP } from '../calendar/availability.ts'
import { BATCH_TIMES, MOVE_HOURS } from '../calendar/plan.ts'
import { weekdaysFrom } from '../text/dates.ts'
import { HoursByWeekday, PairsOfHours } from './calendar.ts'
import { elsewhere, type Contracts } from './contract.ts'
import { ListOrder, SearchOrder } from './mail.ts'
import { VoiceState } from './voice.ts'

const MOVE_HOURS_BY_WEEKDAY: HoursByWeekday = Object.fromEntries(weekdaysFrom(0).map((weekday) => [weekday, MOVE_HOURS]))

export const Snippet = v.object({ name: v.string(), text: v.string() })
export type Snippet = v.InferOutput<typeof Snippet>
/** What clicking a feed item does: read it in Dispatch, or open its page. */
export const FeedClick = v.picklist(['read', 'page'])
export type FeedClick = v.InferOutput<typeof FeedClick>
export const Translator = v.picklist(['apple', 'ai'])
export type Translator = v.InferOutput<typeof Translator>
/** Settings → Appearance; omitted fields use the default. */
export const Appearance = v.object({
  /** Follow the system's scheme, or always light or dark. */
  theme: v.optional(v.picklist(['system', 'light', 'dark']), 'system'),
  /** False when HTML mail keeps its own colors in the dark scheme until the sun icon above it is clicked. */
  darkMail: v.optional(v.boolean(), true),
  textSize: v.optional(v.picklist(['small', 'medium', 'large']), 'medium'),
  density: v.optional(v.picklist(['comfortable', 'compact']), 'comfortable'),
  /** Where a conversation opens: replacing the list, or to the right of or below it with the list kept beside it. */
  readingPane: v.optional(v.picklist(['off', 'right', 'below']), 'off'),
  /**
   * How a conversation's messages are laid out: by time (a line above a message that answers something other than the
   * one before it); as a tree (replies under what they answer); or by time with each branch in its own lane.
   */
  conversation: v.optional(v.picklist(['time', 'tree', 'lanes']), 'time'),
  /** Conversations in the list: one row each, or (like Outlook) a row with its messages listed beneath it. */
  listing: v.optional(v.picklist(['row', 'messages']), 'row'),
  /** False when the sidebar omits All accounts (the accounts' inboxes and other folders combined) above the accounts. */
  allAccounts: v.optional(v.boolean(), true),
})
export type Appearance = v.InferOutput<typeof Appearance>
/**
 * Keys in the order they were dragged into in a sidebar other than Mail's: calendars, Tasks' groups that aren't an
 * account's (`listGroups`' IDs), task lists (in Tasks and Calendar both), People's groups, and feeds and their folders (paths).
 */
export const SidebarOrder = v.partial(v.object({ calendars: v.array(v.string()), taskGroups: v.array(v.string()), taskLists: v.array(v.string()), peopleGroups: v.array(v.string()), feeds: v.array(v.string()) }))
export type SidebarOrder = v.InferOutput<typeof SidebarOrder>
/** What a search looks through: everything, or one kind. */
export const SearchScope = v.picklist(['all', 'mail', 'calendar', 'tasks', 'people'])
export type SearchScope = v.InferOutput<typeof SearchScope>
/**
 * A place in Mail kept among the favorites: All accounts' inbox (empty), an account's inbox (`account` alone) or folder,
 * a role across all accounts (`role` alone), or a saved search or split by its ID.
 */
export const Favorite = v.union([v.object({ search: v.string() }), v.object({ account: v.optional(v.string()), folder: v.optional(v.string()), role: v.optional(v.string()), label: v.optional(v.string()) })])
export type Favorite = v.InferOutput<typeof Favorite>
/**
 * A named saved search:the query, and the list it was run in (an account's, a folder, or all accounts'). A search saved
 * in an inbox may `split` it: the mail it finds leaves the inbox's own list for one of its own, which notifies of new
 * mail and counts in the Dock only with `notify`. See server/mail/splits.ts.
 */
export const SavedSearch = v.object({
  id: v.string(),
  name: v.string(),
  query: v.string(),
  account: v.optional(v.string()),
  folder: v.optional(v.string()),
  role: v.optional(v.string()),
  split: v.optional(v.boolean()),
  notify: v.optional(v.boolean()),
  /** What it looks through, everything when unset. */
  scope: v.optional(SearchScope),
})
export type SavedSearch = v.InferOutput<typeof SavedSearch>
/**
 * Which new mail notifies: by default on, with a sound, from everyone, in every account except those in `left`; with
 * `from` 'people', only mail from someone the user has written to.
 */
export const Notifications = v.object({
  on: v.optional(v.boolean(), true),
  /** Whether mail notifications make a sound (`sound`) and whether reminders do (`reminderSound`). */
  sound: v.optional(v.boolean(), true),
  reminderSound: v.optional(v.boolean(), true),
  /** The sound for mail and reminder notifications, by ID in server/tones.ts; unset uses the system's. */
  tone: v.optional(v.string()),
  reminderTone: v.optional(v.string()),
  from: v.optional(v.picklist(['everyone', 'people', 'vips']), 'everyone'),
  left: v.optional(v.array(v.string()), []),
  /** When the day's due tasks notify, null for never. */
  tasksAt: v.optional(v.nullable(v.string()), '08:00'),
  /** Whether events remind before they start, per each event's own setting. */
  events: v.optional(v.boolean(), true),
  /** Whether a notification shows the start of the message. */
  preview: v.optional(v.boolean(), true),
  /** Lowercased addresses whose mail always notifies. */
  vips: v.optional(v.array(v.string()), []),
})
export type Notifications = v.InferOutput<typeof Notifications>
/** Panel sizes: the sidebar's width, the list's width beside the reader or its height above it, and the person panel's and day panel's widths. */
export const Sizes = v.object({ sidebar: v.optional(v.number()), list: v.optional(v.number()), listHeight: v.optional(v.number()), person: v.optional(v.number()), day: v.optional(v.number()), tasks: v.optional(v.number()) })
export type Sizes = v.InferOutput<typeof Sizes>
export const Settings = v.object({
  /** Opt-in download of a public phishing feed for local URL matching. */
  linkSafety: v.optional(v.boolean(), false),
  /** Remote images in mail: shown at once, or only from senders in `imagesFrom` and once asked. */
  images: v.optional(v.picklist(['ask', 'always']), 'ask'),
  imagesFrom: v.optional(v.array(v.string()), []),
  /** Messages whose warning notes were dismissed; listed URLs still ask before opening. */
  dismissedWarnings: v.optional(v.array(v.string()), []),
  /** Senders trusted from a warning in the reader; their mail is warned about only when it can't be confirmed as theirs or forwards a doubtful message. */
  trustedSenders: v.optional(v.array(v.string()), []),
  /** Keyed by account ID, or `${accountId} ${email}` for an identity whose signature differs. */
  signatures: v.optional(v.record(v.string(), v.string()), {}),
  /** Addresses typed in to send from, by account ID. */
  identities: v.optional(v.record(v.string(), v.array(v.object({ name: v.string(), email: v.string() }))), {}),
  snippets: v.optional(v.array(Snippet), []),
  /** The language Dispatch shows (Settings → General). */
  language: v.optional(v.picklist(['system', 'en', 'de']), 'system'),
  /** Tags of the languages the user reads besides their own, whose mail the reader doesn't offer to translate. */
  untranslated: v.optional(v.array(v.string()), []),
  /** Tags of the languages whose mail the reader shows translated as it opens. */
  alwaysTranslated: v.optional(v.array(v.string()), []),
  /** What translates mail (Settings → General): Apple's translation on this Mac, or AI; Apple's where it is unless set. */
  translator: v.optional(Translator),
  /**
   * Whether the sidebar is hidden, which accounts and folders are collapsed (folders by `foldKey`), the order the accounts were dragged
   * into (in Mail, Calendar and Tasks alike), the order Mail's folders were dragged into, the other sections' sidebars' orders, and the
   * favorites above Mail's accounts in the order dragged into.
   */
  sidebar: v.optional(
    v.object({
      hidden: v.optional(v.boolean(), false),
      collapsed: v.optional(v.array(v.string()), []),
      accounts: v.optional(v.array(v.string())),
      folders: v.optional(v.record(v.string(), v.array(v.string())), {}),
      order: v.optional(SidebarOrder, {}),
      favorites: v.optional(v.array(Favorite), []),
    }),
    {},
  ),
  /** Panel sizes in pixels, as dragged at the panels' edges; omitted ones use the standard size. */
  sizes: v.optional(Sizes, {}),
  /** Whether the person panel is hidden where there is room for it. */
  person: v.optional(v.object({ hidden: v.optional(v.boolean(), false) }), {}),
  /** What Done in the person panel does with their message awaiting your answer: keep it in the inbox, or archive it. */
  answerDone: v.optional(v.picklist(['keep', 'archive']), 'keep'),
  /** How People is ordered: by last correspondence, or by name (A to Z). */
  peopleOrder: v.optional(v.picklist(['recent', 'name']), 'recent'),
  /** When an opened message is marked read: as it opens, 'later' (after three seconds open) or 'never'. */
  markRead: v.optional(v.picklist(['open', 'later', 'never']), 'open'),
  /** What to do when mail requests a read receipt: ask, 'always' (send where safe) or 'never'. */
  receipts: v.optional(v.picklist(['ask', 'always', 'never']), 'ask'),
  /** Whether Dispatch checks for and downloads updates by itself. Only where it updates itself. */
  autoUpdate: v.optional(v.boolean(), true),
  /** What the Dock shows for unread inbox mail. */
  badge: v.optional(v.picklist(['count', 'dot', 'none']), 'count'),
  /** The IDs of the extensions turned on in Settings → Extensions. */
  extensions: v.optional(v.array(v.string()), []),
  /** Whether to show the unread count in the menu bar (the tray off the Mac), with the newest unread mail a click away. */
  menuBar: v.optional(v.boolean(), false),
  /** Settings → Notifications (server/system/notifications.ts). */
  notifications: v.optional(Notifications, {}),
  /** Whether the composer underlines misspelled words, with suggestions on right-click (Settings → Writing). */
  spellcheck: v.optional(v.boolean(), true),
  /** Whether the composer asks before sending a reply that reaches many people or a mailing list, a mistyped address, or an outsider in a company thread (Settings → Writing). */
  nudges: v.optional(v.boolean(), true),
  /** Days the local copy keeps the text, HTML and part images of mail (Settings → Advanced); 0 keeps everything. */
  keepMail: v.optional(v.pipe(v.number(), v.minValue(0)), 365),
  /**
   * Days the copy keeps mail as received, attachments included, so it opens fully offline (Settings → Advanced).
   * At most `keepMail`; 0 keeps none.
   */
  keepOriginals: v.optional(v.pipe(v.number(), v.minValue(0)), 90),
  /** The account new mail is written from outside an account's own mailbox (Settings → Writing); the first account added unless set. */
  defaultSendingAccount: v.optional(v.string()),
  /** Seconds after Send that Z can take a message back. */
  undoSend: v.optional(v.number(), 5),
  /** Whether feeds show in the sidebar and palette and are fetched (Settings → Feeds). */
  feeds: v.optional(v.boolean(), false),
  /** Whether a feed item's page opens in the browser behind Dispatch, without bringing the browser forward. */
  feedsBehind: v.optional(v.boolean(), false),
  /** Mail list order (Settings → General, and ⌘K). */
  listOrder: v.optional(ListOrder, 'newest'),
  /** How search results are put in order. */
  searchOrder: v.optional(SearchOrder, 'best'),
  /** Whether the locally kept mail is indexed in Spotlight (Settings → General). */
  spotlight: v.optional(v.boolean(), false),
  /** Names of the tours taken at least once ('window', 'ai'); Settings no longer offers them. */
  toursTaken: v.optional(v.array(v.string()), []),
  /** Feed list order (Settings → Views → Feeds, and ⌘K). */
  feedOrder: v.optional(ListOrder, 'newest'),
  /** What clicking a feed item does (Settings → Feeds). */
  feedClick: v.optional(FeedClick, 'read'),
  /** Whether Calendar shows in the rail and palette (Settings → Sections). */
  calendar: v.optional(v.boolean(), true),
  /** IDs of task lists whose tasks the calendar omits (unticked in its sidebar); every other list's tasks show on their day. */
  calendarTasksHidden: v.optional(v.array(v.string()), []),
  /** Whether the calendar omits completed tasks (Settings → Calendars). */
  calendarDoneHidden: v.optional(v.boolean(), true),
  /** Whether the calendar omits events you declined (Settings → Calendars). */
  calendarDeclinedHidden: v.optional(v.boolean(), true),
  /** A second time zone (IANA name) whose hours the week view shows beside this Mac's (Settings → Calendars). None unless set. */
  calendarZone: v.optional(v.string()),
  /** The ID of the calendar that holds what there is to do: its events can be ticked, and quick lines gather in its batches (Settings → Calendar). None unless set. */
  planCalendar: v.optional(v.string()),
  /** The times of day (HH:MM) a day's batches of quick lines start at (Settings → Calendar). */
  planBatches: v.optional(v.array(v.string()), BATCH_TIMES),
  /** Minutes kept free before and after what is taken when a free time is looked for, for something new or for what moves (Settings → Calendar). */
  planGap: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(LONGEST_GAP)), 0),
  /** Whether what was not ticked in the plan calendar moves to the next free time once its own is over (Settings → Calendar). */
  planMoves: v.optional(v.boolean(), false),
  /** The day (YYYY-MM-DD) that began on, or the time (ISO) the plan calendar was picked at, whichever came last: what started before it stays where it is. */
  planMovesFrom: v.optional(v.string()),
  /** The pairs of times of day between which it is moved, by weekday (Settings → Calendar). A weekday with none is a day off; one left out has the hours unless set. */
  planMoveHours: v.optional(v.pipe(HoursByWeekday, v.transform((hours) => ({ ...MOVE_HOURS_BY_WEEKDAY, ...hours }))), {}),
  /** The same for events of the plan calendar that have hours of their own, by the event's UID. */
  planMoveHoursOf: v.optional(v.record(v.string(), PairsOfHours), {}),
  /** Days (YYYY-MM-DD, first to last) on which nothing is moved and onto which nothing moves. */
  planDaysOff: v.optional(v.array(v.object({ from: v.string(), to: v.string() })), []),
  /** The day weeks start on in the calendar and date pickers, 0 for Sunday to 6 for Saturday (Settings → Calendars). */
  weekStart: v.optional(v.number(), 1),
  /** The hour mornings start at: when “Tomorrow” and “Monday morning” snooze, send and remind, and the time of a typed day without one (Settings → General). */
  morning: v.optional(v.number(), 8),
  /** The zone picked for each person, by lowercased address, to show their local time in the event editor, proposed times and the person panel. It outweighs Dispatch's guess (server/contacts/zones.ts); no provider stores one for a contact. */
  peopleZones: v.optional(v.record(v.string(), v.string()), {}),
  /** Whether Tasks and People show in the rail and palette (Settings → Sections). */
  tasks: v.optional(v.boolean(), true),
  people: v.optional(v.boolean(), true),
  /** Section IDs in the order they were dragged into on the rail; sections not in it follow in their own order. */
  sectionOrder: v.optional(v.array(v.string()), []),
  /** Blocked senders by address, with the filters earlier blocks created, until they are removed (server/mail/block.ts). */
  blocked: v.optional(v.record(v.string(), v.array(v.object({ accountId: v.string(), id: v.string() }))), {}),
  appearance: v.optional(Appearance, {}),
  /** Keys customized in Settings → Shortcuts, by shortcut ID (server/keys.ts). */
  keys: v.optional(v.record(v.string(), v.array(v.string())), {}),
  /** Named saved searches, shown in the sidebar under Searches and in ⌘K, in the order saved. */
  searches: v.optional(v.array(SavedSearch), []),
  /** Recently typed searches, newest first, suggested below the search field. */
  recentSearches: v.optional(v.array(v.string()), []),
  /** Recently typed searches in Feeds, newest first, kept apart from mail's. */
  recentFeedSearches: v.optional(v.array(v.string()), []),
  /** Where inbox splits show: as tabs above the list, or under Inbox in the sidebar. */
  splitsShown: v.optional(v.picklist(['tabs', 'sidebar']), 'tabs'),
})
export type Settings = v.InferOutput<typeof Settings>
/** Settings to change: the settings sent, and none filled in for those left out. */
export const SettingsChange = v.partial(Settings)
export type SettingsChange = v.InferOutput<typeof SettingsChange>
/** Every setting at its default, as one that was never set reads. */
export const DEFAULT_SETTINGS = v.parse(Settings, {})
/** The settings as the window reads them: with what AI, dictation and translation can do here, which change elsewhere. */
export const ShownSettings = v.object({
  ...Settings.entries,
  /** Settings → AI as the server shows it; changed through PUT /api/ai. */
  ai: v.optional(AiState, AI_OFF),
  /** Settings → Writing → Dictation as the server shows it; changed through PUT /api/voice. */
  voice: v.optional(VoiceState),
  /** The languages Apple's translation has on this Mac; none elsewhere. */
  appleTranslates: v.optional(v.array(v.string()), []),
})
export type ShownSettings = v.InferOutput<typeof ShownSettings>
/** What the window reads before the server answers. */
export const DEFAULT_SHOWN_SETTINGS = v.parse(ShownSettings, {})
/**
 * The result of importing a settings file: counts of settings, templates and followed feeds, the addresses of accounts
 * in the file that this Mac lacks (their part was skipped), and the resulting settings.
 */
const SettingsImported = v.object({ settings: v.number(), templates: v.number(), feeds: v.number(), missing: v.array(v.string()), shown: ShownSettings })

export const routes = {
  'GET /api/settings': { answer: ShownSettings },
  // Returns the resulting settings.
  'POST /api/settings': { body: SettingsChange, answer: ShownSettings },
  // A settings file for another Mac.
  'GET /api/settings/file': { answer: elsewhere },
  // Imports the text of such a file.
  'POST /api/settings/file': { body: v.object({ text: v.string() }), answer: SettingsImported },
} satisfies Contracts
