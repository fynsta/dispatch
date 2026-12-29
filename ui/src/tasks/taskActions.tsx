import { useState } from 'react'
import { call } from '../api'
import { RepeatPicker } from '../calendar/RepeatPicker'
import { t, tn } from '../i18n'
import { dueText, lastList, listFor, listName, rememberList, repeatsOf, repeatStart, withOrder } from './tasks'
import { QuickTask } from './QuickTask'
import { DuePicker, RemindPicker } from './TaskPickers'
import type { Account } from '../../../server/api/accounts.ts'
import type { Task, TaskChange, TaskFile, TaskList, TaskMail } from '../../../server/api/tasks.ts'
import { readFile } from '../files'
import { dayKey } from '../../../server/text/dates.ts'
import { tooLong } from '../../../server/tasks/limits.ts'
import { before, type Undoing } from '../undoing'

export type TaskData = { lists: TaskList[]; tasks: Task[] }

export type NewTask = { text?: string; mail?: TaskMail; list?: string; andDone?: { label: string; run: () => void }; due?: string | null; notes?: string }

export type TaskActions = {
  create: (from?: NewTask) => void
  change: (tasks: Task | Task[], patch: TaskChange) => Promise<boolean>
  toggleDone: (tasks: Task | Task[]) => void
  remove: (tasks: Task | Task[]) => void
  star: (tasks: Task[], on: boolean) => void
  setDue: (tasks: Task[], due: string | null) => void
  pickDue: (tasks: Task | Task[]) => void
  pickRemind: (task: Task) => void
  pickRepeat: (task: Task) => void
  addStep: (task: Task, title: string) => Promise<void>
  attach: (task: Task, files: File[]) => Promise<void>
  detach: (task: Task, file: TaskFile) => Promise<void>
  make: (fields: TaskChange, mail?: TaskMail) => Promise<Task>
  order: (ids: string[]) => Promise<void>
  notify: (text: string) => void
  pickList?: (tasks: Task[]) => void
  openMail?: (mail: TaskMail) => void
}

type Saved = { was: Task; now: Task }

const BARE_STEP = { notes: '', due: null, remind: null, repeat: null, important: false }

function undoOf(was: Task, { done, ...fields }: TaskChange): TaskChange {
  return { ...before(was, fields.parent ? { ...BARE_STEP, ...fields } : fields), ...(done !== undefined && { done: Boolean(was.done) }) }
}

export function useTaskActions({
  data,
  setData,
  reload,
  accounts,
  notify,
  undoable,
  cannotUndo,
  onShow,
}: Undoing & {
  data: TaskData | null
  setData: (change: (data: TaskData) => TaskData) => void
  reload: () => void
  accounts: Account[]
  notify: (text: string, undo?: boolean) => void
  onShow: (id: string) => void
}) {
  const [making, setMaking] = useState<NewTask | null>(null)
  const [dating, setDating] = useState<Task[] | null>(null)
  const [reminding, setReminding] = useState<Task | null>(null)
  const [repeating, setRepeating] = useState<Task | null>(null)
  const lists = data?.lists ?? []

  const put = (task: Task) => setData((d) => ({ ...d, tasks: d.tasks.some((t) => t.id === task.id) ? d.tasks.map((t) => (t.id === task.id ? task : t)) : [...d.tasks, task] }))
  const failed = (e: unknown) => (notify((e as Error).message), reload())
  const reloadingIfRefused = <T,>(change: Promise<T>) =>
    change.catch((e) => {
      reload()
      throw e
    })
  const unmake = (made: Task) => call('DELETE /api/tasks/:id', { id: made.id }).then(reload)

  async function make(list: string, fields: TaskChange, mail?: TaskMail) {
    const made = await undoable(call('POST /api/tasks', { list, ...fields, mail }), unmake)
    rememberList(made.list)
    put(made)
    return made
  }

  async function save(task: Task, patch: TaskChange) {
    const { list: to, done, ...fields } = patch
    const refused = tooLong(lists.find((l) => l.id === (to ?? task.list))?.kind ?? null, fields)
    if (refused) throw new Error(t(refused.text, refused.values))
    const soon = task.with({ ...fields, ...(done !== undefined && { done: done ? (task.done ?? new Date().toISOString()) : null }) })
    if (!to) setData((d) => ({ ...d, tasks: d.tasks.map((t) => (t.id === task.id ? soon : t)) }))
    const saved = await reloadingIfRefused(call('PATCH /api/tasks/:id', { id: task.id }, patch))
    if (saved.id === task.id) put(saved)
    else {
      setData((d) => ({ ...d, tasks: [...d.tasks.filter((t) => t.id !== task.id && t.id !== saved.id && t.parent !== task.id), saved] }))
      reload()
    }
    return saved
  }

  async function saveAll(tasks: Task[], patch: TaskChange) {
    const results = await Promise.allSettled(tasks.map(async (was): Promise<Saved> => ({ was, now: await save(was, patch) })))
    const saved = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
    const refused = results.find((r) => r.status === 'rejected')
    if (refused && !saved.length) throw refused.reason
    if (refused) notify((refused.reason as Error).message)
    return saved
  }

  async function change(given: Task | Task[], patch: TaskChange) {
    const tasks = [given].flat()
    if (!tasks.length) return false
    try {
      const saved = await undoable(saveAll(tasks, patch), (saved) => Promise.all(saved.map(({ was, now }) => save(now, undoOf(was, patch)))))
      return saved.length === tasks.length
    } catch (e) {
      notify((e as Error).message)
      return false
    }
  }

  async function undoDone(saved: Saved[]) {
    await Promise.all(
      saved.map(async ({ was, now }) => {
        if (now.next) await call('DELETE /api/tasks/:id', { id: now.next })
        await save(now, { done: Boolean(was.done), ...(now.next && { repeat: was.repeat }) })
      }),
    )
    if (saved.some(({ now }) => now.next)) reload()
  }

  async function toggleDone(given: Task | Task[]) {
    const all = [given].flat()
    const done = !all.every((task) => task.done)
    const tasks = all.filter((task) => Boolean(task.done) !== done)
    try {
      const saved = await undoable(saveAll(tasks, { done }), undoDone)
      const madeNext = saved.some(({ now }) => now.next)
      if (madeNext) reload()
      if (saved.length < tasks.length) return
      const title = tasks[0].title
      if (tasks.length > 1) notify(done ? tn(tasks.length, '{n} task done', '{n} tasks done') : tn(tasks.length, '{n} task not done', '{n} tasks not done'), true)
      else notify(done ? (madeNext ? t('Done: {title}, the next one is made', { title }) : t('Done: {title}', { title })) : t('Not done: {title}', { title }), true)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function remove(given: Task | Task[]) {
    const tasks = [given].flat()
    const ids = new Set(tasks.map((task) => task.id))
    setData((d) => ({ ...d, tasks: d.tasks.filter((t) => !ids.has(t.id) && !ids.has(t.parent ?? '')) }))
    try {
      await undoable(Promise.all(tasks.filter((task) => !ids.has(task.parent ?? '')).map((task) => call('DELETE /api/tasks/:id', { id: task.id }))), (gone) =>
        Promise.all(gone.map((one) => call('POST /api/tasks/restore', one))).then(reload),
      )
      notify(tasks.length > 1 ? tn(tasks.length, 'Deleted {n} task', 'Deleted {n} tasks') : t('Deleted {title}', { title: tasks[0].title }), true)
    } catch (e) {
      failed(e)
    }
  }

  const star = (tasks: Task[], on: boolean) =>
    void change(
      tasks.filter((task) => task.important !== on),
      { important: on },
    )

  async function setDue(tasks: Task[], due: string | null) {
    if (!(await change(tasks, { due }))) return
    const when = due ? dueText(due, new Date(), { inSentence: true }) : null
    notify(tasks.length > 1 ? (when ? tn(tasks.length, '{n} task due {when}', '{n} tasks due {when}', { when }) : tn(tasks.length, '{n} task without a day', '{n} tasks without a day')) : when ? t('Due {when}', { when }) : t('No day'), true)
  }

  async function addStep(task: Task, title: string) {
    try {
      put(await undoable(call('POST /api/tasks', { list: task.list, title, parent: task.id }), unmake))
    } catch (e) {
      failed(e)
    }
  }

  const detached = (task: Task, file: TaskFile) => call('DELETE /api/tasks/:id/files/:file', { id: task.id, file: file.id }).then(put)

  async function attach(task: Task, files: File[]) {
    try {
      const added = await undoable(attachAll(task, files), async (added) => {
        for (const file of added) await detached(task, file)
      })
      if (added.length === files.length) notify(tn(files.length, 'Added {n} file to {title}', 'Added {n} files to {title}', { title: task.title }), true)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function attachAll(task: Task, files: File[]) {
    const had = new Set(task.attachments.map((f) => f.id))
    let now = task
    try {
      for (const file of files) put((now = await call('POST /api/tasks/:id/files', { id: task.id }, await readFile(file))))
    } catch (e) {
      if (now === task) throw e
      failed(e)
    }
    return now.attachments.filter((f) => !had.has(f.id))
  }

  async function detach(task: Task, file: TaskFile) {
    put(task.with({ attachments: task.attachments.filter((f) => f.id !== file.id) }))
    try {
      await cannotUndo(detached(task, file))
    } catch (e) {
      failed(e)
    }
  }

  function place(ids: string[]) {
    setData((d) => ({ ...d, tasks: withOrder(d.tasks, ids) }))
    return reloadingIfRefused(call('POST /api/tasks/order', { ids }))
  }

  async function order(ids: string[]) {
    const places = new Map(withOrder(data?.tasks ?? [], []).map((t) => [t.id, t.position!]))
    const back = ids.toSorted((a, b) => places.get(a)! - places.get(b)!)
    try {
      await undoable(place(ids), () => place(back))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function makeNow(fields: TaskChange, mail?: TaskMail) {
    const list = listFor(lists, { accountId: mail?.accountId, last: lastList() })
    if (!list) throw new Error(t('There is no list to make it in.'))
    const made = await make(list.id, fields, mail)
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
    notify,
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
            notify(made.due ? t('Made {title}, due {when}', { title: made.title, when: dueText(made.due, new Date(), { inSentence: true }) }) : t('Made {title}', { title: made.title }), true)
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
          onPick={async (remind) => {
            if (await change(reminding, { remind })) notify(remind ? t('Reminds {when}', { when: dueText(remind, new Date(), { inSentence: true }) }) : t('No reminder'), true)
          }}
          onClose={() => setReminding(null)}
        />
      )}
      {repeating && (
        <RepeatPicker
          title={repeating.title}
          start={repeatStart(repeating.due)}
          rule={repeating.repeat}
          onPick={async (repeat) => {
            if (await change(repeating, { repeat, ...(repeat && !repeating.due && { due: dayKey(new Date()) }) })) notify(repeat ? t('Repeats: {how}', { how: repeatsOf(repeating.due, repeat) }) : t('Repeats no more'), true)
          }}
          onClose={() => setRepeating(null)}
        />
      )}
    </>
  )
  return { actions, element, open: Boolean(making || dating || reminding || repeating) }
}
