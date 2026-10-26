import { Bell, CalendarDays, CirclePlus, Clock, Mail, Repeat } from 'lucide-react'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { api, type Account, type Task, type TaskFields, type TaskFile, type TaskList, type TaskMail } from '../api'
import { has } from '../../../server/fold.js'
import { read as readFile } from '../compose/Composer'
import { addDays, dayKey, startOfDay } from '../calendar/calendar'
import { t, tn, tx } from '../i18n'
import { shown } from '../keys'
import { dueDay, dueOf, dueText, listColor, listFor, listName, repeatText, withOrder } from './tasks'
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
    // Remembering the list is a convenience only.
  }
}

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
export function DuePicker({ task, onPick, onClose }: { task: Task; onPick: (due: string | null) => void; onClose: () => void }) {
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
export function RepeatPicker({ task, onPick, onClose }: { task: Task; onPick: (repeat: string | null) => void; onClose: () => void }) {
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
