import { CalendarPlus, Clock, MapPin, Repeat } from 'lucide-react'
import { useMemo, useState } from 'react'
import { QuickLine, QuickRead, type Sent } from '../components/QuickLine'
import { locale, t, tx } from '../i18n'
import { shown } from '../keys'
import { parseEvent, type EventLine } from '../times'
import { msOf, repeatText, whenOf } from './calendar'
import { calendarName, colorOf } from './Calendars'
import { defaultCalendar } from './eventDrafts'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo, EventDraft } from '../../../server/api/calendar.js'
import { dayKey } from '../../../server/text/dates.ts'

/** Converts a parsed line to a draft: one hour (or all day) from its start, plus its repeat rule. */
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

/** When the event is, its day first, unless the times already name their days as an event past midnight's do. */
function whenText(draft: Pick<EventDraft, 'start' | 'end' | 'allDay'>) {
  const start = new Date(msOf(draft.start))
  const when = whenOf(draft, start)
  return when === whenOf(draft) ? `${new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).format(start)}, ${when}` : when
}

/** Quick entry of a new event as one line, parsed while typing; ↵ creates it, Tab opens the editor with it. */
export function QuickEvent({
  calendars,
  accounts,
  onMake,
  onEditor,
  onClose,
}: {
  calendars: CalendarInfo[]
  accounts: Account[]
  onMake: (calendar: string, draft: Partial<EventDraft>) => Promise<void>
  onEditor: (draft: Partial<EventDraft> & { calendar?: string }) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const calendar = defaultCalendar(calendars)
  const line = useMemo(() => parseEvent(text), [text])
  const draft = draftOf(line)

  async function send(how: Sent) {
    if (!calendar) return
    if (how === 'tab') return onClose(), onEditor({ ...draft, calendar: calendar.id })
    if (!line.summary.trim()) throw new Error(t('Give the event a name, as “Lunch with Anna tomorrow 12:30”.'))
    if (!draft.start) throw new Error(t('Give the event a time, as “tomorrow 12:30” or “fri 3pm”, or press Tab for the editor.'))
    await onMake(calendar.id, draft)
    onClose()
  }

  return (
    <QuickLine
      className="quick-event"
      icon={<CalendarPlus size={16} />}
      label={t('New event')}
      placeholder={t('New event… “Lunch with Anna tomorrow 12:30 for 1h at Café Rosa”')}
      text={text}
      hint={calendar ? (enter) => tx('{enter} in {calendar} · {tab} for the calendar, guests and more', { enter, calendar: calendarName(calendar, accounts), tab: <kbd key="tab">Tab</kbd> }) : undefined}
      onText={setText}
      onSend={send}
      onClose={onClose}
    >
      {!calendar ? (
        <div className="palette-item muted">{shown(t('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.'))}</div>
      ) : (
        <QuickRead color={colorOf(calendar, accounts)} what={line.summary || <span className="muted">{t('Untitled event')}</span>}>
          <span className="muted">
            <Clock size={12} /> {draft.start ? whenText(draft as EventDraft) : t('No time yet')}
          </span>
          {line.location && (
            <span className="muted">
              <MapPin size={12} /> {line.location}
            </span>
          )}
          {line.repeat && line.start && (
            <span className="muted">
              <Repeat size={12} /> {repeatText(line.repeat, { start: line.start })}
            </span>
          )}
        </QuickRead>
      )}
    </QuickLine>
  )
}
