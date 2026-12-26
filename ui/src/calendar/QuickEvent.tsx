import { CalendarPlus, Clock, MapPin, Repeat } from 'lucide-react'
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { QuickLine, QuickRead, type Sent } from '../components/QuickLine'
import { t, tx } from '../i18n'
import { clock, dayText, spanText } from '../times'
import { shown } from '../keys'
import { parseEvent, type EventLine } from '../typedTimes'
import { calendarName } from './calendar'
import { colorOf } from '../placing'
import { repeatText } from './repeat'
import { defaultCalendar, NO_CALENDAR, writableOf } from './eventDrafts'
import type { Todo } from './Events'
import { isAppointment, joinsBatch, LONGEST_TODO, QUICK_MINUTES } from '../../../server/calendar/plan.ts'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarInfo, EventDraft } from '../../../server/api/calendar.ts'
import { dayKey, wallOfMinutes } from '../../../server/text/dates.ts'
import { phrase } from '../../../server/text/i18n.ts'

const MINUTE = 60_000
const FLIP = 't'
const FLIPS = {
  toEvent: phrase('{enter} in {calendar} · {flip} makes it an event · {tab} for the editor'),
  toTodo: phrase('{enter} in {calendar} · {flip} makes it a to-do · {tab} for the editor'),
}

const PLACED = { batch: phrase('{day}, with the quick tasks'), free: phrase('{day}, at the first free time'), from: phrase('{day}, at the first free time from {time}') }

function draftOf(line: EventLine): Partial<EventDraft> {
  if (!line.start || !line.end) return { summary: line.summary, location: line.location }
  return {
    summary: line.summary,
    location: line.location,
    allDay: line.allDay,
    start: line.allDay ? dayKey(line.start) : line.start.toISOString(),
    end: line.allDay ? dayKey(line.end) : line.end.toISOString(),
    ...(line.repeat && { repeat: line.repeat }),
  }
}

export function QuickEvent({
  calendars,
  accounts,
  plan,
  onMake,
  onPlan,
  onEditor,
  onClose,
}: {
  calendars: CalendarInfo[]
  accounts: Account[]
  plan?: string
  onMake: (calendar: string, draft: Partial<EventDraft>) => Promise<void>
  onPlan: (todo: Todo) => Promise<void>
  onEditor: (draft: Partial<EventDraft> & { calendar?: string }) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [flipped, setFlipped] = useState(false)
  const line = useMemo(() => parseEvent(text), [text])
  const draft = draftOf(line)
  const planCalendar = writableOf(calendars).find((c) => c.id === plan)
  const timed = Boolean(line.start) && !line.allDay
  const atClock = timed && !line.around
  const todo = planCalendar && isAppointment({ ...line, timed: atClock }) === flipped
  const calendar = todo ? planCalendar : (defaultCalendar(calendars.filter((c) => c !== planCalendar)) ?? planCalendar)
  const minutes = line.length ? Math.round(line.length / MINUTE) : QUICK_MINUTES
  const placed = todo && !line.location && minutes <= LONGEST_TODO && (line.repeat ? !atClock : !timed)
  const repeat = placed ? line.repeat : null
  const day = (repeat && !line.dated ? null : line.start) ?? new Date()
  const from = line.start && timed ? line.start : null
  const planned = {
    title: line.summary,
    day: dayKey(day),
    ...(line.length && { minutes }),
    ...(repeat && { repeat }),
    ...(from && { at: wallOfMinutes(from.getHours() * 60 + from.getMinutes()) }),
  }

  function whenText() {
    if (placed && from) return t(PLACED.from, { day: dayText(day), time: clock(from) })
    if (placed) return t(joinsBatch({ minutes, repeat }) ? PLACED.batch : PLACED.free, { day: dayText(day) })
    if (draft.start) return spanText({ ...draft, start: draft.start })
    return t('No time yet')
  }

  function flip(e: KeyboardEvent) {
    if (!planCalendar || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== FLIP) return false
    setFlipped(!flipped)
    return true
  }

  async function send(how: Sent) {
    if (!calendar) return
    if (how === 'tab') return onClose(), onEditor({ ...draft, calendar: calendar.id })
    if (!line.summary.trim()) throw new Error(t('Give the event a name, as “Lunch with Anna tomorrow 12:30”.'))
    if (placed) await onPlan(planned)
    else if (!draft.start) throw new Error(t('Give the event a time, as “tomorrow 12:30” or “fri 3pm”, or press Tab for the editor.'))
    else await onMake(calendar.id, draft)
    onClose()
  }

  const hint = (enter: ReactNode) => {
    const parts = { enter, calendar: calendarName(calendar!, accounts), tab: <kbd key="tab">Tab</kbd>, flip: <kbd key="flip">{shown(`⌘${FLIP.toUpperCase()}`)}</kbd> }
    if (!planCalendar) return tx('{enter} in {calendar} · {tab} for the calendar, guests and more', parts)
    return tx(todo ? FLIPS.toEvent : FLIPS.toTodo, parts)
  }

  return (
    <QuickLine
      className="quick-event"
      icon={<CalendarPlus size={16} />}
      label={t('New event')}
      placeholder={t('New event… “Lunch with Anna tomorrow 12:30 for 1h at Café Rosa”')}
      text={text}
      hint={calendar ? hint : undefined}
      onKey={flip}
      onText={setText}
      onSend={send}
      onClose={onClose}
    >
      {!calendar ? (
        <div className="palette-item muted">{shown(t(NO_CALENDAR))}</div>
      ) : (
        <QuickRead color={colorOf(calendar, accounts)} what={line.summary || <span className="muted">{t('Untitled event')}</span>}>
          {planCalendar && <span className="quick-kind">{todo ? t('To-do') : t('Event')}</span>}
          <span className="muted">
            <Clock size={12} /> {whenText()}
          </span>
          {line.location && (
            <span className="muted">
              <MapPin size={12} /> {line.location}
            </span>
          )}
          {line.repeat && (line.start || placed) && (
            <span className="muted">
              <Repeat size={12} /> {repeatText(line.repeat, { start: day })}
            </span>
          )}
        </QuickRead>
      )}
    </QuickLine>
  )
}
