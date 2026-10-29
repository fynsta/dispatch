// Tasks' routes (server/routes/tasks.js): the lists and their tasks, their files and reminders.
import type { Account } from './accounts.js'
import type { App as AppOf, Elsewhere } from './routes.js'

/**
 * A list of tasks (see TASKS.md): an account's, on its CalDAV server, in Google Tasks or in Microsoft To Do, whose `source`
 * is the account's ID; one of Apple's Reminders, on a Mac, whose `source` is 'reminders'; or the one on this Mac, whose
 * `source` is 'local'. `color` is the server's, or Reminders', if it gives one.
 */
export type TaskList = {
  id: string
  source: string
  /** Where its tasks come from. */
  kind: 'local' | 'caldav' | 'google' | 'microsoft' | 'reminders'
  name: string
  color: string | null
  writable: boolean
  /** Left out of the views, in Dispatch alone. */
  hidden: boolean
  /** What it keeps beside a title, notes and a tick: a time on a task's day, whether it is important, steps, a reminder, repeats, and files. */
  keeps: { time: boolean; important: boolean; steps: boolean; reminder: boolean; repeat: boolean; files: boolean }
  error: string | null
  /** Whether changes wait to go to it, as its server can't be reached. */
  waiting?: boolean
}
/** The conversation a task was made from: its Message-ID, and what is known of it, which a list on another Mac may not say. */
/** `from` is the sender's name as the task shows it, `address` theirs, where known. */
export type TaskMail = { messageId: string; accountId: string | null; subject: string | null; from: string | null; address?: string | null; date: string | null }
/** A file kept with a task; `taskFileUrl` opens or saves it. `adding` while its list's server doesn't have it yet. */
export type TaskFile = { id: string; name: string; type: string; size: number; adding?: boolean }
/**
 * A task: `due` a day (YYYY-MM-DD) or an ISO instant, or null; `done` when it was done, or null; `remind` an instant;
 * `repeat` an RRULE of FREQ and INTERVAL, whose next is made once it is done; `parent` the ID of the task it is a step of.
 * `position` is its place in the order the user gave, lower first; null for one never put in order, which comes after, as made.
 */
export type Task = { id: string; list: string; title: string; notes: string; due: string | null; remind: string | null; repeat: string | null; important: boolean; done: string | null; parent: string | null; created: string; position?: number | null; attachments: TaskFile[]; mail: TaskMail | null }
/** What a task can be given: its fields, and for a change `list`, to move it there. */
export type TaskFields = Partial<Pick<Task, 'title' | 'notes' | 'due' | 'remind' | 'repeat' | 'important' | 'parent'>> & { done?: boolean; list?: string }
/** A file given to a task: its bytes in base64. */
export type TaskUpload = { filename: string; contentType: string; content: string }
/** A task deleted, with its files, as restoring it takes it back; its steps come after it. */
export type GoneTask = Task & { files?: TaskUpload[] }
/** What a list on this Mac can be given; one elsewhere only `hidden`. */
export type ListFields = { name?: string; color?: string | null; hidden?: boolean }

export type Routes = {
  // `reminders`: whether Apple's Reminders can be shown here, on a Mac, and whether they are.
  'GET /api/tasks': { answer: { lists: TaskList[]; tasks: Task[]; reminders: { here: boolean; shown: boolean } } }
  // Refused with `privacy` where macOS doesn't let Dispatch see them.
  'POST /api/tasks/reminders': { answer: { lists: TaskList[] } }
  'DELETE /api/tasks/reminders': { answer: { lists: TaskList[] } }
  'POST /api/tasks/reminders/privacy': { answer: {} }
  'POST /api/tasks': { body: TaskFields & { mail?: TaskMail }; answer: Task }
  'PATCH /api/tasks/:id': { body: TaskFields; answer: Task }
  'POST /api/tasks/:id/files': { body: TaskUpload; answer: Task }
  'DELETE /api/tasks/:id/files/:file': { answer: Task }
  'GET /api/tasks/files/:file': { answer: Elsewhere }
  'DELETE /api/tasks/:id': { answer: { gone: GoneTask[] } }
  'POST /api/tasks/restore': { body: { gone: GoneTask[] }; answer: Task }
  'POST /api/accounts/:id/tasks': { answer: Account }
  'DELETE /api/accounts/:id/tasks': { answer: Account }
  'PATCH /api/tasks/lists/:id': { body: ListFields; answer: TaskList | null }
  'POST /api/tasks/lists': { body: ListFields; answer: TaskList }
  // `deleted`: how many tasks went with it.
  'DELETE /api/tasks/lists/:id': { answer: { deleted: number } }
  'POST /api/tasks/order': { body: { ids: string[] }; answer: {} }
  'POST /api/tasks/refresh': { answer: { changed: boolean } }
}
export type App = AppOf<Routes>
