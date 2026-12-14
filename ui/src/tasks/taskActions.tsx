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

export type TaskData = { lists: TaskList[]; tasks: Task[] }

export type NewTask = { text?: string; mail?: TaskMail; list?: string; andDone?: { label: string; run: () => void }; due?: string | null; notes?: string }

export type TaskActions = {
  create: (from?: NewTask) => void
  change: (task: Task, patch: TaskChange) => Promise<Task | null>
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
  order: (ids: string[], undoable?: boolean) => Promise<void>
  notify: (text: string) => void
  pickList?: (tasks: Task[]) => void
  openMail?: (mail: TaskMail) => void
}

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

  async function make(list: string, fields: TaskChange, mail?: TaskMail) {
    const made = await call('POST /api/tasks', { list, ...fields, mail })
    rememberList(made.list)
    put(made)
    remember(() => call('DELETE /api/tasks/:id', { id: made.id }).then(reload))
    return made
  }

  async function change(task: Task, patch: TaskChange) {
    const { list: to, done, ...fields } = patch
    const refused = tooLong(lists.find((l) => l.id === (to ?? task.list))?.kind ?? null, fields)
    if (refused) return (notify(t(refused.text, refused.values)), null)
    if (!to) put(task.with({ ...fields, ...(done !== undefined && { done: done ? (task.done ?? new Date().toISOString()) : null }) }))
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
    const changed = (await Promise.all(tasks.map((task) => change(task, { done })))).filter((c) => c !== null)
    if (!changed.length) return
    const nextIds = changed.map((c) => c.next)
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
    const when = due ? dueText(due, new Date(), { inSentence: true }) : null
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
    put(task.with({ attachments: task.attachments.filter((f) => f.id !== file.id) }))
    try {
      put(await call('DELETE /api/tasks/:id/files/:file', { id: task.id, file: file.id }))
    } catch (e) {
      failed(e)
    }
  }

  async function order(ids: string[], undoable = true) {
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
          onPick={(remind) => {
            change(reminding, { remind }).then((changed) => changed && remember(() => void change(changed, { remind: reminding.remind })))
            notify(remind ? t('Reminds {when}', { when: dueText(remind, new Date(), { inSentence: true }) }) : t('No reminder'), true)
          }}
          onClose={() => setReminding(null)}
        />
      )}
      {repeating && (
        <RepeatPicker
          title={repeating.title}
          start={repeatStart(repeating.due)}
          rule={repeating.repeat}
          onPick={(repeat) => {
            change(repeating, { repeat, ...(repeat && !repeating.due && { due: dayKey(new Date()) }) }).then((changed) => changed && remember(() => void change(changed, { repeat: repeating.repeat })))
            notify(repeat ? t('Repeats: {how}', { how: repeatsOf(repeating.due, repeat) }) : t('Repeats no more'), true)
          }}
          onClose={() => setRepeating(null)}
        />
      )}
    </>
  )
  return { actions, element, open: Boolean(making || dating || reminding || repeating) }
}
