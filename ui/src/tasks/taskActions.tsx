import { Bell, CalendarDays, CirclePlus, Clock, Mail, Repeat } from 'lucide-react'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { call, type Account, type Task, type TaskFields, type TaskFile, type TaskList, type TaskMail } from '../api'
import { has } from '../../../server/fold.ts'
import { read as readFile } from '../compose/Composer'
import { addDays, dayKey, startOfDay } from '../calendar/calendar'
import { t, tn, tx } from '../i18n'
import { composingKey, shown } from '../keys'
import { dueDay, dueOf, dueText, listColor, listFor, listName, repeatText, snoozes, withOrder } from './tasks'
import { parseTask, read } from '../times'
import type { NewTask, TaskActions, TaskData } from './TasksView'

export const LAST_LIST = 'task-list'

export const lastList = () => {
  try {
    return localStorage.getItem(LAST_LIST)
  } catch {
    return null
  }
}

export const rememberList = (id: string) => {
  try {
    localStorage.setItem(LAST_LIST, id)
  } catch {
    // Storage unavailable; the list just isn't remembered.
  }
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
    const due = fields.due && fields.due.length > 10 && !list.keeps.time ? dayKey(new Date(fields.due)) : fields.due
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
          task={repeating}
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

/**
 * Quick entry of a task as one line, parsed while typing: ↵ creates it in the list it names, ⌘↵ creates it and runs
 * `from.andDone` (marks the source conversation Done), Tab creates it and shows it in Tasks for more detail.
 */
export function QuickTask({
  lists,
  accounts,
  from,
  onMake,
  onClose,
}: {
  lists: TaskList[]
  accounts: Account[]
  from: NewTask
  onMake: (list: string, fields: TaskFields, then: 'close' | 'done' | 'show') => Promise<void>
  onClose: () => void
}) {
  const [text, setText] = useState(from.text ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = (from.list && lists.find((l) => l.id === from.list && l.writable)) || listFor(lists, { accountId: from.mail?.accountId, last: lastList() })
  const line = useMemo(() => parseTask(text), [text])
  const keepsTime = list?.keeps.time !== false
  // The day or time typed in the line, else the one the task came with.
  const due = line.due ? dueOf({ ...line, timed: line.timed && keepsTime }) : (from.due ?? null)

  async function make(then: 'close' | 'done' | 'show') {
    if (!list || busy) return
    if (!line.title.trim()) return setError(t('Give the task a name, as “Send Anna the contract friday”.'))
    setBusy(true)
    setError(null)
    try {
      await onMake(list.id, { title: line.title, due, important: line.important, ...(from.notes && { notes: from.notes }), ...(line.repeat && list.keeps.repeat && { repeat: line.repeat }) }, then)
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (e.key === 'Enter') make(e.metaKey && from.andDone ? 'done' : 'close')
    else if (e.key === 'Tab' && !e.shiftKey) make('show')
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette quick-task" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <CirclePlus size={16} />
          <input
            autoFocus
            aria-label={from.mail ? t('New task from this conversation') : t('New task')}
            value={text}
            disabled={busy}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => (setText(e.target.value), setError(null))}
            placeholder={t('New task… “Send Anna the contract friday 10:00 !”')}
          />
        </label>
        <div className="palette-list">
          <div className="palette-item quick-task-read" aria-live="polite">
            <span className="dot" style={{ background: listColor(list ?? undefined, accounts) }} />
            <span className="quick-task-what">
              {line.important && <span className="important">!</span>}
              {line.title || <span className="muted">{t('Untitled task')}</span>}
            </span>
            <span className="muted">
              {due && due.length > 10 ? <Clock size={12} /> : <CalendarDays size={12} />} {due ? dueText(due, new Date(), { full: true }) : t('No day')}
              {line.timed && !keepsTime && ` · ${t('{list} keeps the day alone', { list: listName(list ?? undefined, accounts) })}`}
            </span>
            {line.repeat && (
              <span className="muted">
                <Repeat size={12} /> {list?.keeps.repeat === false ? t('{list} keeps no repeats', { list: listName(list, accounts) }) : repeatText(line.repeat)}
              </span>
            )}
          </div>
          {from.notes && <div className="palette-item muted small quick-task-notes">{from.notes}</div>}
          {from.mail && (
            <div className="palette-item quick-task-mail">
              <Mail size={13} />
              <span>
                {tx('Linked to {subject}', { subject: <strong key="s">{from.mail.subject || t('the conversation')}</strong> })}
              </span>
            </div>
          )}
          {error ? (
            <div className="palette-item danger" role="alert">
              {error}
            </div>
          ) : (
            <div className="palette-item muted small">
              <span>
                {tx('{enter} in {list}', { enter: busy ? <span key="k" className="spinner inline" /> : <kbd key="k">↵</kbd>, list: listName(list ?? undefined, accounts) })}
                {from.andDone && (
                  <>
                    {' '}
                    · <kbd>{shown('⌘↵')}</kbd> {from.andDone.label}
                  </>
                )}{' '}
                · {tx('{tab} to open it in Tasks', { tab: <kbd key="k">Tab</kbd> })}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** Picker for a due date: today, tomorrow, the weekend, next week, none, or a typed day or time such as "fri 10:00". */
export function DuePicker({ tasks, onPick, onClose }: { tasks: Task[]; onPick: (due: string | null) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  const now = new Date()
  const typed = text.trim() ? read(text.trim(), now, { past: true }) : null
  const choices: { label: string; due: string | null; typed?: boolean }[] = [
    ...(typed ? [{ label: '', due: typed.timed ? typed.at.toISOString() : dayKey(typed.at), typed: true }] : []),
    ...[
      ...snoozes(now),
      { label: t('No day'), due: null },
    ].filter((c) => !text.trim() || has(c.label, text.trim())),
  ]
  useEffect(() => setIndex(0), [text])

  function pick(choice = choices[index]) {
    if (!choice) return
    onClose()
    onPick(choice.due)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, choices.length - 1))
    else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0))
    else if (e.key === 'Enter') pick()
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <CalendarDays size={16} />
          <input
            autoFocus
            aria-label={t('When it is due')}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={tasks.length > 1 ? tn(tasks.length, 'When is {n} task due? Or type “fri”, “3.11. 10:00”', 'When are {n} tasks due? Or type “fri”, “3.11. 10:00”') : t('When is “{title}” due? Or type “fri”, “3.11. 10:00”', { title: tasks[0].title })}
          />
        </label>
        <div className="palette-list">
          {choices.map((c, i) => (
            <div key={c.typed ? 'typed' : c.label} className="palette-item" data-selected={i === index || undefined} onMouseEnter={() => setIndex(i)} onClick={() => pick(c)}>
              <span>{c.typed ? dueText(c.due!, now, { full: true }) : c.label}</span>
              {!c.typed && c.due && <span className="muted small">{dueText(c.due, now, { full: true })}</span>}
            </div>
          ))}
          {!choices.length && <div className="palette-item muted">{t('That is not a day: try “tomorrow”, “fri 10:00” or “3.11.”')}</div>}
        </div>
      </div>
    </div>
  )
}

/** Picker for a reminder: at the due time (if timed), that day's morning, this evening, tomorrow morning, none, or a typed time such as "fri 9:00". */
export function RemindPicker({ task, onPick, onClose }: { task: Task; onPick: (remind: string | null) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  const now = new Date()
  const at = (day: Date, hour: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour)
  const typed = text.trim() ? read(text.trim(), now) : null
  const day = task.due ? dueDay(task)! : null
  const choices: { label: string; remind: string | null; typed?: boolean }[] = [
    ...(typed ? [{ label: '', remind: (typed.timed ? typed.at : at(typed.at, 9)).toISOString(), typed: true }] : []),
    ...[
      ...(task.due && task.due.length > 10 && Date.parse(task.due) > now.getTime() ? [{ label: t('When it is due'), remind: task.due }] : []),
      ...(day && at(day, 9) > now ? [{ label: t('That morning'), remind: at(day, 9).toISOString() }] : []),
      ...(now.getHours() < 18 ? [{ label: t('This evening'), remind: at(now, 18).toISOString() }] : []),
      { label: t('Tomorrow morning'), remind: at(addDays(now, 1), 9).toISOString() },
      { label: t('No reminder'), remind: null },
    ].filter((c) => !text.trim() || has(c.label, text.trim())),
  ]
  useEffect(() => setIndex(0), [text])

  function pick(choice = choices[index]) {
    if (!choice) return
    onClose()
    onPick(choice.remind)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, choices.length - 1))
    else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0))
    else if (e.key === 'Enter') pick()
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <Bell size={16} />
          <input autoFocus aria-label={t('When to remind')} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('When to remind of “{title}”? Or type “fri 9:00”', { title: task.title })} />
        </label>
        <div className="palette-list">
          {choices.map((c, i) => (
            <div key={c.typed ? 'typed' : c.label} className="palette-item" data-selected={i === index || undefined} onMouseEnter={() => setIndex(i)} onClick={() => pick(c)}>
              <span>{c.typed ? dueText(c.remind!, now, { full: true }) : c.label}</span>
              {!c.typed && c.remind && <span className="muted small">{dueText(c.remind, now, { full: true })}</span>}
            </div>
          ))}
          {!choices.length && <div className="palette-item muted">{t('That is not a time: try “tomorrow 9:00” or “fri 18:00”.')}</div>}
        </div>
      </div>
    </div>
  )
}

/** Picker for a repeat rule: never, daily, weekly, every two weeks, monthly, yearly, or typed such as "every 3 days". */
export function RepeatPicker({ task, onPick, onClose }: { task: Task; onPick: (repeat: string | null) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  // Typed text is parsed as a rule; "3 days" means every 3 days, in English or German.
  const typed = text.trim() ? (parseTask(text.trim()).repeat ?? parseTask(`every ${text.trim()}`).repeat ?? parseTask(`alle ${text.trim()}`).repeat) : null
  const presets = ['FREQ=DAILY', 'FREQ=WEEKLY', 'FREQ=WEEKLY;INTERVAL=2', 'FREQ=MONTHLY', 'FREQ=YEARLY']
  // A rule no preset matches (custom days or end, set by another app) is offered first as it is, so ↵ keeps it.
  const kept = task.repeat && !presets.includes(task.repeat) ? [task.repeat] : []
  const choices: { label: string; repeat: string | null; typed?: boolean }[] = [
    ...(typed ? [{ label: repeatText(typed), repeat: typed, typed: true }] : []),
    ...[
      ...[...kept, ...presets].map((repeat) => ({ label: repeatText(repeat), repeat })),
      { label: t('Doesn’t repeat'), repeat: null },
    ].filter((c) => !text.trim() || (has(c.label, text.trim()) && c.repeat !== typed)),
  ]
  useEffect(() => setIndex(0), [text])

  function pick(choice = choices[index]) {
    if (!choice) return
    onClose()
    if (choice.repeat !== task.repeat) onPick(choice.repeat)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, choices.length - 1))
    else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0))
    else if (e.key === 'Enter') pick()
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <Repeat size={16} />
          <input autoFocus aria-label={t('How it repeats')} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('How does “{title}” repeat? Or type “every 3 days”', { title: task.title })} />
        </label>
        <div className="palette-list">
          {choices.map((c, i) => (
            <div key={c.typed ? 'typed' : c.label} className="palette-item" data-selected={i === index || undefined} onMouseEnter={() => setIndex(i)} onClick={() => pick(c)}>
              <span>{c.label}</span>
            </div>
          ))}
          {!choices.length && <div className="palette-item muted">{t('That is not a way to repeat: try “every 3 days” or “every month”.')}</div>}
        </div>
      </div>
    </div>
  )
}
