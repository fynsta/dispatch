// Later's routes (server/routes/later.js): snoozing, sending later and reminders of no reply.
import type { Draft } from './compose.js'
import type { Conversation, Moved, Restored } from './mail.js'
import type { App as AppOf } from './routes.js'

/** What waits: snoozed conversations, by the messages in their Snoozed folder, and mail to send later. */
export type Scheduled = {
  /** `here`: snoozed for the user alone, where others read the same mail, so not moved. */
  snoozed: { id: string; at: string; accountId: string; folder: string; messages: { uid?: number | null; messageId: string | null }[]; here?: true }[]
  /**
   * `error` says why a message due already has not gone yet; it is tried again each minute. `soon`: sent while its
   * server could not be reached, it goes as soon as the server answers.
   */
  sends: { id: string; at: string; accountId: string; to: string; subject: string; error: string | null; soon?: boolean }[]
}
/** A sent message that comes back to the inbox at `at` unless someone answers it. */
export type Reminder = { id: string; at: string; accountId: string; to: string; subject: string }

export type Routes = {
  'GET /api/scheduled': { answer: Scheduled }
  'GET /api/reminders': { answer: Reminder[] }
  // `at` an ISO instant; answers like /api/move.
  'POST /api/snooze': { body: { threads: Conversation[]; at: string }; answer: { undo: Moved[] } }
  // `draft` as /api/send takes it; its copy in Drafts goes.
  'POST /api/schedule': { body: { draft: Draft; at: string }; answer: { id: string } }
  // The message taken off, as a draft to write on; refused once it has gone.
  'POST /api/unschedule': { body: { id: string }; answer: Draft }
  'POST /api/restore': { body: { moves: Moved[] }; answer: { restored: Restored[] } }
  'POST /api/unremind': { body: { id: string }; answer: {} }
}
export type App = AppOf<Routes>
