import * as v from 'valibot'
import { Draft } from './api/compose.ts'
import { Updates } from './api/desktop.ts'
import { Item } from './api/mail.ts'

/**
 * What a click on a notification opens: its message and the inbox split it belongs to, if any; an event; a task in
 * Tasks, or Today without an id.
 */
export const Opening = v.variant('type', [
  v.object({ type: v.literal('open'), id: v.string(), accountId: v.optional(v.string()), messageId: v.optional(v.nullable(v.string())), split: v.optional(v.string()) }),
  v.object({ type: v.literal('task'), id: v.optional(v.string()) }),
  v.object({ type: v.literal('event'), id: v.string(), start: v.string() }),
])
export type Opening = v.InferOutput<typeof Opening>

/**
 * Every event the server sends to the windows on /api/events. Senders are checked against it (`npm run typecheck`);
 * the window reads it in ui/src/app/useServerEvents.ts. `Draft` is the draft a draft window hands over to send.
 */
export const ServerEvent = v.variant('type', [
  v.object({ type: v.literal('link-safety') }),
  v.object({ type: v.literal('mail'), accountId: v.string() }),
  // A notification was clicked.
  ...Opening.options,
  // A notification for a browser's tab to show, where no app shows it. `id`: it replaces the one shown with that id; `silent`: it makes no
  // sound; `onScreen`: its mail is in the list the tab shows, so a tab in front leaves it out; `opens`: what a click on it opens.
  v.object({ type: v.literal('notification'), id: v.optional(v.string()), title: v.string(), body: v.string(), silent: v.boolean(), onScreen: v.optional(v.boolean()), opens: v.optional(Opening) }),
  v.object({ type: v.literal('scheduled') }),
  v.object({ type: v.literal('outbox') }),
  // An account began downloading folders it holds no whole copy of, or has them all.
  v.object({ type: v.literal('downloading') }),
  // An account's folders were created, renamed, deleted or recolored, here or in another window.
  v.object({ type: v.literal('folders'), accountId: v.string() }),
  // An account changed on its own, e.g. a shared mailbox after sending from it was refused.
  v.object({ type: v.literal('accounts') }),
  // Settings changed, here or in another window.
  v.object({ type: v.literal('settings') }),
  // `alert`: also sounds with the window in the background; `booking`: a booking was made or cancelled on the Dispatch server.
  v.object({ type: v.literal('notice'), text: v.string(), alert: v.optional(v.boolean()), booking: v.optional(v.boolean()) }),
  // The Dispatch server's state changed (it answered or failed); bookings may have come or gone.
  v.object({ type: v.literal('server') }),
  v.object({ type: v.literal('update'), update: Updates }),
  // `renamed`: maps the temporary IDs of events created locally to the IDs their server assigned.
  v.object({ type: v.literal('calendar'), renamed: v.optional(v.record(v.string(), v.string())) }),
  v.object({ type: v.literal('address-books') }),
  // A person was blocked, unblocked, saved to contacts or grouped, or the server refused one of these.
  v.object({ type: v.literal('people') }),
  // `renamed`: maps the temporary IDs of tasks created locally to the IDs their server assigned.
  v.object({ type: v.literal('tasks'), renamed: v.optional(v.record(v.string(), v.string())) }),
  // From a draft window: the draft to send now or at `at`, and that it closed with the draft saved in Drafts.
  v.object({ type: v.literal('send'), draft: Draft, at: v.optional(v.string()) }),
  v.object({ type: v.literal('drafts') }),
  // Locally kept drafts changed: one was moved to Drafts, or failed to.
  v.object({ type: v.literal('kept') }),
  // From the desktop app: a mailto:, dispatch: or webcal: link opened, iCalendar, vCard or .eml files opened (their content in base64), a reply typed into a
  // notification, a menu bar command.
  v.object({ type: v.literal('mailto'), url: v.string() }),
  v.object({ type: v.literal('link'), url: v.string() }),
  v.object({ type: v.literal('files'), files: v.array(v.object({ name: v.string(), content: v.string() })) }),
  v.object({ type: v.literal('reply'), item: v.required(Item), text: v.string() }),
  v.object({ type: v.literal('command'), id: v.string() }),
  // Demo only: a window opened or closed in the filmed page (tools/demo/helpers.js).
  v.object({ type: v.literal('demo-window'), id: v.string(), open: v.boolean(), main: v.optional(v.boolean()), link: v.optional(v.string()) }),
  // A notification shown in a demo's page instead of the system's (DISPATCH_NOTIFY=page), or taken back (`gone`).
  v.object({ type: v.literal('demo-notification'), id: v.string(), gone: v.optional(v.literal(true)), title: v.optional(v.string()), subtitle: v.optional(v.string()), body: v.optional(v.string()), icon: v.optional(v.string()), actions: v.optional(v.array(v.string())) }),
])
export type ServerEvent = v.InferOutput<typeof ServerEvent>

/** Events sent to a draft window. */
export type WindowEvent = { type: 'close' }

export type Broadcast = (event: ServerEvent) => void
/** Sends to one main window: `to` if given, else the one open longest. Waits if it isn't listening yet. */
export type Tell = (event: ServerEvent, to?: string) => void
/** The senders startServer is given. */
export type Senders = { broadcast: Broadcast; tell: Tell; toWindow: (id: string, event: WindowEvent) => void }
