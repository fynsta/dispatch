import { useEffect, useRef } from 'react'
import { CalendarDays, Circle, CircleCheck, Mail, User } from 'lucide-react'
import { useAppearance } from '../appearance'
import { SenderAvatar } from '../components/Avatar'
import { useNow } from '../useNow'
import { msOf } from '../../../server/text/dates.ts'
import { describeOther, type Other } from './results'
import type { Account } from '../../../server/api/accounts.js'
import type { TaskList } from '../../../server/api/tasks.js'

const KIND_ICONS = { mail: Mail, event: CalendarDays, task: CircleCheck, person: User }

/** What kind a result is, as a small icon. */
export function KindIcon({ kind }: { kind: keyof typeof KIND_ICONS }) {
  const Icon = KIND_ICONS[kind]
  return <Icon size={13} aria-hidden />
}

/**
 * An event, task or person a search found, as a row of the mail list: the same places for what it is, its title, a
 * line about it and its date, with what it is in the dot's place and, in comfortable rows, the picture's.
 */
export function ResultRow({ other, selected, lists, accounts, onOpen }: { other: Other; selected: boolean; lists: TaskList[]; accounts: Account[]; onOpen: () => void }) {
  const { density = 'comfortable' } = useAppearance()
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => void (selected && row.current?.scrollIntoView?.({ block: 'nearest' })), [selected])
  const { title, about, when, past } = describeOther(other, useNow(), lists, accounts)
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
        <KindIcon kind={other.kind} />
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
