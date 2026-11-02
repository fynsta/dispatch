// The app around the server's routes (server/routes/desktop.js): its windows, what the system knows of Dispatch, Shortcuts' actions.
import type { Updates } from '../events.js'
import type { Draft } from './compose.js'
import type { DraftReply } from './mail.js'
import type { App as AppOf } from './routes.js'
import type { Appearance } from './settings.js'

/** A function's answer, which comes as a promise where the app runs the server in a process of its own (desktop/server.js). */
type Answer<T> = T | Promise<T>

/**
 * What only the app can do, as main.js hands it to startServer (see its comment there); each is missing where the app
 * can't, headless or on another system, and all of them in a browser or on a server of its own.
 */
export type Abilities = {
  quickLook?: (filename: string, content: Buffer) => unknown
  keyring?: boolean
  mailApp?: { isDefault(): Answer<boolean>; makeDefault(): unknown }
  login?: { on(): Answer<boolean>; set(on: boolean): unknown }
  theme?: (theme: Appearance['theme']) => unknown
  updates?: { state(): Answer<Updates>; check(options?: { manual?: boolean }): Promise<Updates>; install(): Answer<boolean>; start(): void; stop(): void } | null
  keys?: (changed: Record<string, string[]> | undefined) => unknown
  // Whether the unread count shows in the menu bar (the tray, off the Mac), with its popover.
  menuBar?: (on: boolean) => unknown
  language?: (chosen: string | undefined) => unknown
  print?: (html: string, allowed: string[], title: string) => unknown
  pdf?: (html: string, allowed: string[]) => Promise<Buffer>
  // A folder the user picks, or none, the dialog titled `title`; headless, at once, the demo's.
  chooseFolder?: (title: string) => string | undefined | Promise<string | undefined>
  open?: (url: string, options: { behind: boolean }) => unknown
  browser?: () => Promise<string | null>
  windows?: { open(id: string): unknown; close(id: string): unknown; main?(): unknown; view?(id: string, link: string): unknown }
  // 'granted', 'denied', 'restricted' or 'not-determined'.
  microphone?: () => Promise<string>
  microphoneSettings?: (what: 'microphone' | 'recognition') => unknown
  // What the window in front reads, for Handoff, or null for nothing.
  reading?: (activity: { messageId: string; account: string; webpage: string | null } | null) => unknown
}

/**
 * What the app offers beyond the browser: Quick Look; whether it opens mail links ('default'), could ('other') or can't
 * (null); whether it opens at login (null where it can't); its updates, where it updates itself; printing, PDFs, drafts in
 * windows of their own, pages opened behind it, a folder to save into; whether a keyring keeps the key secrets are
 * encrypted with, which only Linux can be without; Spotlight; Handoff; and the default browser's name, where it is known.
 */
export type Desktop = { quickLook: boolean; mailApp: 'default' | 'other' | null; login: boolean | null; updates?: Updates | null; print: boolean; pdf: boolean; windows: boolean; open: boolean; keyring: boolean; saveAll?: boolean; menuBar?: boolean; spotlight?: boolean; handoff?: boolean; browser?: string | null }
/**
 * What is unread: in the inboxes, all told as the Dock counts them and by account ID; in each split of an account's inbox,
 * by its ID, '' the inbox's own list; and in the feeds, by path. With what each account has in Drafts and the conversations
 * a draft answers.
 */
export type Unread = {
  total: number
  accounts: Record<string, number>
  splits: Record<string, Record<string, number>>
  /** Unread mail in each folder another user shares with an account, by account and folder path; folders with none are left out. */
  shared: Record<string, Record<string, number>>
  drafts: Record<string, number>
  replies: Record<string, DraftReply[]>
  feeds: Record<string, number>
}
/**
 * An unread conversation as the menu bar's popover lists it, by its newest message, with the Message-IDs it answers and
 * the host's thread ID, by which Done finds the rest; `account` where it came to when there are several.
 */
export type MenuBarMail = { id: string; accountId: string; folder: string; uid: number; messageId: string | null; parents: string[]; threadId: string | null; from: string; subject: string; preview: string; date: string; account?: string }
/**
 * A message as Shortcuts' actions give it: `link` the dispatch: link that opens its conversation, `account` its account's
 * address, `id` what /api/message is asked for it by (the command line's `show`).
 */
export type ShortcutsMessage = {
  id: string
  link: string
  subject: string
  from: string
  address: string
  to: string[]
  date: string
  preview: string
  unread: boolean
  starred: boolean
  account: string
  messageId: string
}

export type Routes = {
  // A draft in a window of its own, with the error it was kept aside with; `id`, the window's. Refused outside the app.
  'POST /api/windows': { body: { draft: Draft; error?: string }; answer: { id: string } }
  // Another main window, at what the dispatch: link `link` says, or the whole app.
  'POST /api/windows/main': { body: { link?: string }; answer: { id: string } }
  'GET /api/windows/:id': { answer: { draft: Draft; error?: string } }
  // Closed, with the draft to send, at `at` if given, or with none, kept in Drafts.
  'POST /api/windows/:id/close': { body: { draft?: Draft; at?: string }; answer: {} }
  'GET /api/unread': { answer: Unread }
  // The menu bar's popover: how many are unread as the Dock counts them, and the newest `limit` (5 unless given) conversations.
  'GET /api/menubar': { query: { limit?: string }; answer: { unread: number; mail: MenuBarMail[] } }
  // What the popover does to one, besides Done (POST /api/move): shows it in the window, or answers it as a notification's reply does.
  'POST /api/menubar': { body: { action: 'open' | 'reply'; mail: MenuBarMail; text?: string }; answer: {} }
  // Shortcuts' actions; an account is named by its address, name or label. `id` is an account's address.
  'GET /api/shortcuts/accounts': { answer: { accounts: { id: string; name: string }[] } }
  'GET /api/shortcuts/unread': { query: { account?: string }; answer: { unread: number } }
  // The newest `limit` (10 unless given) messages `q` finds.
  'GET /api/shortcuts/find': { query: { account?: string; q?: string; limit?: string }; answer: { messages: ShortcutsMessage[] } }
  'GET /api/desktop': { answer: Desktop }
  // A message about a bug: its address and subject, `about` the build and system it ran on, and the newest of the log.
  'GET /api/bug-report': { answer: Pick<Draft, 'to' | 'subject' | 'attachments'> & { about: string } }
  // What the window in front reads, for Handoff; nothing, without them.
  'POST /api/reading': { body: { accountId?: string; messageId?: string | null }; answer: {} }
  'POST /api/desktop/mail-app': { answer: { mailApp: Desktop['mailApp'] } }
  'POST /api/desktop/login': { body: { on: boolean }; answer: { login: boolean } }
  // `installing`: false where nothing was downloaded to install.
  'POST /api/desktop/updates': { body: { action: 'check' | 'install' }; answer: { updates: Updates; installing?: boolean } }
  // A web page, `behind` Dispatch, without bringing the browser forward.
  'POST /api/open': { body: { url: string; behind?: boolean }; answer: {} }
  // A message's attachment, by its index.
  'POST /api/quicklook': { body: { account: string; folder: string; uid: number; index: number }; answer: {} }
}
export type App = AppOf<Routes>
