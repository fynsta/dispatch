import { useEffect, useRef } from 'react'
import { CalendarDays, Circle, CircleCheck, Mail, User } from 'lucide-react'
import { useAppearance } from '../appearance'
import { SenderAvatar } from '../components/Avatar'
import { useNow } from '../useNow'
import { msOf } from '../../../server/text/dates.ts'
import { describeEntry, type Describing, type Entry } from './entries'

const KIND_ICONS = { mail: Mail, event: CalendarDays, task: CircleCheck, person: User }

/** What kind an entry is, as a small icon. */
export function KindIcon({ kind }: { kind: Entry['kind'] }) {
  const Icon = KIND_ICONS[kind]
  return <Icon size={13} aria-hidden />
}

/**
 * An event, task or person as a row among conversations: the same places for what it is, its title, a line about it
 * and its date, with what it is in the dot's place and, in comfortable rows, the picture's.
 */
export function EntryRow({ entry, selected, describing, onOpen }: { entry: Entry; selected: boolean; describing: Omit<Describing, 'now'>; onOpen: () => void }) {
  const { density = 'comfortable' } = useAppearance()
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => void (selected && row.current?.scrollIntoView?.({ block: 'nearest' })), [selected])
  const { title, about, when, past } = describeEntry(entry, { ...describing, now: useNow() })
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
        <KindIcon kind={entry.kind} />
      </span>
      {density === 'comfortable' && <Lead entry={entry} />}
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
function Lead({ entry }: { entry: Entry }) {
  if (entry.kind === 'mail') return <SenderAvatar person={entry.thread.latest.from} small />
  if (entry.kind === 'person') return <SenderAvatar person={{ name: entry.person.name, address: entry.person.address }} small />
  if (entry.kind === 'task') return <span className="avatar result-lead">{entry.task.done ? <CircleCheck size={18} /> : <Circle size={18} />}</span>
  const day = new Date(msOf(entry.event.start))
  return (
    <span className="avatar result-lead result-day">
      <small>{day.toLocaleDateString(undefined, { weekday: 'short' })}</small>
      {day.getDate()}
    </span>
  )
}
