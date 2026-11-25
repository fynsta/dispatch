import { ListChecks, Mail, Paperclip, Repeat, Star } from 'lucide-react'
import type { HTMLAttributes } from 'react'
import { t, tn } from '../i18n'
import { clock } from '../times'
import { timed } from '../../../server/tasks/due.ts'
import { firstLineOf } from '../../../server/mail/markdown.ts'
import { titled, useKey } from '../keys'
import { ListRow } from '../list/EntryList'
import { DueIcon, listStyle, Tick } from './TaskPage'
import { dueDay, dueText, late, listName, repeatsOf, starrable } from './tasks'
import { colorOf } from '../placing'
import { dayKey, startOfDay } from '../../../server/text/dates.ts'
import type { Account } from '../../../server/api/accounts.js'
import type { Task, TaskList } from '../../../server/api/tasks.js'

/** Drag-to-reorder state of a row: its drag handlers, and where a task dragged over it would land. */
export type RowDrag = { handlers?: Pick<HTMLAttributes<HTMLDivElement>, 'draggable' | 'onDragStart' | 'onDragOver' | 'onDragLeave' | 'onDrop' | 'onDragEnd'>; over?: 'above' | 'below'; dragged?: boolean }

/**
 * A task as a row of Tasks' list: tick ring, title and star, the first line of the notes, and below it the due date,
 * list, steps and source mail.
 */
export function TaskRow({
  id,
  task,
  steps,
  lists,
  accounts,
  showList,
  selected,
  checked,
  selecting,
  onClick,
  onCheck,
  onOpen,
  onToggle,
  onStar,
  onMenu,
  drag = {},
}: {
  id: string
  task: Task
  steps: Task[]
  lists: TaskList[]
  accounts: Account[]
  showList: boolean
  selected: boolean
  checked: boolean
  selecting: boolean
  onClick: () => void
  onCheck: (range: boolean) => void
  onOpen: () => void
  onToggle: () => void
  onStar: () => void
  onMenu: (x: number, y: number) => void
  drag?: RowDrag
}) {
  const key = useKey()
  const list = lists.find((l) => l.id === task.list)
  const now = new Date()
  const today = dueDay(task)?.getTime() === startOfDay(now).getTime()
  const doneSteps = steps.filter((s) => s.done).length
  const line = firstLineOf(task.notes)
  return (
    <ListRow
      id={id}
      className="task"
      selected={selected}
      checked={checked}
      selecting={selecting}
      onClick={onClick}
      onCheck={onCheck}
      onMenu={onMenu}
      onDoubleClick={onOpen}
      data-done={task.done ? '' : undefined}
      data-over={drag.over}
      data-dragging={drag.dragged || undefined}
      {...drag.handlers}
    >
      <Tick task={task} onToggle={onToggle} />
      <span className="task-title">{task.title}</span>
      {starrable([task], lists) && !task.done && (
        <button className="task-row-star" aria-pressed={task.important} aria-label={t('Star')} title={titled(task.important ? t('Unstar') : t('Star'), key('task-important'))} onClick={(e) => (e.stopPropagation(), onStar())}>
          <Star size={14} className={task.important ? 'star' : undefined} />
        </button>
      )}
      {line && <span className="task-notes-line">{line}</span>}
      <span className="task-about">
        {task.done ? (
          <span>{t('Done {when}', { when: dueText(dayKey(new Date(task.done)), now, { inSentence: true }) })}</span>
        ) : (
          task.due && (
            <span className={['due', late(task, now) && 'late', today && !late(task, now) && 'today'].filter(Boolean).join(' ')}>
              <DueIcon due={task.due} size={12} />
              {today && timed(task) ? clock(new Date(task.due)) : dueText(task.due, now)}
            </span>
          )
        )}
        {showList && (
          <span className="list-tag" style={listStyle(colorOf(list, accounts))}>
            {listName(list, accounts)}
          </span>
        )}
        {task.repeat && !task.done && (
          <span title={repeatsOf(task, task.repeat)}>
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
    </ListRow>
  )
}
