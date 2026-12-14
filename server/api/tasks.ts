// Tasks' routes (server/routes/tasks.ts): lists and tasks, their files and reminders.
import * as v from 'valibot'
import { dueDay, dueDayKey, timed } from '../tasks/due.ts'
import { dayKey, msOf, startOfDay } from '../text/dates.ts'
import { Account } from './accounts.ts'
import { elsewhere, holding, made, nothing, type Contracts } from './contract.ts'

/**
 * A task list (TASKS.md): an account's (on its CalDAV server, in Google Tasks or in Microsoft To Do; `source` is the
 * account's ID), Apple's Reminders on a Mac (`source` 'reminders'), or the list on this Mac (`source` 'local'). `color`
 * is the server's or Reminders' color, if it gives one.
 */
const TaskListFields = v.object({
  id: v.string(),
  source: v.string(),
  /** Where its tasks come from. */
  kind: v.picklist(['local', 'caldav', 'google', 'microsoft', 'reminders']),
  name: v.string(),
  color: v.nullable(v.string()),
  writable: v.boolean(),
  /** Hidden from the views (in Dispatch only). */
  hidden: v.boolean(),
  /** What it supports beyond title, notes and done: a time on a task's day, important, steps, a reminder, repeats, files. */
  keeps: v.object({ time: v.boolean(), important: v.boolean(), steps: v.boolean(), reminder: v.boolean(), repeat: v.boolean(), files: v.boolean() }),
  error: v.nullable(v.string()),
  /** Whether changes are queued for it because its server is unreachable. */
  waiting: v.optional(v.boolean()),
})
export type TaskListFields = v.InferOutput<typeof TaskListFields>

export class TaskList extends holding(TaskListFields) {
  static schema = made(TaskListFields, TaskList)

  isLocal() {
    return this.source === 'local'
  }

  isReminders() {
    return this.kind === 'reminders'
  }

  isDefault() {
    return this.isLocal() && this.id === 'local' && this.name === 'Tasks'
  }

  canMoveInto(tasks: Task[]) {
    return this.writable && !this.hidden && tasks.length > 0 && tasks.every((task) => !task.isStep()) && tasks.some((task) => task.list !== this.id)
  }
}

/**
 * The conversation a task was made from: its Message-ID and what is known of it (a list on another Mac may know less).
 * `from` is the sender's name as the task shows it, `address` their address, where known.
 */
export const TaskMail = v.object({ messageId: v.string(), accountId: v.nullable(v.string()), subject: v.nullable(v.string()), from: v.nullable(v.string()), address: v.optional(v.nullable(v.string())), date: v.nullable(v.string()) })
export type TaskMail = v.InferOutput<typeof TaskMail>

/** A file attached to a task; `taskFileUrl` opens or saves it. `adding` while its list's server doesn't have it yet. */
export const TaskFile = v.object({ id: v.string(), name: v.string(), type: v.string(), size: v.number(), adding: v.optional(v.boolean()) })
export type TaskFile = v.InferOutput<typeof TaskFile>

/**
 * A task. `due`: a day (YYYY-MM-DD) or ISO instant, or null; `done`: when it was done, or null; `remind`: an instant;
 * `repeat`: an RRULE of FREQ and INTERVAL whose next occurrence is created when it is done; `parent`: the ID of the task
 * it is a step of. `position`: its place in the user's order, lower first; null if never ordered (it follows the ordered
 * ones, in creation order). `next`: on the answer to ticking off a repeating task, the task made in its place.
 */
const TaskFields = v.object({
  id: v.string(),
  list: v.string(),
  title: v.string(),
  notes: v.string(),
  due: v.nullable(v.string()),
  remind: v.nullable(v.string()),
  repeat: v.nullable(v.string()),
  important: v.boolean(),
  done: v.nullable(v.string()),
  parent: v.nullable(v.string()),
  created: v.string(),
  position: v.optional(v.nullable(v.number())),
  attachments: v.array(TaskFile),
  mail: v.nullable(TaskMail),
  next: v.optional(v.string()),
})
export type TaskFields = v.InferOutput<typeof TaskFields>

export class Task extends holding(TaskFields) {
  static schema = made(TaskFields, Task)

  static byOrder = (a: Task, b: Task) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.created.localeCompare(b.created)

  static byDue = (a: Task, b: Task) => {
    if (!a.due || !b.due) return Number(!a.due) - Number(!b.due) || Task.byOrder(a, b)
    return a.dueDay()!.getTime() - b.dueDay()!.getTime() || Number(b.isTimed()) - Number(a.isTimed()) || msOf(a.due) - msOf(b.due) || Task.byOrder(a, b)
  }

  static dueBy = (tasks: Task[], now: Date) => tasks.filter((task) => task.isDueBy(dayKey(now)))

  static oldestDoneFirst = (a: Task, b: Task) => a.done!.localeCompare(b.done!)

  static newestDoneFirst = (a: Task, b: Task) => Task.oldestDoneFirst(b, a)

  isTimed() {
    return timed(this.due)
  }

  isStep() {
    return this.parent !== null
  }

  dueDay() {
    return dueDay(this.due)
  }

  dueSlot() {
    return !this.due ? '' : this.isTimed() ? this.due : dueDayKey(this.due)
  }

  isLate(now = new Date()) {
    if (!this.due || this.done) return false
    return this.isTimed() ? msOf(this.due) < now.getTime() : this.dueDay()! < startOfDay(now)
  }

  isDueBy(day: string) {
    return !this.done && !this.isStep() && this.due !== null && dueDayKey(this.due) <= day
  }

  remindAt() {
    return this.remind ?? (this.isTimed() ? this.due : null)
  }

  listIn(lists: TaskList[]) {
    return lists.find((list) => list.id === this.list)
  }

  canHave(lists: TaskList[], what: keyof TaskList['keeps']) {
    return !this.isStep() && this.listIn(lists)?.keeps[what] !== false
  }

  stepsIn(tasks: Task[]) {
    return tasks.filter((task) => task.parent === this.id).sort(Task.byOrder)
  }
}

/** The fields a task can be created or changed with; `list` on a change moves it there. */
export const TaskChange = v.object({ ...v.partial(v.pick(TaskFields, ['title', 'notes', 'due', 'remind', 'repeat', 'important', 'parent'])).entries, done: v.optional(v.boolean()), list: v.optional(v.string()) })
export type TaskChange = v.InferOutput<typeof TaskChange>

/** A file for a task, its bytes in base64. */
export const TaskUpload = v.object({ filename: v.string(), contentType: v.string(), content: v.string() })
export type TaskUpload = v.InferOutput<typeof TaskUpload>

/** A deleted task with its files, which restoring takes back; its steps follow it. */
export const GoneTask = v.object({ ...v.omit(TaskFields, ['next']).entries, files: v.optional(v.array(TaskUpload)) })
export type GoneTask = v.InferOutput<typeof GoneTask>

/** The fields a list on this Mac can be changed with; a list elsewhere only takes `hidden`. */
export const TaskListChange = v.object({ name: v.optional(v.string()), color: v.optional(v.nullable(v.string())), hidden: v.optional(v.boolean()) })
export type TaskListChange = v.InferOutput<typeof TaskListChange>

const Lists = v.object({ lists: v.array(TaskList.schema) })

export const routes = {
  // `reminders`: whether Apple's Reminders can be shown here (a Mac) and whether they are.
  'GET /api/tasks': { answer: v.object({ lists: v.array(TaskList.schema), tasks: v.array(Task.schema), reminders: v.object({ here: v.boolean(), shown: v.boolean() }) }) },
  // Refused with `privacy` set when macOS doesn't let Dispatch see them.
  'POST /api/tasks/reminders': { answer: Lists },
  'DELETE /api/tasks/reminders': { answer: Lists },
  'POST /api/tasks/reminders/privacy': { answer: nothing },
  'POST /api/tasks': { body: v.object({ ...TaskChange.entries, mail: v.optional(TaskMail) }), answer: Task.schema },
  // `next`: the task made in its place when a repeating one is done.
  'PATCH /api/tasks/:id': { body: TaskChange, answer: Task.schema },
  'POST /api/tasks/:id/files': { body: TaskUpload, answer: Task.schema },
  'DELETE /api/tasks/:id/files/:file': { answer: Task.schema },
  'GET /api/tasks/files/:file': { answer: elsewhere },
  'DELETE /api/tasks/:id': { answer: v.object({ gone: v.array(GoneTask) }) },
  'POST /api/tasks/restore': { body: v.object({ gone: v.array(GoneTask) }), answer: Task.schema },
  'POST /api/accounts/:id/tasks': { answer: Account },
  'DELETE /api/accounts/:id/tasks': { answer: Account },
  'PATCH /api/tasks/lists/:id': { body: TaskListChange, answer: v.nullable(TaskList.schema) },
  'POST /api/tasks/lists': { body: TaskListChange, answer: TaskList.schema },
  // `deleted`: how many tasks were deleted with it.
  'DELETE /api/tasks/lists/:id': { answer: v.object({ deleted: v.number() }) },
  'POST /api/tasks/order': { body: v.object({ ids: v.array(v.string()) }), answer: nothing },
  'POST /api/tasks/refresh': { answer: v.object({ changed: v.boolean() }) },
} satisfies Contracts
