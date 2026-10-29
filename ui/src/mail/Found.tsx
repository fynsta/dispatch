import { CalendarDays, CircleCheck, Users, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { displayName, type Account, type CalendarInfo, type Correspondent, type Task, type TaskList } from '../api'
import { msOf, whenOf, type Occurrence } from '../calendar/calendar'
import { locale, t, tn } from '../i18n'
import { dueText, late, listColor, listName } from '../tasks/tasks'

// How many of each show before the rest are asked for.
const SHOWN = 3

/** What else a search finds, over the mail it finds; each group left out where it finds none. */
export type FoundElse = { events: Occurrence[]; tasks: Task[]; people: Correspondent[] }

/**
 * The events, tasks and people a search finds, each in a group of its own over the mail it finds, as Mail, the
 * calendar, Tasks and People show them: a click opens one where it is.
 */
export function Found({
  found,
  calendars,
  lists,
  accounts,
  onEvent,
  onTask,
  onPerson,
}: {
  found: FoundElse
  calendars: CalendarInfo[]
  lists: TaskList[]
  accounts: Account[]
  onEvent: (event: Occurrence) => void
  onTask: (task: Task) => void
  onPerson: (address: string) => void
}) {
  const now = new Date()
  const colorOf = (id: string) => calendars.find((c) => c.id === id)?.color ?? 'var(--accent)'
  const dayOf = (o: Occurrence) => {
    const start = new Date(msOf(o.start))
    const year = start.getFullYear() === now.getFullYear() ? undefined : 'numeric'
    return new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', year }).format(start)
  }
  return (
    <>
      <FoundGroup
        icon={CalendarDays}
        label={t('Events')}
        count={(n) => tn(n, '{n} event', '{n} events')}
        items={found.events}
        row={(o) => (
          <Row
            key={o.id}
            className={[msOf(o.end) <= now.getTime() && 'past', o.status === 'cancelled' && 'cancelled'].filter(Boolean).join(' ')}
            color={colorOf(o.calendar)}
            what={o.summary || t('Untitled event')}
            when={`${dayOf(o)} · ${whenOf(o)}${o.location ? ` · ${o.location}` : ''}`}
            onClick={() => onEvent(o)}
          />
        )}
      />
      <FoundGroup
        icon={CircleCheck}
        label={t('Tasks')}
        count={(n) => tn(n, '{n} task', '{n} tasks')}
        items={found.tasks}
        row={(task) => {
          const list = lists.find((l) => l.id === task.list)
          return (
            <Row
              key={task.id}
              className={[task.done && 'past', late(task, now) && 'late'].filter(Boolean).join(' ')}
              color={listColor(list, accounts)}
              what={task.title}
              when={[task.done ? t('Done') : task.due && dueText(task.due, now, { full: true }), listName(list, accounts)].filter(Boolean).join(' · ')}
              onClick={() => onTask(task)}
            />
          )
        }}
      />
      <FoundGroup
        icon={Users}
        label={t('People')}
        count={(n) => tn(n, '{n} person', '{n} people')}
        items={found.people}
        row={(p) => (
          <Row
            key={p.address}
            color="var(--muted)"
            what={p.name || displayName({ address: p.address })}
            when={[p.address, p.organization].filter(Boolean).join(' · ')}
            onClick={() => onPerson(p.address)}
          />
        )}
      />
    </>
  )
}

/** A group of what a search found, its first few and the way to the rest; nothing where it found none. */
function FoundGroup<T>({ icon: Icon, label, count, items, row }: { icon: LucideIcon; label: string; count: (n: number) => string; items: T[]; row: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false)
  if (!items.length) return null
  return (
    <section className="found" aria-label={label}>
      <h2 className="found-title">
        <Icon size={14} aria-hidden /> {count(items.length)}
      </h2>
      {(all ? items : items.slice(0, SHOWN)).map(row)}
      {items.length > SHOWN && (
        <button className="link found-more" onClick={() => setAll(!all)}>
          {all ? t('Show fewer') : tn(items.length - SHOWN, 'Show {n} more', 'Show {n} more')}
        </button>
      )}
    </section>
  )
}

const Row = ({ color, what, when, className, onClick }: { color: string; what: string; when: string; className?: string; onClick: () => void }) => (
  <button className={['found-row', className].filter(Boolean).join(' ')} onClick={onClick}>
    <span className="found-row-color" style={{ background: color }} aria-hidden />
    <span className="found-row-what">{what}</span>
    <span className="found-row-when muted">{when}</span>
  </button>
)
