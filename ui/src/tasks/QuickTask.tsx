import { CirclePlus, Mail, Repeat, Star } from 'lucide-react'
import { useMemo, useState } from 'react'
import { QuickLine, QuickRead, type Sent } from '../components/QuickLine'
import { t, tx } from '../i18n'
import { shown } from '../keys'
import { parseTask } from '../typedTimes'
import { dueOf, dueText, lastList, listFor, listName, repeatsOf } from './tasks'
import { colorOf } from '../calendar/calendar'
import { DueIcon } from './TaskPage'
import type { NewTask } from './taskActions'
import type { Account } from '../../../server/api/accounts.js'
import type { TaskFields, TaskList } from '../../../server/api/tasks.js'
import { tooLong } from '../../../server/tasks/limits.ts'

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
  const list = (from.list && lists.find((l) => l.id === from.list && l.writable)) || listFor(lists, { accountId: from.mail?.accountId, last: lastList() })
  const line = useMemo(() => parseTask(text), [text])
  const keepsTime = list?.keeps.time !== false
  // The day or time typed in the line, else the one the task came with.
  const due = line.due ? dueOf({ ...line, timed: line.timed && keepsTime }) : (from.due ?? null)

  async function send(how: Sent) {
    if (!list) return
    if (!line.title.trim()) throw new Error(t('Give the task a name, as “Send Anna the contract friday”.'))
    const refused = tooLong(list.kind, { title: line.title, notes: from.notes })
    if (refused) throw new Error(t(refused.text, refused.values))
    const then = how === 'tab' ? 'show' : how === 'command' && from.andDone ? 'done' : 'close'
    await onMake(list.id, { title: line.title, due, important: line.important, ...(from.notes && { notes: from.notes }), ...(line.repeat && { repeat: line.repeat }) }, then)
    onClose()
  }

  return (
    <QuickLine
      className="quick-task"
      icon={<CirclePlus size={16} />}
      label={from.mail ? t('New task from this conversation') : t('New task')}
      placeholder={t('New task… “Send Anna the contract friday 10:00 !”')}
      text={text}
      selected
      hint={(enter) => (
        <>
          {tx('{enter} in {list}', { enter, list: listName(list ?? undefined, accounts) })}
          {from.andDone && (
            <>
              {' '}
              · <kbd>{shown('⌘↵')}</kbd> {from.andDone.label}
            </>
          )}{' '}
          · {tx('{tab} to open it in Tasks', { tab: <kbd key="k">Tab</kbd> })}
        </>
      )}
      onText={setText}
      onSend={send}
      onClose={onClose}
    >
      <QuickRead
        color={colorOf(list ?? undefined, accounts)}
        what={
          <>
            {line.important && list?.keeps.important !== false && <span className="important">!</span>}
            {line.title || <span className="muted">{t('Untitled task')}</span>}
          </>
        }
      >
        <span className="muted">
          <DueIcon due={due} size={12} /> {due ? dueText(due) : t('No day')}
          {line.timed && !keepsTime && ` · ${t('{list} keeps the day alone', { list: listName(list ?? undefined, accounts) })}`}
        </span>
        {line.repeat && (
          <span className="muted">
            <Repeat size={12} /> {list?.keeps.repeat === false ? t('{list} keeps no repeats', { list: listName(list, accounts) }) : repeatsOf({ due }, line.repeat)}
          </span>
        )}
        {line.important && list?.keeps.important === false && (
          <span className="muted">
            <Star size={12} /> {t('{list} keeps no stars', { list: listName(list, accounts) })}
          </span>
        )}
      </QuickRead>
      {from.notes && <div className="palette-item muted small quick-task-notes">{from.notes}</div>}
      {from.mail && (
        <div className="palette-item quick-task-mail">
          <Mail size={13} />
          <span>{tx('Linked to {subject}', { subject: <strong key="s">{from.mail.subject || t('the conversation')}</strong> })}</span>
        </div>
      )}
    </QuickLine>
  )
}
