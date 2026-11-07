import { CalendarDays, CircleCheck, Users, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { displayName } from '../api'
import { msOf, whenOf } from '../calendar/calendar'
import { locale, t, tn } from '../i18n'
import { dueText, late, listColor, listName } from '../tasks/tasks'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.js'
import type { Correspondent } from '../../../server/api/people.js'
import type { Task, TaskList } from '../../../server/api/tasks.js'

// How many items of each group show before "Show more".
const SHOWN = 3

/** The non-mail results of a search; a group with no results isn't shown. */
export type FoundElse = { events: Occurrence[]; tasks: Task[]; people: Correspondent[] }

/** Events, tasks and people matching a search, one group each above the mail results; clicking an item opens it in its own view. */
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

/** A group of search results: the first few plus a toggle for the rest; renders nothing when empty. */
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
