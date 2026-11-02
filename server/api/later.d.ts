// Later's routes (server/routes/later.ts): snoozing, sending later and no-reply reminders.
import type { Draft } from './compose.js'
import type { Conversation, Moved, Restored } from './mail.js'
import type { App as AppOf } from './routes.js'

/** What is pending: snoozed conversations (by the messages in their Snoozed folder) and mail to send later. */
export type Scheduled = {
  /** `here`: snoozed for the user only (others read the same mail), so not moved. */
  snoozed: { id: string; at: string; accountId: string; folder: string; messages: { uid?: number | null; messageId: string | null }[]; here?: true }[]
  /**
   * `error` explains why a message that is due hasn't gone yet; it is retried every minute. `soon`: sent while its
   * server was unreachable; it goes as soon as the server answers.
   */
  sends: { id: string; at: string; accountId: string; to: string; subject: string; error: string | null; soon?: boolean }[]
}
/** A sent message that returns to the inbox at `at` unless someone answers it. */
export type Reminder = { id: string; at: string; accountId: string; to: string; subject: string }

export type Routes = {
  'GET /api/scheduled': { answer: Scheduled }
  'GET /api/reminders': { answer: Reminder[] }
  // `at` is an ISO instant; the answer is like /api/move's.
  'POST /api/snooze': { body: { threads: Conversation[]; at: string }; answer: { undo: Moved[] } }
  // `draft` is in the shape /api/send takes; its copy in Drafts is deleted.
  'POST /api/schedule': { body: { draft: Draft; at: string }; answer: { id: string } }
  // Removes the message from the schedule and returns it as a draft to edit; refused once it has been sent.
  'POST /api/unschedule': { body: { id: string }; answer: Draft }
  'POST /api/restore': { body: { moves: Moved[] }; answer: { restored: Restored[] } }
  'POST /api/unremind': { body: { id: string }; answer: {} }
}
export type App = AppOf<Routes>
