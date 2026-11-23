// Tasks' routes (server/routes/tasks.ts): lists and tasks, their files and reminders.
import type { Account } from './accounts.js'
import type { App as AppOf, Elsewhere } from './routes.js'

/**
 * A task list (TASKS.md): an account's (on its CalDAV server, in Google Tasks or in Microsoft To Do; `source` is the
 * account's ID), Apple's Reminders on a Mac (`source` 'reminders'), or the list on this Mac (`source` 'local'). `color`
 * is the server's or Reminders' color, if it gives one.
 */
export type TaskList = {
  id: string
  source: string
  /** Where its tasks come from. */
  kind: 'local' | 'caldav' | 'google' | 'microsoft' | 'reminders'
  name: string
  color: string | null
  writable: boolean
  /** Hidden from the views (in Dispatch only). */
  hidden: boolean
  /** What it supports beyond title, notes and done: a time on a task's day, important, steps, a reminder, repeats, files. */
  keeps: { time: boolean; important: boolean; steps: boolean; reminder: boolean; repeat: boolean; files: boolean }
  error: string | null
  /** Whether changes are queued for it because its server is unreachable. */
  waiting?: boolean
}
/**
 * The conversation a task was made from: its Message-ID and what is known of it (a list on another Mac may know less).
 * `from` is the sender's name as the task shows it, `address` their address, where known.
 */
export type TaskMail = { messageId: string; accountId: string | null; subject: string | null; from: string | null; address?: string | null; date: string | null }
/** A file attached to a task; `taskFileUrl` opens or saves it. `adding` while its list's server doesn't have it yet. */
export type TaskFile = { id: string; name: string; type: string; size: number; adding?: boolean }
/**
 * A task. `due`: a day (YYYY-MM-DD) or ISO instant, or null; `done`: when it was done, or null; `remind`: an instant;
 * `repeat`: an RRULE of FREQ and INTERVAL whose next occurrence is created when it is done; `parent`: the ID of the task
 * it is a step of. `position`: its place in the user's order, lower first; null if never ordered (it follows the ordered
 * ones, in creation order).
 */
export type Task = { id: string; list: string; title: string; notes: string; due: string | null; remind: string | null; repeat: string | null; important: boolean; done: string | null; parent: string | null; created: string; position?: number | null; attachments: TaskFile[]; mail: TaskMail | null }
/** The fields a task can be created or changed with; `list` on a change moves it there. */
export type TaskFields = Partial<Pick<Task, 'title' | 'notes' | 'due' | 'remind' | 'repeat' | 'important' | 'parent'>> & { done?: boolean; list?: string }
/** A file for a task, its bytes in base64. */
export type TaskUpload = { filename: string; contentType: string; content: string }
/** A deleted task with its files, which restoring takes back; its steps follow it. */
export type GoneTask = Task & { files?: TaskUpload[] }
/** The fields a list on this Mac can be changed with; a list elsewhere only takes `hidden`. */
export type ListFields = { name?: string; color?: string | null; hidden?: boolean }

export type Routes = {
  // `reminders`: whether Apple's Reminders can be shown here (a Mac) and whether they are.
  'GET /api/tasks': { answer: { lists: TaskList[]; tasks: Task[]; reminders: { here: boolean; shown: boolean } } }
  // Refused with `privacy` set when macOS doesn't let Dispatch see them.
  'POST /api/tasks/reminders': { answer: { lists: TaskList[] } }
  'DELETE /api/tasks/reminders': { answer: { lists: TaskList[] } }
  'POST /api/tasks/reminders/privacy': { answer: {} }
  'POST /api/tasks': { body: TaskFields & { mail?: TaskMail }; answer: Task }
  // `next`: the task made in its place when a repeating one is done.
  'PATCH /api/tasks/:id': { body: TaskFields; answer: Task & { next?: string } }
  'POST /api/tasks/:id/files': { body: TaskUpload; answer: Task }
  'DELETE /api/tasks/:id/files/:file': { answer: Task }
  'GET /api/tasks/files/:file': { answer: Elsewhere }
  'DELETE /api/tasks/:id': { answer: { gone: GoneTask[] } }
  'POST /api/tasks/restore': { body: { gone: GoneTask[] }; answer: Task }
  'POST /api/accounts/:id/tasks': { answer: Account }
  'DELETE /api/accounts/:id/tasks': { answer: Account }
  'PATCH /api/tasks/lists/:id': { body: ListFields; answer: TaskList | null }
  'POST /api/tasks/lists': { body: ListFields; answer: TaskList }
  // `deleted`: how many tasks were deleted with it.
  'DELETE /api/tasks/lists/:id': { answer: { deleted: number } }
  'POST /api/tasks/order': { body: { ids: string[] }; answer: {} }
  'POST /api/tasks/refresh': { answer: { changed: boolean } }
}
export type App = AppOf<Routes>
