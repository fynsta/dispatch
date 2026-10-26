import { Bell, CalendarDays, Check, ChevronDown, ChevronRight, CirclePlus, Clock, ListChecks, Mail, Paperclip, Plus, Repeat, Search, Settings2, Trash2, X } from 'lucide-react'
import { forwardRef, useEffect, type ComponentProps, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type RefObject } from 'react'
import { api, taskFileUrl, type Account, type Task, type TaskFields, type TaskFile, type TaskList, type TaskMail } from '../api'
import { has } from '../../../server/fold.js'
import { Sash } from '../components/Sash'
import { carriesFiles, read as readFile } from '../compose/Composer'
import type { Command } from '../components/Palette'
import { ContextMenu } from '../components/ContextMenu'
import { addDays, dayKey, startOfDay } from '../calendar/calendar'
import { locale, phrase, t, tn, tx } from '../i18n'
import { shown, titled, useKey } from '../keys'
import { dueDay, dueOf, dueText, groupsOf, late, listColor, listFor, listName, matches, reordered, repeatText, stepsOf, TASK_MODES, tasksOnDay, withOrder, type TaskGroup, type TaskMode } from './tasks'
import { parseTask, read } from '../times'
import { size } from '../mail/reading'

/*
 * Tasks (see TASKS.md and design/tasks.html): the view that takes the list's and the reader's place, the task picked on
 * its page, the line that makes one, the picker for its day, and the strip above a conversation that has one.
 * `useTaskActions` holds what changes them, for the view, the reader and the palette to share.
 */

export type TaskData = { lists: TaskList[]; tasks: Task[] }

const LAST_LIST = 'task-list'
const lastList = () => {
  try {
    return localStorage.getItem(LAST_LIST)
  } catch {
    return null
  }
}
const rememberList = (id: string) => {
  try {
    localStorage.setItem(LAST_LIST, id)
  } catch {
    // Remembering the list is a convenience only.
  }
}

/**
 * What a new task starts from: a line already typed, the conversation it is made from, the list, what ⌘↵ does too, and
 * as a link gives them, when it is due (unless the line says) and its notes.
 */
export type NewTask = { text?: string; mail?: TaskMail; list?: string; andDone?: { label: string; run: () => void }; due?: string | null; notes?: string }

export type TaskActions = {
  /** Opens the line that makes a task. */
  create: (from?: NewTask) => void
  change: (task: Task, patch: TaskFields) => Promise<Task | null>
  toggleDone: (task: Task) => void
  remove: (task: Task) => void
  /** Opens the picker for when a task is due. */
  pickDue: (task: Task) => void
  /** Opens the picker for when to remind of a task. */
  pickRemind: (task: Task) => void
  /** Opens the picker for how a task repeats. */
  pickRepeat: (task: Task) => void
  /** Makes a step of a task at once, from its page. */
  addStep: (task: Task, title: string) => Promise<void>
  /** Adds files to a task, from its page, and takes one away. */
  attach: (task: Task, files: File[]) => Promise<void>
  detach: (task: Task, file: TaskFile) => Promise<void>
  /** Makes a task at once, in the list of the account `mail` came from or the one last used, as a suggestion is made. */
  make: (fields: TaskFields, mail?: TaskMail) => Promise<Task>
  /** Puts tasks in the order `ids` gives among themselves, as reordered in tasks.ts says, and Z puts them back. */
  order: (ids: string[], undoable?: boolean) => Promise<void>
  /** Picks another list for a task, where the app offers it. */
  pickList?: (task: Task) => void
  /** Opens the conversation a task came from, where the app offers it. */
  openMail?: (mail: TaskMail) => void
}

/**
 * What can be done with a task, as a right-click on it, or `.`, shows it: wherever it shows, in Tasks, the calendar, the
 * day beside the mail and the strip above its conversation, each with its key. `onOpen` shows it in Tasks, from elsewhere.
 */
export function TaskMenu({ task, lists, actions, x, y, onOpen, onClose }: { task: Task; lists: TaskList[]; actions: TaskActions; x: number; y: number; onOpen?: () => void; onClose: () => void }) {
  const key = useKey()
  const list = lists.find((l) => l.id === task.list)
  const own = !task.parent
  const item = (id: string, label: string, run: () => void, keyOf?: string): Command => ({ id, label, group: 'Task', keys: keyOf && key(keyOf), run })
  const items: Command[] = [
    ...(onOpen ? [item('task-show', t('Open in Tasks'), onOpen)] : []),
    item('task-done', task.done ? t('Not done') : t('Done'), () => actions.toggleDone(task), 'task-done'),
    item('task-due', t('Another day…'), () => actions.pickDue(task), 'task-due'),
    ...(own && list?.keeps.reminder !== false ? [item('task-remind', t('Remind…'), () => actions.pickRemind(task))] : []),
    ...(own && list?.keeps.repeat !== false ? [item('task-repeat', t('Repeat…'), () => actions.pickRepeat(task))] : []),
    ...(own && list?.keeps.important !== false ? [item('task-important', task.important ? t('Not important') : t('Important'), () => void actions.change(task, { important: !task.important }), 'task-important')] : []),
    ...(own && actions.pickList ? [item('task-list', t('Move to another list…'), () => actions.pickList!(task), 'task-list')] : []),
    ...(task.mail && actions.openMail ? [item('task-mail', t('Open the conversation'), () => actions.openMail!(task.mail!), 'task-mail')] : []),
    item('task-delete', t('Delete'), () => actions.remove(task), 'task-delete'),
  ]
  return <ContextMenu x={x} y={y} items={items} withKeys onClose={onClose} />
}

const listStyle = (color: string) => ({ '--list': color }) as CSSProperties

/**
 * What changes tasks, each at once on the screen and then on the server, which says what became of it; and the line and
 * the picker they open. `remember` keeps what Z takes back; `onShow` shows a task in the view, as Tab in the line asks.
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
  const [dating, setDating] = useState<Task | null>(null)
  const [reminding, setReminding] = useState<Task | null>(null)
  const [repeating, setRepeating] = useState<Task | null>(null)
  const lists = data?.lists ?? []

  const put = (task: Task) => setData((d) => ({ ...d, tasks: d.tasks.some((t) => t.id === task.id) ? d.tasks.map((t) => (t.id === task.id ? task : t)) : [...d.tasks, task] }))
  const failed = (e: unknown) => (notify((e as Error).message), reload())

  async function make(list: string, fields: TaskFields, mail?: TaskMail) {
    const made = await api<Task>('tasks', { list, ...fields, mail })
    rememberList(made.list)
    put(made)
    remember(() => api(`tasks/${encodeURIComponent(made.id)}`, undefined, 'DELETE').then(reload))
    return made
  }

  async function change(task: Task, patch: TaskFields) {
    const { list: to, done, ...fields } = patch
    // Shown at once, but for a move, which the server does.
    if (!to) put({ ...task, ...fields, ...(done !== undefined && { done: done ? (task.done ?? new Date().toISOString()) : null }) })
    try {
      const changed = await api<Task>(`tasks/${encodeURIComponent(task.id)}`, patch, 'PATCH')
      if (to) setData((d) => ({ ...d, tasks: [...d.tasks.filter((t) => t.id !== task.id && t.parent !== task.id), changed] }))
      else put(changed)
      if (to) reload()
      return changed
    } catch (e) {
      failed(e)
      return null
    }
  }

  function toggleDone(task: Task) {
    const done = !task.done
    change(task, { done }).then((changed) => {
      if (!changed) return
      // A repeating task done makes its next, which Z takes back with it, and the repeat goes back on this one.
      const next = (changed as Task & { next?: string }).next
      remember(async () => {
        if (next) await api(`tasks/${encodeURIComponent(next)}`, undefined, 'DELETE')
        await change(changed, { done: !done, ...(next && { repeat: task.repeat }) })
        if (next) reload()
      })
      if (next) reload()
      notify(done ? (next ? t('Done: {title}, the next one is made', { title: task.title }) : t('Done: {title}', { title: task.title })) : t('Not done: {title}', { title: task.title }), true)
    })
  }

  async function remove(task: Task) {
    setData((d) => ({ ...d, tasks: d.tasks.filter((t) => t.id !== task.id && t.parent !== task.id) }))
    try {
      const { gone } = await api<{ gone: Task[] }>(`tasks/${encodeURIComponent(task.id)}`, undefined, 'DELETE')
      remember(() => api<Task>('tasks/restore', { gone }).then(reload))
      notify(t('Deleted {title}', { title: task.title }), true)
    } catch (e) {
      failed(e)
    }
  }

  async function addStep(task: Task, title: string) {
    try {
      put(await api<Task>('tasks', { list: task.list, title, parent: task.id }))
    } catch (e) {
      failed(e)
    }
  }

  async function attach(task: Task, files: File[]) {
    try {
      for (const file of files) put(await api<Task>(`tasks/${encodeURIComponent(task.id)}/files`, await readFile(file)))
      notify(tn(files.length, 'Added {n} file to {title}', 'Added {n} files to {title}', { title: task.title }))
    } catch (e) {
      failed(e)
    }
  }

  async function detach(task: Task, file: TaskFile) {
    put({ ...task, attachments: task.attachments.filter((f) => f.id !== file.id) })
    try {
      put(await api<Task>(`tasks/${encodeURIComponent(task.id)}/files/${encodeURIComponent(file.id)}`, undefined, 'DELETE'))
    } catch (e) {
      failed(e)
    }
  }

  async function order(ids: string[], undoable = true) {
    // Z puts the same tasks back in the order they had.
    const places = new Map(withOrder(data?.tasks ?? [], []).map((t) => [t.id, t.position!]))
    const back = ids.toSorted((a, b) => places.get(a)! - places.get(b)!)
    setData((d) => ({ ...d, tasks: withOrder(d.tasks, ids) }))
    try {
      await api('tasks/order', { ids })
      if (undoable) remember(() => order(back, false))
    } catch (e) {
      failed(e)
    }
  }

  /** A task made at once: in the account's own list for mail, else the last used; a time on its day where the list keeps one. */
  async function makeNow(fields: TaskFields, mail?: TaskMail) {
    const list = listFor(lists, { accountId: mail?.accountId, last: lastList() })
    if (!list) throw new Error(t('There is no list to make it in.'))
    const due = fields.due && fields.due.length > 10 && !list.keeps.time ? dayKey(new Date(fields.due)) : fields.due
    const made = await make(list.id, { ...fields, due }, mail)
    notify(t('Made {title} in {list}', { title: made.title, list: listName(list, accounts) }), true)
    return made
  }

  const actions: TaskActions = { create: (from = {}) => setMaking(from), change, toggleDone, remove, pickDue: setDating, pickRemind: setReminding, pickRepeat: setRepeating, addStep, attach, detach, make: makeNow, order }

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
      {dating && (
        <DuePicker
          task={dating}
          onPick={(due) => {
            change(dating, { due }).then((changed) => changed && remember(() => void change(changed, { due: dating.due })))
            notify(due ? t('Due {when}', { when: dueText(due, new Date(), { full: true, inSentence: true }) }) : t('No day'), true)
          }}
          onClose={() => setDating(null)}
        />
      )}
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
 * A new task in one line, read as it is typed: ↵ makes it in the list it names, ⌘↵ makes it and does what `from.andDone`
 * says (marks the conversation it is made from Done), Tab makes it and shows it in Tasks, to say more.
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
  // A day or time the line says, else the one it came with.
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

/** When a task is due: today, tomorrow, the weekend, next week, no day, or a day or time typed, as "fri 10:00". */
function DuePicker({ task, onPick, onClose }: { task: Task; onPick: (due: string | null) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  const now = new Date()
  const today = startOfDay(now)
  const weekend = addDays(today, (6 - today.getDay() + 7) % 7 || 7)
  const monday = addDays(today, (1 - today.getDay() + 7) % 7 || 7)
  const typed = text.trim() ? read(text.trim(), now, { past: true }) : null
  const choices: { label: string; due: string | null; typed?: boolean }[] = [
    ...(typed ? [{ label: '', due: typed.timed ? typed.at.toISOString() : dayKey(typed.at), typed: true }] : []),
    ...[
      { label: t('Today'), due: dayKey(today) },
      { label: t('Tomorrow'), due: dayKey(addDays(today, 1)) },
      { label: t('This weekend'), due: dayKey(weekend) },
      { label: t('Next week'), due: dayKey(monday) },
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
          <input autoFocus aria-label={t('When it is due')} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('When is “{title}” due? Or type “fri”, “3.11. 10:00”', { title: task.title })} />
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

/**
 * When to remind of a task: as it is due, if at a time; that day's morning; this evening; tomorrow morning; no reminder;
 * or a time typed, as "fri 9:00".
 */
function RemindPicker({ task, onPick, onClose }: { task: Task; onPick: (remind: string | null) => void; onClose: () => void }) {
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

/** How a task repeats: never, every day, week, two weeks, month or year, or as typed, as "every 3 days". */
function RepeatPicker({ task, onPick, onClose }: { task: Task; onPick: (repeat: string | null) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  // What is typed repeats as it says, "3 days" as every 3 days, in English or German.
  const typed = text.trim() ? (parseTask(text.trim()).repeat ?? parseTask(`every ${text.trim()}`).repeat ?? parseTask(`alle ${text.trim()}`).repeat) : null
  const presets = ['FREQ=DAILY', 'FREQ=WEEKLY', 'FREQ=WEEKLY;INTERVAL=2', 'FREQ=MONTHLY', 'FREQ=YEARLY']
  // A rule none of these says (its days, its end, as another app made it) is offered first, as it is, so ↵ keeps it.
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

/** The ring a task is ticked in, filled once done. */
function Tick({ task, onToggle, size = 'row' }: { task: Pick<Task, 'done' | 'title'>; onToggle: () => void; size?: 'row' | 'page' | 'step' }) {
  const key = useKey()
  return (
    <button
      className={size === 'row' ? 'tick' : `tick tick-${size}`}
      role="checkbox"
      aria-checked={Boolean(task.done)}
      aria-label={task.done ? t('Not done: {title}', { title: task.title }) : t('Done: {title}', { title: task.title })}
      title={titled(task.done ? t('Not done') : t('Done'), key('task-done'))}
      onClick={(e) => (e.stopPropagation(), onToggle())}
    >
      <Check size={size === 'page' ? 13 : size === 'step' ? 9 : 10} strokeWidth={3} />
    </button>
  )
}

/** What dragging a row to put it in another order takes, and where a task dragged over it would go. */
type RowDrag = { handlers?: Pick<HTMLAttributes<HTMLDivElement>, 'draggable' | 'onDragStart' | 'onDragOver' | 'onDragLeave' | 'onDrop' | 'onDragEnd'>; over?: 'above' | 'below'; dragged?: boolean }

/** A task as a row: its ring, its title, and under it when it is due, its list, its steps and the mail it came from. */
function TaskRow({ task, steps, lists, accounts, showList, selected, onSelect, onOpen, onToggle, onMenu, drag = {} }: { task: Task; steps: Task[]; lists: TaskList[]; accounts: Account[]; showList: boolean; selected: boolean; onSelect: () => void; onOpen: () => void; onToggle: () => void; onMenu: (x: number, y: number) => void; drag?: RowDrag }) {
  const list = lists.find((l) => l.id === task.list)
  const now = new Date()
  const today = dueDay(task)?.getTime() === startOfDay(now).getTime()
  const doneSteps = steps.filter((s) => s.done).length
  return (
    <div
      className="task"
      role="option"
      aria-selected={selected}
      data-selected={selected || undefined}
      data-done={task.done ? '' : undefined}
      data-id={task.id}
      data-over={drag.over}
      data-dragging={drag.dragged || undefined}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onContextMenu={(e) => (e.preventDefault(), onSelect(), onMenu(e.clientX, e.clientY))}
      {...drag.handlers}
    >
      <Tick task={task} onToggle={onToggle} />
      <span className="task-title">
        {task.important && (
          <span className="important" title={t('Important')}>
            !
          </span>
        )}
        {task.title}
      </span>
      <span className="task-about">
        {task.done ? (
          <span>{t('Done {when}', { when: dueText(dayKey(new Date(task.done)), now, { inSentence: true }) })}</span>
        ) : (
          task.due && (
            <span className={['due', late(task, now) && 'late', today && !late(task, now) && 'today'].filter(Boolean).join(' ')}>
              {task.due.length > 10 ? <Clock size={12} /> : <CalendarDays size={12} />}
              {dueText(task.due, now)}
            </span>
          )
        )}
        {showList && (
          <span className="list-tag" style={listStyle(listColor(list, accounts))}>
            {listName(list, accounts)}
          </span>
        )}
        {task.repeat && !task.done && (
          <span title={repeatText(task.repeat)}>
            <Repeat size={12} />
          </span>
        )}
        {steps.length > 0 && (
          <span title={t('Steps done')}>
            <ListChecks size={12} />
            {doneSteps}/{steps.length}
          </span>
        )}
        {task.attachments.length > 0 && (
          <span title={tn(task.attachments.length, '{n} file', '{n} files')}>
            <Paperclip size={12} />
          </span>
        )}
        {task.mail && (
          <span className="from" title={task.mail.subject ?? undefined}>
            <Mail size={12} />
            {task.mail.subject || t('From mail')}
          </span>
        )}
      </span>
    </div>
  )
}

/** The task picked, on a page: its title, when it is due, its list, its notes, its steps and the mail it came from. */
function TaskPage({
  task,
  all,
  lists,
  accounts,
  actions,
  titleField,
  onOpenMail,
  onPickList,
}: {
  task: Task
  all: Task[]
  lists: TaskList[]
  accounts: Account[]
  actions: TaskActions
  titleField: RefObject<HTMLInputElement | null>
  onOpenMail: (mail: TaskMail) => void
  onPickList: (task: Task) => void
}) {
  const key = useKey()
  const list = lists.find((l) => l.id === task.list)
  const steps = stepsOf(all, task.id)
  const [title, setTitle] = useState(task.title)
  const [notes, setNotes] = useState(task.notes)
  const [step, setStep] = useState('')
  useEffect(() => setTitle(task.title), [task.id, task.title])
  useEffect(() => setNotes(task.notes), [task.id, task.notes])

  const saveTitle = () => {
    if (title.trim() && title.trim() !== task.title) actions.change(task, { title: title.trim() })
    else setTitle(task.title)
  }
  const saveNotes = () => notes.trim() !== task.notes && actions.change(task, { notes })
  // Esc leaves a field for the list's keys, ↵ in the title too.
  const leave = (e: KeyboardEvent<HTMLElement>, save: () => void) => {
    if (e.key === 'Escape' || (e.key === 'Enter' && e.currentTarget.tagName === 'INPUT')) {
      e.preventDefault()
      e.stopPropagation()
      save()
      ;(e.currentTarget as HTMLElement).blur()
    }
  }
  const now = new Date()

  return (
    <article className="task-page" aria-label={task.title}>
      <div className="task-heading">
        <Tick task={task} onToggle={() => actions.toggleDone(task)} size="page" />
        <input ref={titleField} className="task-title-input" aria-label={t('Title')} value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle} onKeyDown={(e) => leave(e, saveTitle)} />
      </div>
      <div className="task-fields">
        <button className={task.due && late(task, now) ? 'task-field late' : 'task-field'} title={titled(t('When it is due'), key('task-due'))} onClick={() => actions.pickDue(task)}>
          {task.due && task.due.length > 10 ? <Clock size={13} /> : <CalendarDays size={13} />}
          {task.due ? dueText(task.due, now, { full: true }) : <span className="muted">{t('No day')}</span>}
          {key('task-due') && <kbd>{key('task-due')}</kbd>}
        </button>
        <button className="task-field" title={titled(t('Move to another list'), key('task-list'))} onClick={() => onPickList(task)}>
          <span className="list-tag" style={listStyle(listColor(list, accounts))}>
            {listName(list, accounts)}
          </span>
          {key('task-list') && <kbd>{key('task-list')}</kbd>}
        </button>
        {list?.keeps.repeat !== false && !task.parent && (
          <button className="task-field" title={t('How it repeats')} onClick={() => actions.pickRepeat(task)}>
            <Repeat size={13} />
            {task.repeat ? repeatText(task.repeat) : <span className="muted">{t('Doesn’t repeat')}</span>}
          </button>
        )}
        {list?.keeps.reminder !== false && !task.parent && (
          <button className="task-field" title={t('When to remind')} onClick={() => actions.pickRemind(task)}>
            <Bell size={13} />
            {task.remind ? dueText(task.remind, now, { full: true }) : <span className="muted">{t('No reminder')}</span>}
          </button>
        )}
        {list?.keeps.important !== false && !task.parent && (
          <button className="task-field" aria-pressed={task.important} title={titled(task.important ? t('Not important') : t('Important'), key('task-important'))} onClick={() => actions.change(task, { important: !task.important })}>
            <span className={task.important ? 'important' : 'muted'}>!</span>
            {task.important ? t('Important') : <span className="muted">{t('Not important')}</span>}
          </button>
        )}
      </div>

      <section className="task-section">
        <h3>{t('Notes')}</h3>
        <textarea className="task-notes" aria-label={t('Notes')} placeholder={t('Notes')} rows={Math.max(2, notes.split('\n').length)} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={saveNotes} onKeyDown={(e) => leave(e, saveNotes)} />
      </section>

      {!task.parent && list?.keeps.steps !== false && (
        <section className="task-section">
          <h3>{t('Steps')}</h3>
          {steps.map((s) => (
            <div key={s.id} className="step" data-done={s.done ? '' : undefined}>
              <Tick task={s} onToggle={() => actions.toggleDone(s)} size="step" />
              <span>{s.title}</span>
              <button className="icon small" title={t('Delete the step')} aria-label={t('Delete {title}', { title: s.title })} onClick={() => actions.remove(s)}>
                <X size={12} />
              </button>
            </div>
          ))}
          <label className="step add">
            <Plus size={14} />
            <input
              aria-label={t('Add a step')}
              placeholder={t('Add a step')}
              value={step}
              onChange={(e) => setStep(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && step.trim()) {
                  e.preventDefault()
                  actions.addStep(task, step.trim())
                  setStep('')
                } else leave(e, () => setStep(''))
              }}
            />
          </label>
        </section>
      )}

      {!task.parent && <Files task={task} keeps={list?.keeps.files !== false} listName={listName(list, accounts)} actions={actions} />}

      {task.mail && (
        <section className="task-section">
          <h3>{t('From the conversation')}</h3>
          <button className="task-mail" title={titled(t('Open the conversation'), key('task-mail'))} onClick={() => onOpenMail(task.mail!)}>
            <Mail size={15} />
            <strong>{task.mail.subject || t('The conversation it was made from')}</strong>
            {task.mail.date && <time>{new Date(task.mail.date).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}</time>}
            <span className="muted">{task.mail.from ? t('From {name}', { name: task.mail.from }) : t('Opens where it is now')}</span>
          </button>
        </section>
      )}

      <footer className="task-foot">
        <p className="task-source">
          {list?.waiting ? <span className="muted">{t('What you change in it waits until its server can be reached.')}</span> : list?.error && <span className="danger">{list.error}</span>}
        </p>
        <button className="ghost small danger" title={titled(t('Delete the task'), key('task-delete'))} onClick={() => actions.remove(task)}>
          <Trash2 size={13} /> {t('Delete')} {key('task-delete') && <kbd>{key('task-delete')}</kbd>}
        </button>
      </footer>
    </article>
  )
}

/** A task's files: each opens or saves, one is taken away with ×, more are added with Add or dropped on the section. */
function Files({ task, keeps, listName, actions }: { task: Task; keeps: boolean; listName: string; actions: TaskActions }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  if (!keeps) {
    return task.attachments.length || task.parent ? null : (
      <section className="task-section">
        <h3>{t('Files')}</h3>
        <p className="muted">{t('{list} keeps no files.', { list: listName })}</p>
      </section>
    )
  }
  const add = (files: FileList | null) => files?.length && actions.attach(task, [...files])
  return (
    <section
      className={['task-section', 'task-files', over && 'files-over'].filter(Boolean).join(' ')}
      aria-label={t('Files')}
      onDragOver={(e) => carriesFiles(e) && (e.preventDefault(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!carriesFiles(e)) return
        e.preventDefault()
        setOver(false)
        add(e.dataTransfer.files)
      }}
    >
      <h3>{t('Files')}</h3>
      <div className="files">
        {task.attachments.map((f) => (
          <span key={f.id} className="attachment">
            <a className="file" href={taskFileUrl(f.id)} download={f.name}>
              <Paperclip size={14} /> {f.name} <span className="muted">{size(f.size)}</span>
            </a>
            <button className="icon small" title={t('Take the file away')} aria-label={t('Take {file} away', { file: f.name })} onClick={() => actions.detach(task, f)}>
              <X size={12} />
            </button>
          </span>
        ))}
        <button className="task-field" onClick={() => input.current?.click()}>
          <Plus size={13} /> {t('Add a file')}
        </button>
        <input ref={input} type="file" multiple hidden onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
      </div>
    </section>
  )
}

/** What the view does with keys, by shortcut, as keys.ts names them; and a task to pick and show. */
export type TasksHandle = { act: (id: string) => boolean; show: (id: string) => void; setMode: (mode: TaskMode) => void }

const EMPTY: Record<TaskMode, string> = {
  today: phrase('Nothing is due today.'),
  upcoming: phrase('Nothing is due from tomorrow on.'),
  anytime: phrase('Every task has a day.'),
  lists: phrase('There are no tasks.'),
}

/**
 * The Tasks view: a head that switches between Today, Upcoming, Anytime and Lists and finds tasks by their words, the
 * tasks shown in groups on the left, and the one picked on its page on the right.
 */
export const TasksView = forwardRef<
  TasksHandle,
  {
    data: TaskData | null
    accounts: Account[]
    actions: TaskActions
    onOpenMail: (mail: TaskMail) => void
    onPickList: (task: Task) => void
    onManage: () => void
    onNewList: () => void
    /** What a right-click on a list's heading offers, as a folder's does in the sidebar. */
    listMenu: (list: TaskList) => Command[]
    /** What sizes the list by its edge (see `sash` in App). */
    sash?: Pick<ComponentProps<typeof Sash>, 'min' | 'max' | 'onSize' | 'onDone'>
  }
>(function TasksView({ data, accounts, actions, onOpenMail, onPickList, onManage, onNewList, listMenu, sash }, ref) {
  const key = useKey()
  const [mode, setMode] = useState<TaskMode>('today')
  const [selected, setSelected] = useState<string | null>(null)
  const [finding, setFinding] = useState<string | null>(null)
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null)
  const [listAt, setListAt] = useState<{ list: TaskList; x: number; y: number } | null>(null)
  // The task dragged to put it in another order, in its group, and the task it is over.
  const [dragging, setDragging] = useState<{ id: string; group: string; over: string | null } | null>(null)
  const titleField = useRef<HTMLInputElement | null>(null)
  const findField = useRef<HTMLInputElement | null>(null)
  const list = useRef<HTMLDivElement | null>(null)
  const all = data?.tasks ?? []
  const lists = data?.lists ?? []
  const now = new Date()

  const groups: TaskGroup[] = useMemo(() => {
    const shown = groupsOf(finding?.trim() ? 'lists' : mode, all, lists)
    if (!finding?.trim()) return shown
    return shown.map((g) => ({ ...g, tasks: g.tasks.filter((t) => matches(t, finding)), done: g.done?.filter((t) => matches(t, finding)) })).filter((g) => g.tasks.length || g.done?.length)
  }, [mode, all, lists, finding])
  // The rows the keys go through: each group's tasks, and its done ones while unfolded.
  const rows = groups.flatMap((g) => [...g.tasks, ...(unfolded.has(g.key) || finding?.trim() ? (g.done ?? []) : [])])
  const at = rows.findIndex((t) => t.id === selected)
  const picked = at >= 0 ? rows[at] : null
  // A task that leaves what is shown, done or moved, leaves the one after it picked, where it was.
  const lastAt = useRef(0)
  useEffect(() => {
    if (at >= 0) lastAt.current = at
    else if (rows.length) setSelected(rows[Math.min(lastAt.current, rows.length - 1)].id)
  }, [at, rows])
  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const move = (by: number) => rows.length && setSelected(rows[Math.max(0, Math.min(rows.length - 1, (at < 0 ? 0 : at) + by))].id)
  const switchTo = (next: TaskMode) => (setMode(next), setFinding(null), (lastAt.current = 0), setSelected(null))

  /** ⌥↑ and ⌥↓: the task picked goes up or down its group, but past a task of another day where tasks go by their day. */
  function shift(task: Task, by: number) {
    const group = !finding?.trim() && groups.find((g) => g.tasks.some((t) => t.id === task.id))
    const ids = group && reordered(group.tasks, task.id, { by }, mode)
    if (ids) actions.order(ids)
  }

  /** What a row needs to be dragged to another place in its group, and to have one dropped on it. */
  function dragFor(group: TaskGroup, task: Task): RowDrag {
    if (finding?.trim() || task.done) return {}
    const target = dragging && dragging.group === group.key && dragging.id !== task.id ? reordered(group.tasks, dragging.id, { to: task.id }, mode) : null
    const from = group.tasks.findIndex((t) => t.id === dragging?.id)
    const at = group.tasks.findIndex((t) => t.id === task.id)
    return {
      over: dragging?.over === task.id && target ? (from > at ? 'above' : 'below') : undefined,
      dragged: dragging?.id === task.id,
      handlers: {
        draggable: true,
        onDragStart: (e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', task.title)
          setDragging({ id: task.id, group: group.key, over: null })
        },
        onDragOver: (e) => {
          if (!target) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          if (dragging?.over !== task.id) setDragging((d) => d && { ...d, over: task.id })
        },
        onDragLeave: () => setDragging((d) => (d?.over === task.id ? { ...d, over: null } : d)),
        onDrop: (e) => {
          e.preventDefault()
          if (target) actions.order(target)
          setDragging(null)
        },
        onDragEnd: () => setDragging(null),
      },
    }
  }

  /** Tab: the task picked becomes a step of the task above it, in its list, where the list keeps steps. */
  function makeStep(task: Task) {
    if (lists.find((l) => l.id === task.list)?.keeps.steps === false) return
    const above = rows.slice(0, at).findLast((t) => !t.parent && t.list === task.list && t.id !== task.id)
    if (!above) return
    if (all.some((t) => t.parent === task.id)) return
    actions.change(task, { parent: above.id })
  }

  useImperativeHandle(ref, () => ({
    act(id) {
      const task = picked
      switch (id) {
        case 'task-next':
          return move(1), true
        case 'task-previous':
          return move(-1), true
        case 'task-open':
          titleField.current?.focus()
          return Boolean(task)
        case 'task-done':
          if (task) actions.toggleDone(task)
          return Boolean(task)
        case 'task-due':
          if (task) actions.pickDue(task)
          return Boolean(task)
        case 'task-list':
          if (task && !task.parent) onPickList(task)
          return Boolean(task)
        case 'task-delete':
          if (task) actions.remove(task)
          return Boolean(task)
        case 'task-important':
          if (task) actions.change(task, { important: !task.important })
          return Boolean(task)
        case 'task-mail':
          if (task?.mail) onOpenMail(task.mail)
          return Boolean(task?.mail)
        case 'task-menu': {
          // At the task picked, below its title, as a right-click on it would be.
          const at = list.current?.querySelector('[data-selected] .task-title')?.getBoundingClientRect()
          if (task) setMenu({ task, x: at ? at.left : 0, y: at ? at.bottom : 0 })
          return Boolean(task)
        }
        case 'task-step':
          if (task) makeStep(task)
          return Boolean(task)
        case 'task-up':
        case 'task-down':
          if (task && !task.done) shift(task, id === 'task-up' ? -1 : 1)
          return Boolean(task)
        case 'task-new':
          actions.create(mode === 'lists' && task ? { list: task.list } : {})
          return true
        case 'task-find':
          setFinding((f) => f ?? '')
          setTimeout(() => findField.current?.focus())
          return true
        case 'task-close':
          if (finding === null) return false
          setFinding(null)
          return true
        case 'tasks-today':
        case 'tasks-upcoming':
        case 'tasks-anytime':
        case 'tasks-lists':
          switchTo(id.slice(6) as TaskMode)
          return true
      }
      return false
    },
    show(id) {
      const task = all.find((t) => t.id === id)
      if (task && !groupsOf(mode, all, lists).some((g) => g.tasks.some((t) => t.id === id))) setMode('lists')
      setSelected(id)
    },
    setMode: switchTo,
  }))

  const fold = (key: string) => setUnfolded((u) => (u.has(key) ? new Set([...u].filter((k) => k !== key)) : new Set([...u, key])))
  const heading = finding !== null ? t('Find') : t(TASK_MODES.find((m) => m.mode === mode)!.label)
  const subtitle =
    finding !== null ? null : mode === 'today' ? now.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }) : mode === 'upcoming' ? t('from tomorrow') : mode === 'anytime' ? t('without a day') : tn(lists.length, '{n} list', '{n} lists')
  const shownCount = groups.reduce((n, g) => n + g.tasks.length, 0)

  return (
    <div className="tasks-view">
      <header className="tasks-head">
        <h1>
          {heading} {subtitle && <span className="muted">{subtitle}</span>}
        </h1>
        {finding !== null ? (
          <label className="search tasks-find">
            <Search size={15} />
            <input
              ref={findField}
              autoFocus
              aria-label={t('Find tasks')}
              placeholder={t('Find tasks by their words')}
              value={finding}
              onChange={(e) => setFinding(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), setFinding(null))
                else if (e.key === 'Enter' || e.key === 'ArrowDown') (e.preventDefault(), e.currentTarget.blur())
              }}
            />
            <button className="icon small" title={titled(t('Close'), 'Esc')} aria-label={t('Close')} onClick={() => setFinding(null)}>
              <X size={14} />
            </button>
          </label>
        ) : (
          <div className="segmented" role="group" aria-label={t('Show')}>
            {TASK_MODES.map((m) => (
              <button key={m.mode} aria-pressed={mode === m.mode} title={titled(t(m.label), key(`tasks-${m.mode}`))} onClick={() => switchTo(m.mode)}>
                {t(m.label)}
              </button>
            ))}
          </div>
        )}
        {finding === null && (
          <button className="icon" title={titled(t('Find tasks'), key('task-find'))} aria-label={t('Find tasks')} onClick={() => (setFinding(''), setTimeout(() => findField.current?.focus()))}>
            <Search size={16} />
          </button>
        )}
        <button className="icon" title={t('Manage task lists')} aria-label={t('Manage task lists')} onClick={onManage}>
          <Settings2 size={16} />
        </button>
      </header>
      {!data ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : (
        <div className="tasks-body">
          <div className="tasks-list" ref={list} role="listbox" aria-label={t('Tasks')}>
            {groups.map((g) => (
              <div key={g.key} className="task-group-block">
                {(groups.length > 1 || mode !== 'anytime') && (
                  <div className={g.late ? 'task-group late' : 'task-group'} onContextMenu={g.list ? (e) => (e.preventDefault(), setListAt({ list: g.list!, x: e.clientX, y: e.clientY })) : undefined}>
                    {g.list ? (
                      <span className="list-tag" style={listStyle(listColor(g.list, accounts))}>
                        {listName(g.list, accounts)}
                      </span>
                    ) : (
                      g.label
                    )}{' '}
                    <span className="muted">{g.detail ?? (g.tasks.length || '')}</span>
                    {g.list?.waiting ? (
                      <span className="muted" title={t('What you change in it waits until its server can be reached.')}>
                        {' '}
                        {t('changes waiting')}
                      </span>
                    ) : (
                      g.list?.error && <span className="danger" title={g.list.error}> {t('could not be fetched')}</span>
                    )}
                  </div>
                )}
                {g.tasks.map((t) => (
                  <TaskRow key={t.id} task={t} steps={stepsOf(all, t.id)} lists={lists} accounts={accounts} showList={mode !== 'lists' && !finding} selected={t.id === selected} onSelect={() => setSelected(t.id)} onOpen={() => (setSelected(t.id), setTimeout(() => titleField.current?.focus()))} onToggle={() => actions.toggleDone(t)} onMenu={(x, y) => setMenu({ task: t, x, y })} drag={dragFor(g, t)} />
                ))}
                {!g.tasks.length && mode === 'lists' && !finding && <div className="task-none muted">{t('Nothing to do here.')}</div>}
                {g.done && g.done.length > 0 && !finding?.trim() && (
                  <button className="task-folded" aria-expanded={unfolded.has(g.key)} onClick={() => fold(g.key)}>
                    {unfolded.has(g.key) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    {mode === 'today' ? tn(g.done.length, '{n} done today', '{n} done today') : tn(g.done.length, '{n} done', '{n} done')}
                  </button>
                )}
                {(unfolded.has(g.key) || finding?.trim()) &&
                  g.done?.map((t) => <TaskRow key={t.id} task={t} steps={stepsOf(all, t.id)} lists={lists} accounts={accounts} showList={mode !== 'lists'} selected={t.id === selected} onSelect={() => setSelected(t.id)} onOpen={() => setSelected(t.id)} onToggle={() => actions.toggleDone(t)} onMenu={(x, y) => setMenu({ task: t, x, y })} />)}
              </div>
            ))}
            {mode === 'lists' && !finding && (
              <button className="ghost small tasks-new-list" onClick={onNewList}>
                <Plus size={14} /> {t('New list')}
              </button>
            )}
            {!shownCount && !rows.length && (
              <div className="tasks-empty">
                <p>{finding?.trim() ? t('No task has those words.') : t(EMPTY[mode])}</p>
                {!finding && (
                  <button className="ghost" onClick={() => actions.create()}>
                    <Plus size={14} /> {t('New task')} {key('task-new') && <kbd>{key('task-new')}</kbd>}
                  </button>
                )}
              </div>
            )}
          </div>
          {sash && <Sash label="tasks" sizes="before" {...sash} />}
          {listAt && <ContextMenu x={listAt.x} y={listAt.y} items={listMenu(listAt.list)} onClose={() => setListAt(null)} />}
          {menu && <TaskMenu {...menu} lists={lists} actions={{ ...actions, pickList: onPickList, openMail: onOpenMail }} onClose={() => setMenu(null)} />}
          <div className="tasks-detail">
            {picked ? (
              <TaskPage key={picked.id} task={picked} all={all} lists={lists} accounts={accounts} actions={actions} titleField={titleField} onOpenMail={onOpenMail} onPickList={onPickList} />
            ) : (
              <div className="empty">
                <span>{rows.length ? t('Pick a task to see it here') : ''}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
})

/** Above a conversation with a task: a ring to tick it off, the task and when it is due, and the way to it in Tasks. */
export function TaskStrip({ task, lists, actions, onOpen }: { task: Task; lists: TaskList[]; actions: TaskActions; onOpen: () => void }) {
  const key = useKey()
  const now = new Date()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  return (
    <div className="task-strip" role="note" aria-label={t('Task: {title}', { title: task.title })} onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY }))}>
      {menu && <TaskMenu task={task} lists={lists} actions={actions} {...menu} onOpen={onOpen} onClose={() => setMenu(null)} />}
      <Tick task={task} onToggle={() => actions.toggleDone(task)} />
      <span className="what">
        <strong>{task.title}</strong>
        {task.due && <span className={late(task, now) ? 'due late' : 'due'}>{t('due {when}', { when: dueText(task.due, now, { full: true, inSentence: true }) })}</span>}
      </span>
      <button className="ghost" title={titled(t('Open in Tasks'), key('tasks'))} onClick={onOpen}>
        {t('Open in Tasks')}
      </button>
    </div>
  )
}


/**
 * A day's tasks in the calendar or the day beside the mail, above its hours with the events of the whole day: each with
 * its ring to tick it off, and a click shows it in Tasks.
 */
export function DayTasks({ day, data, accounts, actions, onOpen }: { day: Date; data: TaskData | null; accounts: Account[]; actions: TaskActions; onOpen: (task: Task) => void }) {
  const now = new Date()
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null)
  const shown = tasksOnDay(data?.tasks ?? [], day, now)
  if (!shown.length) return null
  return (
    <>
      {menu && <TaskMenu {...menu} lists={data?.lists ?? []} actions={actions} onOpen={() => onOpen(menu.task)} onClose={() => setMenu(null)} />}
      {shown.map((task) => (
        <div
          key={task.id}
          className="day-task"
          data-done={task.done ? '' : undefined}
          style={listStyle(listColor(data?.lists.find((l) => l.id === task.list), accounts))}
          onContextMenu={(e) => (e.preventDefault(), e.stopPropagation(), setMenu({ task, x: e.clientX, y: e.clientY }))}
        >
          <Tick task={task} onToggle={() => actions.toggleDone(task)} size="step" />
          <button className={late(task, now) ? 'day-task-title late' : 'day-task-title'} title={task.due ? `${task.title} · ${dueText(task.due, now, { full: true })}` : task.title} onClick={() => onOpen(task)}>
            {task.due && task.due.length > 10 && !late(task, now) && <span className="muted">{dueText(task.due, now)} </span>}
            {task.title}
          </button>
        </div>
      ))}
    </>
  )
}
