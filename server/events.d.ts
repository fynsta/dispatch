/**
 * Every event the server sends to the windows on /api/events. Senders are checked against it (`npm run typecheck`);
 * the window reads it in ui/src/app/useServerEvents.ts. `Draft` is the draft a draft window hands over to send.
 */
export type ServerEvent<Draft = Record<string, unknown>> =
  | { type: 'link-safety' }
  | { type: 'mail'; accountId: string }
  // A notification was clicked: its message and the inbox split it belongs to, if any.
  | { type: 'open'; id: string; accountId?: string; messageId?: string | null; split?: string }
  | { type: 'scheduled' }
  | { type: 'outbox' }
  // An account's folders were created, renamed, deleted or recolored, here or in another window.
  | { type: 'folders'; accountId: string }
  // An account changed on its own, e.g. a shared mailbox after sending from it was refused.
  | { type: 'accounts' }
  // `alert`: also sounds with the window in the background; `booking`: a booking was made or cancelled on the Dispatch server.
  | { type: 'notice'; text: string; alert?: boolean; booking?: boolean }
  // The Dispatch server's state changed (it answered or failed); bookings may have come or gone.
  | { type: 'server' }
  | { type: 'update'; update: Updates }
  // `renamed`: maps the temporary IDs of events created locally to the IDs their server assigned.
  | { type: 'calendar'; renamed?: Record<string, string> }
  | { type: 'address-books' }
  // A person was blocked, unblocked, saved to contacts or grouped, or the server refused one of these.
  | { type: 'people' }
  // `renamed`: maps the temporary IDs of tasks created locally to the IDs their server assigned.
  | { type: 'tasks'; renamed?: Record<string, string> }
  // A task notification was clicked: opens that task in Tasks, or Today without an id.
  | { type: 'task'; id?: string }
  | { type: 'event'; id: string; start: string }
  // From a draft window: the draft to send now or at `at`, and that it closed with the draft saved in Drafts.
  | { type: 'send'; draft: Draft; at?: string }
  | { type: 'drafts' }
  // Locally kept drafts changed: one was moved to Drafts, or failed to.
  | { type: 'kept' }
  // From the desktop app: a mailto: or dispatch: link opened, a reply typed into a notification, a menu bar command.
  | { type: 'mailto'; url: string }
  | { type: 'link'; url: string }
  | { type: 'reply'; item: Item; text: string }
  | { type: 'command'; id: string }
  // Demo only: a window opened or closed in the filmed page (scripts/demo/helpers.js).
  | { type: 'demo-window'; id: string; open: boolean; main?: boolean; link?: string }

/** Events sent to a draft window. */
export type WindowEvent = { type: 'close' }

/** A message referenced by a notification. */
export type Item = { accountId: string; folder: string; uid: number; messageId: string | null }

/** Update state (server/updates.js), carried by /api/desktop and the 'update' event: `version` is running, `next` is the one found. */
export type Updates = { status: 'idle' | 'checking' | 'downloading' | 'ready' | 'current' | 'error'; version: string; next?: string; percent?: number; error?: string }

export type Broadcast = (event: ServerEvent) => void
/** Sends to one main window: `to` if given, else the one open longest. Waits if it isn't listening yet. */
export type Tell = (event: ServerEvent, to?: string) => void
/** The senders startServer is given. */
export type Senders = { broadcast: Broadcast; tell: Tell; toWindow: (id: string, event: WindowEvent) => void }
