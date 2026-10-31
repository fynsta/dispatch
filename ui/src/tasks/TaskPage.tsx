import { Bell, CalendarDays, Check, Clock, FolderInput, GripVertical, Mail, Paperclip, Plus, Repeat, Star, Trash2, UserRound, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react'
import { taskFileUrl, type Account, type Task, type TaskFile, type TaskList, type TaskMail } from '../api'
import { Editor } from '../compose/Editor'
import { carriesFiles } from '../compose/Composer'
import { Avatar } from '../components/Avatar'
import { Action } from '../mail/Toolbar'
import { size } from '../mail/reading'
import { locale, t, tn } from '../i18n'
import { composingKey, titled, useKey } from '../keys'
import { dueText, late, listColor, listName, reordered, repeatText, stepsOf } from './tasks'
import type { TaskActions } from './TasksView'

/*
 * A task on its page, as the Tasks view shows the one picked: the buttons over it, its title and fields, its notes, steps,
 * files and the conversation it came from. Its ring and its list's color are the rows' too.
 */

export const listStyle = (color: string) => ({ '--list': color }) as CSSProperties

/** The ring a task is ticked in, filled once done. */
export function Tick({ task, onToggle, size = 'row' }: { task: Pick<Task, 'done' | 'title'>; onToggle: () => void; size?: 'row' | 'page' | 'step' }) {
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

/** Whether tasks can be starred: those of lists that keep it, and no step. */
export const starrable = (tasks: Task[], lists: TaskList[]) => tasks.length > 0 && tasks.every((task) => !task.parent && lists.find((l) => l.id === task.list)?.keeps.important !== false)

/**
 * What is done to the tasks picked, in the window's head as it is to a conversation: clearing several picked, then done,
 * another day, star, another list, repeat, remind, its conversation and delete, each with its key; those for one task
 * alone where one is picked.
 */
export function TaskTools({ tasks, lists, actions, onPickList, onOpenMail, onClear }: { tasks: Task[]; lists: TaskList[]; actions: TaskActions; onPickList: (tasks: Task[]) => void; onOpenMail: (mail: TaskMail) => void; onClear?: () => void }) {
  const key = useKey()
  const one = tasks.length === 1 ? tasks[0] : null
  const list = one && lists.find((l) => l.id === one.list)
  const own = Boolean(one && !one.parent)
  const done = tasks.length > 0 && tasks.every((task) => task.done)
  const starred = tasks.length > 0 && tasks.every((task) => task.important)
  return (
    <>
      {onClear && (
        <>
          <Action icon={<X size={18} />} label={t('Clear')} keys="Esc" onClick={onClear} />
          <span className="divider" />
        </>
      )}
      <Action icon={<Check size={18} />} label={done ? t('Not done') : t('Done')} keys={key('task-done')} disabled={!tasks.length} onClick={() => actions.toggleDone(tasks)} />
      <Action icon={<Clock size={18} />} label={t('Another day…')} keys={key('task-due')} disabled={!tasks.length} onClick={() => actions.pickDue(tasks)} />
      <Action icon={<Star size={18} className={starred ? 'star' : undefined} />} label={starred ? t('Unstar') : t('Star')} keys={key('task-important')} disabled={!starrable(tasks, lists)} onClick={() => actions.star(tasks, !starred)} />
      <Action icon={<FolderInput size={18} />} label={t('Move to another list…')} keys={key('task-list')} disabled={!tasks.length || tasks.some((task) => task.parent)} onClick={() => onPickList(tasks)} />
      <Action icon={<Repeat size={18} />} label={t('Repeat…')} keys={key('task-repeat')} disabled={!own || list?.keeps.repeat === false} onClick={() => one && actions.pickRepeat(one)} />
      <Action icon={<Bell size={18} />} label={t('Remind…')} keys={key('task-remind')} disabled={!own || list?.keeps.reminder === false} onClick={() => one && actions.pickRemind(one)} />
      {one?.mail && <Action icon={<Mail size={18} />} label={t('Open the conversation')} keys={key('task-mail')} onClick={() => onOpenMail(one.mail!)} />}
      <span className="divider" />
      <Action icon={<Trash2 size={18} />} label={t('Delete')} keys={key('task-delete')} disabled={!tasks.length} onClick={() => actions.remove(tasks)} />
    </>
  )
}

/** The task picked, on a page: its title, when it is due, its list, its notes, its steps and the mail it came from. */
export function TaskPage({
  task,
  all,
  lists,
  accounts,
  actions,
  titleField,
  onOpenMail,
  onPickList,
  onPerson,
  onClose,
}: {
  task: Task
  all: Task[]
  lists: TaskList[]
  accounts: Account[]
  actions: TaskActions
  titleField: RefObject<HTMLInputElement | null>
  onOpenMail: (mail: TaskMail) => void
  onPickList: (tasks: Task[]) => void
  /** Whom the mail is from, shown in People. */
  onPerson?: (address: string) => void
  onClose: () => void
}) {
  const key = useKey()
  const list = lists.find((l) => l.id === task.list)
  const [title, setTitle] = useState(task.title)
  useEffect(() => setTitle(task.title), [task.id, task.title])

  const saveTitle = () => {
    if (title.trim() && title.trim() !== task.title) actions.change(task, { title: title.trim() })
    else setTitle(task.title)
  }
  const now = new Date()

  return (
    <article className="task-page" aria-label={task.title}>
      <div className="task-heading">
        <Tick task={task} onToggle={() => actions.toggleDone(task)} size="page" />
        <input ref={titleField} className="task-title-input" aria-label={t('Title')} value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle} onKeyDown={(e) => leave(e, saveTitle)} />
        {starrable([task], lists) && (
          <button className="icon task-star" aria-pressed={task.important} aria-label={t('Star')} title={titled(task.important ? t('Unstar') : t('Star'), key('task-important'))} onClick={() => actions.star([task], !task.important)}>
            <Star size={18} className={task.important ? 'star' : undefined} />
          </button>
        )}
        <button className="icon task-close" aria-label={t('Close')} title={titled(t('Close'), 'Esc')} onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <div className="task-fields">
        <button className={task.due && late(task, now) ? 'task-field late' : 'task-field'} title={titled(t('When it is due'), key('task-due'))} onClick={() => actions.pickDue(task)}>
          {task.due && task.due.length > 10 ? <Clock size={13} /> : <CalendarDays size={13} />}
          {task.due ? dueText(task.due, now, { full: true }) : <span className="muted">{t('No day')}</span>}
        </button>
        <button className="task-field" title={titled(t('Move to another list'), key('task-list'))} disabled={Boolean(task.parent)} onClick={() => onPickList([task])}>
          <span className="list-tag" style={listStyle(listColor(list, accounts))}>
            {listName(list, accounts)}
          </span>
        </button>
        {list?.keeps.repeat !== false && !task.parent && (
          <button className="task-field" title={titled(t('How it repeats'), key('task-repeat'))} onClick={() => actions.pickRepeat(task)}>
            <Repeat size={13} />
            {task.repeat ? repeatText(task.repeat) : <span className="muted">{t('Doesn’t repeat')}</span>}
          </button>
        )}
        {list?.keeps.reminder !== false && !task.parent && (
          <button className="task-field" title={titled(t('When to remind'), key('task-remind'))} onClick={() => actions.pickRemind(task)}>
            <Bell size={13} />
            {task.remind ? dueText(task.remind, now, { full: true }) : <span className="muted">{t('No reminder')}</span>}
          </button>
        )}
      </div>

      <Notes task={task} actions={actions} />

      {!task.parent && list?.keeps.steps !== false && <Steps task={task} steps={stepsOf(all, task.id)} actions={actions} />}

      {!task.parent && <Files task={task} keeps={list?.keeps.files !== false} listName={listName(list, accounts)} actions={actions} />}

      {task.mail && (
        <section className="task-section">
          <h3>{t('From the conversation')}</h3>
          <button className="task-mail" title={titled(t('Open the conversation'), key('task-mail'))} onClick={() => onOpenMail(task.mail!)}>
            {task.mail.from ? <Avatar person={{ name: task.mail.from, address: '' }} small /> : <Mail size={15} />}
            <strong>{task.mail.subject || t('The conversation it was made from')}</strong>
            {task.mail.date && <time>{new Date(task.mail.date).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}</time>}
            <span className="muted">{task.mail.from ? t('From {name}', { name: task.mail.from }) : t('Opens where it is now')}</span>
          </button>
          {task.mail.address && onPerson && (
            <button className="ghost task-person" title={t('Show in People')} onClick={() => onPerson(task.mail!.address!)}>
              <UserRound size={15} /> {t('{name} in People', { name: task.mail.from || task.mail.address })}
            </button>
          )}
        </section>
      )}

      {(list?.waiting || list?.error) && (
        <p className="task-source">{list.waiting ? <span className="muted">{t('What you change in it waits until its server can be reached.')}</span> : <span className="danger">{list.error}</span>}</p>
      )}
    </article>
  )
}

/** Esc leaves a field for the list's keys, ↵ in a line too, saving it. */
function leave(e: KeyboardEvent<HTMLElement>, save: () => void) {
  if (composingKey(e)) return
  if (e.key === 'Escape' || (e.key === 'Enter' && e.currentTarget.tagName === 'INPUT')) {
    e.preventDefault()
    e.stopPropagation()
    save()
    ;(e.currentTarget as HTMLElement).blur()
  }
}

/** A task's notes, formatted as mail is written, as tall as they are; a link in them opens with a click. */
function Notes({ task, actions }: { task: Task; actions: TaskActions }) {
  const [notes, setNotes] = useState(task.notes)
  useEffect(() => setNotes(task.notes), [task.id, task.notes])
  const save = () => notes.trim() !== task.notes.trim() && actions.change(task, { notes })
  return (
    <section className="task-section">
      <h3>{t('Notes')}</h3>
      <div className="task-notes">
        <Editor
          value={notes}
          onChange={setNotes}
          tools={false}
          label={t('Notes')}
          placeholder={t('Add notes')}
          onBlur={save}
          onKeyDown={(e, area) => e.key === 'Escape' && (e.preventDefault(), area.blur())}
          onMouseDown={(e) => {
            const link = (e.target as HTMLElement).closest('a[href]')
            if (!link) return
            e.preventDefault()
            window.open(link.getAttribute('href')!, '_blank', 'noreferrer')
          }}
        />
      </div>
    </section>
  )
}

/**
 * A task's steps, each a line to tick, change and delete: ↵ goes to the next, ⌫ in an empty one deletes it, ↑ and ↓ go
 * through them, ⌥↑ and ⌥↓ or dragging put them in another order, ⇧Tab makes one a task of its own. Lines pasted at the
 * foot are a step each.
 */
function Steps({ task, steps, actions }: { task: Task; steps: Task[]; actions: TaskActions }) {
  const [adding, setAdding] = useState('')
  const lines = useRef(new Map<string, HTMLInputElement>())
  const foot = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState<{ id: string; over: string | null } | null>(null)

  const focus = (at: number) => setTimeout(() => (at >= steps.length || at < 0 ? foot.current : lines.current.get(steps[at].id))?.focus())
  const add = async (titles: string[]) => {
    for (const title of titles.map((s) => s.trim()).filter(Boolean)) await actions.addStep(task, title)
  }
  const shift = (at: number, by: number) => {
    const ids = reordered(steps, steps[at].id, { by }, 'lists')
    if (ids) (actions.order(ids), focus(at + by))
  }

  return (
    <section className="task-section" aria-label={t('Steps')}>
      <h3>
        {t('Steps')} {steps.length > 0 && <span className="muted">{steps.filter((s) => s.done).length}/{steps.length}</span>}
      </h3>
      {steps.map((s, at) => {
        const target = dragging && dragging.id !== s.id ? reordered(steps, dragging.id, { to: s.id }, 'lists') : null
        const from = steps.findIndex((x) => x.id === dragging?.id)
        return (
          <div
            key={s.id}
            className="step"
            data-done={s.done ? '' : undefined}
            data-over={dragging?.over === s.id && target ? (from > at ? 'above' : 'below') : undefined}
            data-dragging={dragging?.id === s.id || undefined}
            onDragOver={(e) => target && (e.preventDefault(), dragging?.over !== s.id && setDragging((d) => d && { ...d, over: s.id }))}
            onDrop={(e) => (e.preventDefault(), target && actions.order(target), setDragging(null))}
          >
            <span
              className="step-grip"
              draggable
              aria-hidden
              onDragStart={(e) => (e.dataTransfer.setData('text/plain', s.title), (e.dataTransfer.effectAllowed = 'move'), setDragging({ id: s.id, over: null }))}
              onDragEnd={() => setDragging(null)}
            >
              <GripVertical size={12} />
            </span>
            <Tick task={s} onToggle={() => actions.toggleDone(s)} size="step" />
            <StepLine
              step={s}
              actions={actions}
              field={(el) => (el ? lines.current.set(s.id, el) : lines.current.delete(s.id))}
              onKey={(e, value) => {
                if (e.key === 'ArrowUp' && e.altKey) shift(at, -1)
                else if (e.key === 'ArrowDown' && e.altKey) shift(at, 1)
                else if (e.key === 'ArrowUp') focus(at - 1 < 0 ? 0 : at - 1)
                else if (e.key === 'ArrowDown' || e.key === 'Enter') focus(at + 1)
                else if (e.key === 'Backspace' && !value) (actions.remove(s), focus(at - 1 < 0 ? 1 : at - 1))
                else if (e.key === 'Tab' && e.shiftKey) void actions.change(s, { parent: null })
                else return false
                return true
              }}
            />
            <button className="icon small" title={t('Delete the step')} aria-label={t('Delete {title}', { title: s.title })} onClick={() => actions.remove(s)}>
              <X size={12} />
            </button>
          </div>
        )
      })}
      <label className="step add">
        <Plus size={14} />
        <input
          ref={foot}
          aria-label={t('Add a step')}
          placeholder={t('Add a step')}
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text/plain')
            if (!text.includes('\n')) return
            e.preventDefault()
            add(`${adding}${text}`.split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ x]?\])\s+/i, '')))
            setAdding('')
          }}
          onKeyDown={(e) => {
            if (composingKey(e)) return
            if (e.key === 'Enter' && adding.trim()) {
              e.preventDefault()
              add([adding])
              setAdding('')
            } else if (e.key === 'ArrowUp' && steps.length) (e.preventDefault(), focus(steps.length - 1))
            else leave(e, () => setAdding(''))
          }}
        />
      </label>
    </section>
  )
}

/** A step's title, to change where it is; saved as it is left. */
function StepLine({ step, actions, field, onKey }: { step: Task; actions: TaskActions; field: (el: HTMLInputElement | null) => void; onKey: (e: KeyboardEvent<HTMLInputElement>, value: string) => boolean }) {
  const [title, setTitle] = useState(step.title)
  useEffect(() => setTitle(step.title), [step.title])
  const save = () => (title.trim() && title.trim() !== step.title ? void actions.change(step, { title: title.trim() }) : setTitle(step.title))
  return (
    <input
      ref={field}
      className="step-title"
      aria-label={t('Step')}
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => title.trim() && save()}
      onKeyDown={(e) => {
        if (composingKey(e)) return
        if (e.key === 'Escape') return leave(e, save)
        if (!onKey(e, title)) return
        e.preventDefault()
        e.stopPropagation()
      }}
    />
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
      className={['task-section', 'task-files', over && 'taking-files'].filter(Boolean).join(' ')}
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
        {task.attachments.map((f: TaskFile) => (
          <span key={f.id} className="attachment">
            <a className="file" href={taskFileUrl(f.id)} download={f.name}>
              <Paperclip size={14} /> {f.name} <span className="muted">{f.adding ? t('{size}, being added', { size: size(f.size) }) : size(f.size)}</span>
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

/** What shows in the page's place with several tasks picked. */
export function Picked({ tasks }: { tasks: Task[] }) {
  return (
    <div className="empty task-picked">
      <span>{tn(tasks.length, '{n} task selected', '{n} tasks selected')}</span>
    </div>
  )
}
