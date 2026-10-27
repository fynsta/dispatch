/**
 * What the server tells the windows, on /api/events: the one list of its events, which the server's senders are checked
 * against (`npm run typecheck`, scripts/check-events.mjs) and the window reads (ui/src/app/useServerEvents.ts).
 * `Draft` is what a draft's own window hands over to send, as the window has it.
 */
export type ServerEvent<Draft = Record<string, unknown>> =
  | { type: 'link-safety' }
  | { type: 'mail'; accountId: string }
  // A notification clicked: its message, and the split of the inbox it went to, if any.
  | { type: 'open'; id: string; accountId?: string; messageId?: string | null; split?: string }
  | { type: 'scheduled' }
  | { type: 'outbox' }
  // An account's folders changed: made, renamed, deleted or colored, here or in another window.
  | { type: 'folders'; accountId: string }
  // An account changed by itself, as a shared mailbox when sending from it was refused.
  | { type: 'accounts' }
  // `alert`: heard with the window in the background too; `booking`: from a booking, made or cancelled on the Dispatch server.
  | { type: 'notice'; text: string; alert?: boolean; booking?: boolean }
  // The Dispatch server answered, or didn't, as this Mac handed it what changed: booking may have come or gone.
  | { type: 'server' }
  | { type: 'update'; update: Updates }
  // `renamed`: the IDs events made had while their server made them, and those they have now.
  | { type: 'calendar'; renamed?: Record<string, string> }
  | { type: 'address-books' }
  // Someone blocked or unblocked, saved to contacts or put in a group, or the server refused one of these.
  | { type: 'people' }
  // `renamed`: the IDs tasks made had while their server made them, and those they have now.
  | { type: 'tasks'; renamed?: Record<string, string> }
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
  | { type: 'reply'; item: Item; text: string }
  | { type: 'command'; id: string }
  // In a demo, a window opened or closed in the page filmed, which no window may show (scripts/demo/helpers.js).
  | { type: 'demo-window'; id: string; open: boolean; main?: boolean; link?: string }

/** What a draft's window of its own hears apart: that it is asked to close. */
export type WindowEvent = { type: 'close' }

/** A message, as a notification names it. */
export type Item = { accountId: string; folder: string; uid: number; messageId: string | null }

/**
 * Where Dispatch is in updating itself (server/updates.js), as /api/desktop and the 'update' event carry it: `version` is
 * the one running, `next` the one found.
 */
export type Updates = { status: 'idle' | 'checking' | 'downloading' | 'ready' | 'current' | 'error'; version: string; next?: string; percent?: number; error?: string }

/** Tells every window. */
export type Broadcast = (event: ServerEvent) => void
/** Tells one main window, the one `to` names or else the one open longest, and waits for it if it isn't listening yet. */
export type Tell = (event: ServerEvent, to?: string) => void
/** How the app tells the windows, from what startServer gives it. */
export type Senders = { broadcast: Broadcast; tell: Tell; toWindow: (id: string, event: WindowEvent) => void }
