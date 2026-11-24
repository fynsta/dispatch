import { useEffect, useRef } from 'react'
import { CalendarDays, Circle, CircleCheck, User } from 'lucide-react'
import { t } from '../i18n'
import { shortDate, spanText } from '../times'
import { useAppearance } from '../appearance'
import { SenderAvatar } from '../components/Avatar'
import { dueText, listName } from '../tasks/tasks'
import { displayName } from '../../../server/text/addresses.ts'
import { msOf } from '../../../server/text/dates.ts'
import type { Other } from './results'
import type { Account } from '../../../server/api/accounts.js'
import type { TaskList } from '../../../server/api/tasks.js'

const KIND = { event: CalendarDays, task: CircleCheck, person: User }

/**
 * An event, task or person a search found, as a row of the mail list: the same places for what it is, its title, a
 * line about it and its date, with what it is in the dot's place and, in comfortable rows, the picture's.
 */
export function ResultRow({ other, selected, lists, accounts, onOpen }: { other: Other; selected: boolean; lists: TaskList[]; accounts: Account[]; onOpen: () => void }) {
  const { density = 'comfortable' } = useAppearance()
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => void (selected && row.current?.scrollIntoView?.({ block: 'nearest' })), [selected])
  const now = new Date()
  const Kind = KIND[other.kind]
  const { title, about, when, past } = describe(other, now, lists, accounts)
  return (
    <div
      ref={row}
      className={['list-row', 'result-row', past && 'past'].filter(Boolean).join(' ')}
      role="option"
      aria-selected={selected}
      aria-label={[title, about, when].filter(Boolean).join(', ')}
      data-selected={selected || undefined}
      onClick={onOpen}
    >
      <span className="pick">
        <Kind size={13} aria-hidden />
      </span>
      {density === 'comfortable' && <Lead other={other} />}
      <span className="sender">{title}</span>
      <span className="line">
        <span className="snippet">{about}</span>
      </span>
      <span className="row-end">
        <span className="date">{when}</span>
        <span className="star-slot" />
      </span>
    </div>
  )
}

/** What a comfortable row shows in the picture's place: the event's day, a task's circle, the person's picture. */
function Lead({ other }: { other: Other }) {
  if (other.kind === 'person') return <SenderAvatar person={{ name: other.person.name, address: other.person.address }} small />
  if (other.kind === 'task') return <span className="avatar result-lead">{other.task.done ? <CircleCheck size={18} /> : <Circle size={18} />}</span>
  const day = new Date(msOf(other.event.start))
  return (
    <span className="avatar result-lead result-day">
      <small>{day.toLocaleDateString(undefined, { weekday: 'short' })}</small>
      {day.getDate()}
    </span>
  )
}

function describe(other: Other, now: Date, lists: TaskList[], accounts: Account[]) {
  if (other.kind === 'event') {
    const o = other.event
    // The row's date says the day, so its line says only the hours.
    return { title: o.summary || t('Untitled event'), about: [spanText(o, { within: true }), o.location].filter(Boolean).join(' · '), when: shortDate(o.start), past: msOf(o.end) <= now.getTime() }
  }
  if (other.kind === 'task') {
    const task = other.task
    return { title: task.title, about: listName(lists.find((l) => l.id === task.list), accounts), when: task.done ? t('Done') : task.due ? dueText(task.due, now) : '', past: Boolean(task.done) }
  }
  const p = other.person
  return { title: displayName(p), about: [p.address, p.organization].filter(Boolean).join(' · '), when: p.last ? shortDate(p.last) : '', past: false }
}
