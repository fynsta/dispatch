// Desktop routes (server/routes/desktop.ts): windows, system integration and Shortcuts actions.
import type { Draft } from './compose.js'
import type { DraftReply, View } from './mail.js'
import type { App as AppOf, Elsewhere } from './routes.js'
import type { Appearance } from './settings.js'
import type { MessageAt } from './files.js'

/** Update state (server/system/updates.ts), carried by /api/desktop and the 'update' event: `version` is running, `next` is the one found. */
export type Updates = { status: 'idle' | 'checking' | 'downloading' | 'ready' | 'current' | 'error'; version: string; next?: string; percent?: number; error?: string }

/** A function's result; a promise when the app runs the server in its own process (desktop/server.ts). */
type Answer<T> = T | Promise<T>

/**
 * What only the app can do, as main.ts hands it to startServer (see startServer's comment). Each ability is missing
 * where the app can't do it (headless, another OS), and all are missing in a browser or on a standalone server.
 */
export type Abilities = {
  quickLook?: (filename: string, content: Buffer) => unknown
  // A PNG of a file's first page or look, as the system's file browser shows it; null where it has none.
  thumbnail?: (filename: string, content: Buffer) => Promise<Buffer | null>
  keyring?: boolean
  mailApp?: { isDefault(): Answer<boolean>; makeDefault(): unknown }
  login?: { on(): Answer<boolean>; set(on: boolean): unknown }
  theme?: (theme: Appearance['theme']) => unknown
  updates?: { state(): Answer<Updates>; check(options?: { manual?: boolean }): Promise<Updates>; install(): Answer<boolean>; start(): void; stop(): void } | null
  keys?: (changed: Record<string, string[]> | undefined) => unknown
  // Whether the unread count shows in the menu bar (the tray off the Mac), with its popover.
  menuBar?: (on: boolean) => unknown
  // Makes the menu bar popover as tall as its page, `height` points.
  fitPopover?: (height: number) => unknown
  language?: (chosen: string | undefined) => unknown
  print?: (html: string, allowed: string[], title: string) => unknown
  pdf?: (html: string, allowed: string[]) => Promise<Buffer>
  // Asks the user for a folder (dialog titled `title`); resolves to none if cancelled. Headless it returns at once, as the demo does.
  chooseFolder?: (title: string) => string | undefined | Promise<string | undefined>
  open?: (url: string, options: { behind: boolean }) => unknown
  browser?: () => Promise<string | null>
  windows?: { open(id: string): unknown; close(id: string): unknown; main?(): unknown; front?(): unknown; view?(id: string, link: string): unknown }
  // Zooms every window: a step in (1) or out (-1), or back to actual size (0).
  zoomBy?: (by: number) => unknown
  // 'granted', 'denied', 'restricted' or 'not-determined'.
  microphone?: () => Promise<string>
  // Where Dispatch's front window is on the screen, in points from the top left of the main display; null with none open.
  frontWindow?: () => Answer<{ x: number; y: number; width: number; height: number } | null>
  // The message the front window is reading, for Handoff, or null for none.
  reading?: (activity: { messageId: string; account: string; webpage: string | null } | null) => unknown
}

/**
 * What the app offers beyond a browser: Quick Look; whether it handles mail links ('default' if it does, 'other' if it
 * could, null if it can't); whether it opens at login (null if it can't); updates, if it updates itself; printing, PDFs,
 * draft windows, opening pages behind it, a folder to save into; whether a keyring protects the secrets' encryption key
 * (only Linux can lack one); Spotlight; Handoff; and the default browser's name, if known.
 */
export type Desktop = { quickLook: boolean; thumbnails?: boolean;mailApp: 'default' | 'other' | null; login: boolean | null; updates?: Updates | null; print: boolean; pdf: boolean; windows: boolean; open: boolean; keyring: boolean; saveAll?: boolean; menuBar?: boolean; spotlight?: boolean; handoff?: boolean; browser?: string | null }
/**
 * Unread counts: `total` as the Dock counts it and per inbox by account ID; per inbox split by account ID and split ID
 * ('' is the inbox's own list); and feeds by path. Also each account's Drafts count and the conversations drafts answer.
 */
export type Unread = {
  /** What the Dock counts: `loud` summed. */
  total: number
  accounts: Record<string, number>
  /** Each account's unread inbox mail that notifies: none for an account left out of notifications, none a quiet split takes. */
  loud: Record<string, number>
  splits: Record<string, Record<string, number>>
  /** Unread mail in each folder another user shares with an account, by account and folder path; folders with none are omitted. */
  shared: Record<string, Record<string, number>>
  drafts: Record<string, number>
  replies: Record<string, DraftReply[]>
  feeds: Record<string, number>
}
/**
 * An unread conversation in the menu bar popover, identified by its newest message, with the Message-IDs it answers
 * (`parents`) and the host's thread ID, which Done uses to find the rest; `account` names the account when there are several.
 */
export type MenuBarMail = { id: string; accountId: string; folder: string; uid: number; messageId: string | null; parents: string[]; threadId: string | null; from: string; subject: string; preview: string; date: string; account?: string }
/**
 * A message as Shortcuts' actions receive it: `link` is the dispatch: link that opens its conversation, `account` its
 * account's address, `id` the identifier /api/message takes (the command line's `show`).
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
  // Opens a draft in its own window, with the error it was set aside with; `id` is the window's. Refused outside the app.
  'POST /api/windows': { body: { draft: Draft; error?: string }; answer: { id: string } }
  // Opens another main window at the dispatch: link `link`, or the whole app without one.
  'POST /api/windows/main': { body: { link?: string }; answer: { id: string } }
  'GET /api/windows/:id': { answer: { draft: Draft; error?: string } }
  // The window closed: with a draft to send (at `at` if given), or without one, the draft was kept in Drafts.
  'POST /api/windows/:id/close': { body: { draft?: Draft; at?: string }; answer: {} }
  'GET /api/unread': { answer: Unread }
  // The menu bar popover: the unread total as the Dock counts it, and the newest `limit` conversations (default 5).
  'GET /api/menubar': { query: { limit?: string }; answer: { unread: number; mail: MenuBarMail[] } }
  // What the popover does to a conversation besides Done (POST /api/move): open it in the window, or answer it like a notification's reply.
  'POST /api/menubar': { body: { action: 'open' | 'reply'; mail: MenuBarMail; text?: string }; answer: {} }
  // The popover's page is `height` points tall.
  'POST /api/menubar/height': { body: { height: number }; answer: {} }
  // Shortcuts actions; an account is named by address, name or label. `id` is an account's address.
  'GET /api/shortcuts/accounts': { answer: { accounts: { id: string; name: string }[] } }
  'GET /api/shortcuts/unread': { query: { account?: string }; answer: { unread: number } }
  // The newest `limit` (default 10) messages matching `q`, or with `at` the page after. `next` is the cursor for the page
  // after, given only when a single account is searched; null when there is none.
  'GET /api/shortcuts/find': { query: { account?: string; q?: string; limit?: string; at?: string }; answer: { messages: ShortcutsMessage[]; next?: string | null } }
  'GET /api/desktop': { answer: Desktop }
  // A bug-report draft: recipient and subject, `about` (build and system), and the newest part of the log.
  'GET /api/bug-report': { answer: Pick<Draft, 'to' | 'subject' | 'attachments'> & { about: string } }
  // An error the window didn't catch, written to the log.
  'POST /api/window-error': { body: { message: string; stack?: string }; answer: {} }
  // The message the front window is reading, for Handoff; without a message, nothing is offered.
  'POST /api/reading': { body: { accountId?: string; messageId?: string | null }; answer: {} }
  // The mail list the front window shows, or null while it shows none; new mail in it is marked `onScreen`.
  'POST /api/list-shown':{ body: { view: View | null }; answer: {} }
  // Zooms the app's windows a step in (1) or out (-1), or back to actual size (0), as ⌘+, ⌘− and ⌘0 do.
  'POST /api/zoom': { body: { by: -1 | 0 | 1 }; answer: {} }
  'POST /api/desktop/mail-app': { answer: { mailApp: Desktop['mailApp'] } }
  'POST /api/desktop/login': { body: { on: boolean }; answer: { login: boolean } }
  // `installing` is false when nothing was downloaded to install.
  'POST /api/desktop/updates': { body: { action: 'check' | 'install' }; answer: { updates: Updates; installing?: boolean } }
  // Opens a web page in the browser; with `behind`, without bringing the browser forward.
  'POST /api/open': { body: { url: string; behind?: boolean }; answer: {} }
  // A message's attachment, by its index.
  'POST /api/quicklook': { body: { account: string; folder: string; uid: number; index: number }; answer: {} }
  // A PNG of an attachment's first page, as the Finder shows it.
  'GET /api/thumbnail': { query: MessageAt & { index: string }; answer: Elsewhere }
}
export type App = AppOf<Routes>
