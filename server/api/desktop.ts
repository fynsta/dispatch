// Desktop routes (server/routes/desktop.ts): windows, system integration and Shortcuts actions.
import * as v from 'valibot'
import { Draft } from './compose.ts'
import { elsewhere, nothing, type Contracts } from './contract.ts'
import { MessageAt } from './files.ts'
import { DraftReply, View } from './mail.ts'
import type { Appearance } from './settings.ts'

/** Update state (server/system/updates.ts), carried by /api/desktop and the 'update' event: `version` is running, `next` is the one found. */
export const Updates = v.object({
  status: v.picklist(['idle', 'checking', 'downloading', 'ready', 'current', 'error']),
  version: v.string(),
  next: v.optional(v.string()),
  percent: v.optional(v.number()),
  error: v.optional(v.string()),
})
export type Updates = v.InferOutput<typeof Updates>

/** A function's result; a promise when the app runs the server in its own process (desktop/server.ts). */
type Answer<T> = T | Promise<T>

type DefaultApp = { isDefault(): Answer<boolean>; makeDefault(): unknown }

/**
 * What only the app can do, as main.ts hands it to startServer (see startServer's comment). Each ability is missing
 * where the app can't do it (headless, another OS), and all are missing in a browser or on a standalone server.
 */
export type Abilities = {
  quickLook?: (filename: string, content: Buffer) => unknown
  // A PNG of a file's first page or look, as the system's file browser shows it; null where it has none.
  thumbnail?: (filename: string, content: Buffer) => Promise<Buffer | null>
  keyring?: boolean
  // Being the app that opens mailto: and webcal: links.
  mailApp?: DefaultApp
  calendarApp?: DefaultApp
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
export const Desktop = v.object({
  quickLook: v.boolean(),
  thumbnails: v.optional(v.boolean()),
  mailApp: v.nullable(v.picklist(['default', 'other'])),
  calendarApp: v.optional(v.nullable(v.picklist(['default', 'other']))),
  login: v.nullable(v.boolean()),
  updates: v.optional(v.nullable(Updates)),
  print: v.boolean(),
  pdf: v.boolean(),
  windows: v.boolean(),
  open: v.boolean(),
  keyring: v.boolean(),
  saveAll: v.optional(v.boolean()),
  menuBar: v.optional(v.boolean()),
  spotlight: v.optional(v.boolean()),
  handoff: v.optional(v.boolean()),
  browser: v.optional(v.nullable(v.string())),
  /** Whether the page shows in a browser's tab, with no app around it. */
  tab: v.boolean(),
})
export type Desktop = v.InferOutput<typeof Desktop>
const Counts = v.record(v.string(), v.number())
/**
 * Unread counts: `total` as the Dock counts it and per inbox by account ID; per inbox split by account ID and split ID
 * ('' is the inbox's own list); and feeds by path. Also each account's Drafts count and the conversations drafts answer.
 */
export const Unread = v.object({
  /** What the Dock counts: `loud` summed. */
  total: v.number(),
  accounts: Counts,
  /** Each account's unread inbox mail that notifies: none for an account left out of notifications, none a quiet split takes. */
  loud: Counts,
  splits: v.record(v.string(), Counts),
  /** Unread mail in each folder another user shares with an account, by account and folder path; folders with none are omitted. */
  shared: v.record(v.string(), Counts),
  drafts: Counts,
  replies: v.record(v.string(), v.array(DraftReply)),
  feeds: Counts,
})
export type Unread = v.InferOutput<typeof Unread>
/**
 * An unread conversation in the menu bar popover, identified by its newest message, with the Message-IDs it answers
 * (`parents`) and the host's thread ID, which Done uses to find the rest; `account` names the account when there are several, and
 * `hasDoneFolder` says whether Done has a folder to move it to.
 */
export const MenuBarMail = v.object({
  id: v.string(),
  accountId: v.string(),
  folder: v.string(),
  uid: v.number(),
  messageId: v.nullable(v.string()),
  parents: v.array(v.string()),
  threadId: v.nullable(v.string()),
  from: v.string(),
  subject: v.string(),
  preview: v.string(),
  date: v.string(),
  account: v.optional(v.string()),
  hasDoneFolder: v.boolean(),
})
export type MenuBarMail = v.InferOutput<typeof MenuBarMail>
/**
 * A message as Shortcuts' actions receive it: `link` is the dispatch: link that opens its conversation, `account` its
 * account's address, `id` the identifier /api/message takes (the command line's `show`).
 */
export const ShortcutsMessage = v.object({
  id: v.string(),
  link: v.string(),
  subject: v.string(),
  from: v.string(),
  address: v.string(),
  to: v.array(v.string()),
  date: v.string(),
  preview: v.string(),
  unread: v.boolean(),
  starred: v.boolean(),
  account: v.string(),
  messageId: v.string(),
})
export type ShortcutsMessage = v.InferOutput<typeof ShortcutsMessage>
const Opened = v.object({ draft: Draft, error: v.optional(v.string()) })

export const routes = {
  // Opens a draft in its own window, with the error it was set aside with; `id` is the window's. Refused outside the app.
  'POST /api/windows': { body: Opened, answer: v.object({ id: v.string() }) },
  // Opens another main window at the dispatch: link `link`, or the whole app without one.
  'POST /api/windows/main': { body: v.object({ link: v.optional(v.string()) }), answer: v.object({ id: v.string() }) },
  'GET /api/windows/:id': { answer: Opened },
  // The window closed: with a draft to send (at `at` if given), or without one, the draft was kept in Drafts.
  'POST /api/windows/:id/close': { body: v.object({ draft: v.optional(Draft), at: v.optional(v.string()) }), answer: nothing },
  'GET /api/unread': { answer: Unread },
  // The menu bar popover: the unread total as the Dock counts it, and the newest `limit` conversations (default 5).
  'GET /api/menubar': { query: v.object({ limit: v.optional(v.string()) }), answer: v.object({ unread: v.number(), mail: v.array(MenuBarMail) }) },
  // What the popover does to a conversation besides Done (POST /api/move): open it in the window, or answer it like a notification's reply.
  'POST /api/menubar': { body: v.object({ action: v.picklist(['open', 'reply']), mail: MenuBarMail, text: v.optional(v.string()) }), answer: nothing },
  // The popover's page is `height` points tall.
  'POST /api/menubar/height': { body: v.object({ height: v.number() }), answer: nothing },
  // Shortcuts actions; an account is named by address, name or label. `id` is an account's address.
  'GET /api/shortcuts/accounts': { answer: v.object({ accounts: v.array(v.object({ id: v.string(), name: v.string() })) }) },
  'GET /api/shortcuts/unread': { query: v.object({ account: v.optional(v.string()) }), answer: v.object({ unread: v.number() }) },
  // The newest `limit` (default 10) messages matching `q`, or with `at` the page after. `next` is the cursor for the page
  // after, given only when a single account is searched; null when there is none.
  'GET /api/shortcuts/find': {
    query: v.object({ account: v.optional(v.string()), q: v.optional(v.string()), limit: v.optional(v.string()), at: v.optional(v.string()) }),
    answer: v.object({ messages: v.array(ShortcutsMessage), next: v.optional(v.nullable(v.string())) }),
  },
  'GET /api/desktop': { answer: Desktop },
  // A bug-report draft: recipient and subject, `about` (build and system), and the newest part of the log.
  'GET /api/bug-report': { answer: v.object({ ...v.pick(Draft, ['to', 'subject', 'attachments']).entries, about: v.string() }) },
  // An error the window didn't catch, written to the log.
  'POST /api/window-error': { body: v.object({ message: v.string(), stack: v.optional(v.string()) }), answer: nothing },
  // The message the front window is reading, for Handoff; without a message, nothing is offered.
  'POST /api/reading': { body: v.object({ accountId: v.optional(v.string()), messageId: v.optional(v.nullable(v.string())) }), answer: nothing },
  // The mail list the front window shows, or null while it shows none; new mail in it is marked `onScreen`.
  'POST /api/list-shown': { body: v.object({ view: v.nullable(View) }), answer: nothing },
  // Zooms the app's windows a step in (1) or out (-1), or back to actual size (0), as ⌘+, ⌘− and ⌘0 do.
  'POST /api/zoom': { body: v.object({ by: v.picklist([-1, 0, 1]) }), answer: nothing },
  'POST /api/desktop/default-app': { body: v.object({ app: v.picklist(['mailApp', 'calendarApp']) }), answer: v.pick(Desktop, ['mailApp', 'calendarApp']) },
  'POST /api/desktop/login': { body: v.object({ on: v.boolean() }), answer: v.object({ login: v.boolean() }) },
  // `installing` is false when nothing was downloaded to install.
  'POST /api/desktop/updates': { body: v.object({ action: v.picklist(['check', 'install']) }), answer: v.object({ updates: Updates, installing: v.optional(v.boolean()) }) },
  // Opens a web page in the browser; with `behind`, without bringing the browser forward.
  'POST /api/open': { body: v.object({ url: v.string(), behind: v.optional(v.boolean()) }), answer: nothing },
  // A message's attachment, by its index.
  'POST /api/quicklook': { body: v.object({ account: v.string(), folder: v.string(), uid: v.number(), index: v.number() }), answer: nothing },
  // A PNG of an attachment's first page, as the Finder shows it.
  'GET /api/thumbnail': { query: v.object({ ...MessageAt.entries, index: v.string() }), answer: elsewhere },
} satisfies Contracts
