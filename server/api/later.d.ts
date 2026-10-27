// Later's routes (server/routes/later.js): snoozing, sending later and reminders of no reply.
import type { App as AppOf } from './routes.js'

/** What waits: snoozed conversations, by the messages in their Snoozed folder, and mail to send later. */
export type Scheduled = {
  snoozed: { id: string; at: string; accountId: string; folder: string; messages: { uid?: number; messageId: string | null }[] }[]
  /**
   * `error` says why a message due already has not gone yet; it is tried again each minute. `soon`: sent while its
   * server could not be reached, it goes as soon as the server answers.
   */
  sends: { id: string; at: string; accountId: string; to: string; subject: string; error: string | null; soon?: boolean }[]
}
/** A sent message that comes back to the inbox at `at` unless someone answers it. */
export type Reminder = { id: string; at: string; accountId: string; to: string; subject: string }

export type Routes = {}
export type App = AppOf<Routes>
