// Later's routes (server/routes/later.ts): snoozing, sending later and no-reply reminders.
import * as v from 'valibot'
import { Draft } from './compose.ts'
import { nothing, type Contracts } from './contract.ts'
import { Conversation, Moved, Restored } from './mail.ts'

/** What is pending: snoozed conversations (by the messages in their Snoozed folder) and mail to send later. */
export const Scheduled = v.object({
  /** `here`: snoozed for the user only (others read the same mail), so not moved. */
  snoozed: v.array(
    v.object({
      id: v.string(),
      at: v.string(),
      accountId: v.string(),
      folder: v.string(),
      messages: v.array(v.object({ uid: v.optional(v.nullable(v.number())), messageId: v.nullable(v.string()) })),
      here: v.optional(v.literal(true)),
    }),
  ),
  /**
   * `error` explains why a message that is due hasn't gone yet; it is retried every minute. `soon`: sent while its
   * server was unreachable; it goes as soon as the server answers.
   */
  sends: v.array(v.object({ id: v.string(), at: v.string(), accountId: v.string(), to: v.string(), subject: v.string(), error: v.nullable(v.string()), soon: v.optional(v.boolean()) })),
})
export type Scheduled = v.InferOutput<typeof Scheduled>
/** A sent message that returns to the inbox at `at` unless someone answers it. */
export const Reminder = v.object({ id: v.string(), at: v.string(), accountId: v.string(), to: v.string(), subject: v.string() })
export type Reminder = v.InferOutput<typeof Reminder>

export const routes = {
  'GET /api/scheduled': { answer: Scheduled },
  'GET /api/reminders': { answer: v.array(Reminder) },
  // `at` is an ISO instant; the answer is like /api/move's.
  'POST /api/snooze': { body: v.object({ threads: v.array(Conversation), at: v.string() }), answer: v.object({ undo: v.array(Moved) }) },
  // `draft` is in the shape /api/send takes; its copy in Drafts is deleted.
  'POST /api/schedule': { body: v.object({ draft: Draft, at: v.string() }), answer: v.object({ id: v.string() }) },
  // Removes the message from the schedule and returns it as a draft to edit; refused once it has been sent.
  'POST /api/unschedule': { body: v.object({ id: v.string() }), answer: Draft },
  'POST /api/restore': { body: v.object({ moves: v.array(Moved) }), answer: v.object({ restored: v.array(Restored) }) },
  'POST /api/unremind': { body: v.object({ id: v.string() }), answer: nothing },
} satisfies Contracts
