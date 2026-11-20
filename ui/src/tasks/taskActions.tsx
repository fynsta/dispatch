import { useState } from 'react'
import { call } from '../api'
import { repeatText } from '../calendar/repeat'
import { RepeatPicker } from '../calendar/RepeatPicker'
import { t, tn } from '../i18n'
import { dueDay, dueText, lastList, listFor, listName, rememberList, withOrder } from './tasks'
import { QuickTask } from './QuickTask'
import { DuePicker, RemindPicker } from './TaskPickers'
import type { Account } from '../../../server/api/accounts.js'
import type { Task, TaskFields, TaskFile, TaskList, TaskMail } from '../../../server/api/tasks.js'
import { readFile } from '../files'
import { dayKey, startOfDay } from '../../../server/text/dates.ts'
import { tooLong } from '../../../server/tasks/limits.ts'
import { keptDue } from '../../../server/tasks/due.ts'

export type TaskData = { lists: TaskList[]; tasks: Task[] }

/** Prefill for a new task: typed text, the source conversation, the list, what ⌘↵ also does (`andDone`), and, from a link, the due date (unless the text sets one) and notes. */
export type NewTask = { text?: string; mail?: TaskMail; list?: string; andDone?: { label: string; run: () => void }; due?: string | null; notes?: string }

export type TaskActions = {
  /** Opens the quick-entry line. */
  create: (from?: NewTask) => void
  change: (task: Task, patch: TaskFields) => Promise<Task | null>
  /** Marks tasks done, or not done when all are already done. */
  toggleDone: (tasks: Task | Task[]) => void
  remove: (tasks: Task | Task[]) => void
  /** Stars tasks, or removes their stars. */
  star: (tasks: Task[], on: boolean) => void
  /** Sets the due date immediately, without the picker. */
  setDue: (tasks: Task[], due: string | null) => void
  /** Opens the due-date picker. */
  pickDue: (tasks: Task | Task[]) => void
  /** Opens the reminder picker. */
  pickRemind: (task: Task) => void
  /** Opens the repeat picker. */
  pickRepeat: (task: Task) => void
  /** Creates a step from the task's page. */
  addStep: (task: Task, title: string) => Promise<void>
  /** Adds or removes a file on a task's page. */
  attach: (task: Task, files: File[]) => Promise<void>
  detach: (task: Task, file: TaskFile) => Promise<void>
  /** Creates a task immediately, in the list of the account `mail` came from or else the last used list (used for suggestions). */
  make: (fields: TaskFields, mail?: TaskMail) => Promise<Task>
  /** Reorders `ids` among themselves (see `reordered` in tasks.ts); Z undoes it. */
  order: (ids: string[], undoable?: boolean) => Promise<void>
  /** Opens the list picker, where the app offers it. */
  pickList?: (tasks: Task[]) => void
  /** Opens the conversation a task came from, where the app offers it. */
  openMail?: (mail: TaskMail) => void
}

/**
 * Task operations, applied optimistically on screen and then confirmed by the server, plus the quick-entry line and
 * pickers they open. `remember` registers the undo (Z) action; `onShow` shows a task in the view (Tab in the line).
 */
export function useTaskActions({
  data,
  setData,
  reload,
  accounts,
  notify,
  remember,
  onShow,
}: {
  data: TaskData | null
  setData: (change: (data: TaskData) => TaskData) => void
  reload: () => void
  accounts: Account[]
  notify: (text: string, undo?: boolean) => void
  remember: (run: () => Promise<void> | void) => void
  onShow: (id: string) => void
}) {
  const [making, setMaking] = useState<NewTask | null>(null)
  const [dating, setDating] = useState<Task[] | null>(null)
  const [reminding, setReminding] = useState<Task | null>(null)
  const [repeating, setRepeating] = useState<Task | null>(null)
  const lists = data?.lists ?? []

  const put = (task: Task) => setData((d) => ({ ...d, tasks: d.tasks.some((t) => t.id === task.id) ? d.tasks.map((t) => (t.id === task.id ? task : t)) : [...d.tasks, task] }))
  const failed = (e: unknown) => (notify((e as Error).message), reload())

  async function make(list: string, fields: TaskFields, mail?: TaskMail) {
    const made = await call('POST /api/tasks', { list, ...fields, mail })
    rememberList(made.list)
    put(made)
    remember(() => call('DELETE /api/tasks/:id', { id: made.id }).then(reload))
    return made
  }

  async function change(task: Task, patch: TaskFields) {
    const { list: to, done, ...fields } = patch
    const refused = tooLong(lists.find((l) => l.id === (to ?? task.list))?.kind ?? null, fields)
    if (refused) return (notify(t(refused.text, refused.values)), null)
    // Optimistic update, except for a list move, which the server performs.
    if (!to) put({ ...task, ...fields, ...(done !== undefined && { done: done ? (task.done ?? new Date().toISOString()) : null }) })
    try {
      const changed = await call('PATCH /api/tasks/:id', { id: task.id }, patch)
      if (to) setData((d) => ({ ...d, tasks: [...d.tasks.filter((t) => t.id !== task.id && t.parent !== task.id), changed] }))
      else put(changed)
      if (to) reload()
      return changed
    } catch (e) {
      failed(e)
      return null
    }
  }

  async function toggleDone(given: Task | Task[]) {
    const all = [given].flat()
    const done = !all.every((task) => task.done)
    const tasks = all.filter((task) => Boolean(task.done) !== done)
    const changed = (await Promise.all(tasks.map((task) => change(task, { done })))).filter((c): c is Task => Boolean(c))
    if (!changed.length) return
    // Completing a repeating task creates its next occurrence; undo (Z) deletes that and restores the repeat on this one.
    const nextIds = changed.map((c) => (c as Task & { next?: string }).next)
    remember(async () => {
      await Promise.all(
        changed.map(async (c, i) => {
          if (nextIds[i]) await call('DELETE /api/tasks/:id', { id: nextIds[i]! })
          await change(c, { done: !done, ...(nextIds[i] && { repeat: tasks[i].repeat }) })
        }),
      )
      if (nextIds.some(Boolean)) reload()
    })
    if (nextIds.some(Boolean)) reload()
    const title = tasks[0].title
    if (tasks.length > 1) notify(done ? tn(tasks.length, '{n} task done', '{n} tasks done') : tn(tasks.length, '{n} task not done', '{n} tasks not done'), true)
    else notify(done ? (nextIds[0] ? t('Done: {title}, the next one is made', { title }) : t('Done: {title}', { title })) : t('Not done: {title}', { title }), true)
  }

  async function remove(given: Task | Task[]) {
    const tasks = [given].flat()
    const ids = new Set(tasks.map((task) => task.id))
    setData((d) => ({ ...d, tasks: d.tasks.filter((t) => !ids.has(t.id) && !ids.has(t.parent ?? '')) }))
    try {
      // Skip steps whose parent task is deleted too; they go with it.
      const gone = (await Promise.all(tasks.filter((task) => !ids.has(task.parent ?? '')).map((task) => call('DELETE /api/tasks/:id', { id: task.id })))).flatMap((r) => r.gone)
      remember(() => call('POST /api/tasks/restore', { gone }).then(reload))
      notify(tasks.length > 1 ? tn(tasks.length, 'Deleted {n} task', 'Deleted {n} tasks') : t('Deleted {title}', { title: tasks[0].title }), true)
    } catch (e) {
      failed(e)
    }
  }

  async function star(tasks: Task[], on: boolean) {
    const changing = tasks.filter((task) => task.important !== on)
    const changed = (await Promise.all(changing.map((task) => change(task, { important: on })))).filter((c): c is Task => Boolean(c))
    if (changed.length) remember(() => void Promise.all(changed.map((c) => change(c, { important: !on }))))
  }

  async function setDue(tasks: Task[], due: string | null) {
    const changed = await Promise.all(tasks.map((task) => change(task, { due })))
    remember(() => void Promise.all(changed.map((c, i) => c && change(c, { due: tasks[i].due }))))
    const when = due ? dueText(due, new Date(), { full: true, inSentence: true }) : null
    notify(tasks.length > 1 ? (when ? tn(tasks.length, '{n} task due {when}', '{n} tasks due {when}', { when }) : tn(tasks.length, '{n} task without a day', '{n} tasks without a day')) : when ? t('Due {when}', { when }) : t('No day'), true)
  }

  async function addStep(task: Task, title: string) {
    try {
      put(await call('POST /api/tasks', { list: task.list, title, parent: task.id }))
    } catch (e) {
      failed(e)
    }
  }

  async function attach(task: Task, files: File[]) {
    try {
      for (const file of files) put(await call('POST /api/tasks/:id/files', { id: task.id }, await readFile(file)))
      notify(tn(files.length, 'Added {n} file to {title}', 'Added {n} files to {title}', { title: task.title }))
    } catch (e) {
      failed(e)
    }
  }

  async function detach(task: Task, file: TaskFile) {
    put({ ...task, attachments: task.attachments.filter((f) => f.id !== file.id) })
    try {
      put(await call('DELETE /api/tasks/:id/files/:file', { id: task.id, file: file.id }))
    } catch (e) {
      failed(e)
    }
  }

  async function order(ids: string[], undoable = true) {
    // Undo (Z) restores the previous order.
    const places = new Map(withOrder(data?.tasks ?? [], []).map((t) => [t.id, t.position!]))
    const back = ids.toSorted((a, b) => places.get(a)! - places.get(b)!)
    setData((d) => ({ ...d, tasks: withOrder(d.tasks, ids) }))
    try {
      await call('POST /api/tasks/order', { ids })
      if (undoable) remember(() => order(back, false))
    } catch (e) {
      failed(e)
    }
  }

  /** Creates a task immediately, in the mail account's own list or else the last used; keeps a time on its day where the list supports one. */
  async function makeNow(fields: TaskFields, mail?: TaskMail) {
    const list = listFor(lists, { accountId: mail?.accountId, last: lastList() })
    if (!list) throw new Error(t('There is no list to make it in.'))
    const due = fields.due ? keptDue(fields.due, list.keeps.time) : fields.due
    const made = await make(list.id, { ...fields, due }, mail)
    notify(t('Made {title} in {list}', { title: made.title, list: listName(list, accounts) }), true)
    return made
  }

  const actions: TaskActions = {
    create: (from = {}) => setMaking(from),
    change,
    toggleDone,
    remove,
    star,
    setDue,
    pickDue: (tasks) => setDating([tasks].flat()),
    pickRemind: setReminding,
    pickRepeat: setRepeating,
    addStep,
    attach,
    detach,
    make: makeNow,
    order,
  }

  const element = (
    <>
      {making && (
        <QuickTask
          lists={lists}
          accounts={accounts}
          from={making}
          onMake={async (list, fields, then) => {
            const made = await make(list, fields, making.mail)
            notify(made.due ? t('Made {title}, due {when}', { title: made.title, when: dueText(made.due, new Date(), { full: true, inSentence: true }) }) : t('Made {title}', { title: made.title }), true)
            if (then === 'done') making.andDone?.run()
            if (then === 'show') onShow(made.id)
          }}
          onClose={() => setMaking(null)}
        />
      )}
      {dating && <DuePicker tasks={dating} onPick={(due) => setDue(dating, due)} onClose={() => setDating(null)} />}
      {reminding && (
        <RemindPicker
          task={reminding}
          onPick={(remind) => {
            change(reminding, { remind }).then((changed) => changed && remember(() => void change(changed, { remind: reminding.remind })))
            notify(remind ? t('Reminds {when}', { when: dueText(remind, new Date(), { full: true, inSentence: true }) }) : t('No reminder'), true)
          }}
          onClose={() => setReminding(null)}
        />
      )}
      {repeating && (
        <RepeatPicker
          title={repeating.title}
          start={dueDay(repeating) ?? startOfDay(new Date())}
          rule={repeating.repeat}
          onPick={(repeat) => {
            change(repeating, { repeat, ...(repeat && !repeating.due && { due: dayKey(new Date()) }) }).then((changed) => changed && remember(() => void change(changed, { repeat: repeating.repeat })))
            notify(repeat ? t('Repeats: {how}', { how: repeatText(repeat) }) : t('Repeats no more'), true)
          }}
          onClose={() => setRepeating(null)}
        />
      )}
    </>
  )
  return { actions, element, open: Boolean(making || dating || reminding || repeating) }
}
