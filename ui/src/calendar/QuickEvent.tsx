import { CalendarPlus, Clock, MapPin, Repeat } from 'lucide-react'
import { useMemo, useState, type KeyboardEvent } from 'react'
import type { Account, CalendarInfo, EventDraft } from '../api'
import { locale, t, tx } from '../i18n'
import { composingKey, shown } from '../keys'
import { parseEvent, type EventLine } from '../times'
import { dayKey, msOf, repeatText, whenOf } from './calendar'
import { colorOf } from './Calendars'
import { defaultCalendar } from './eventDrafts'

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

const whenText = (draft: Pick<EventDraft, 'start' | 'end' | 'allDay'>) =>
  `${new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(msOf(draft.start)))}, ${whenOf(draft, new Date(msOf(draft.start)))}`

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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const calendar = defaultCalendar(calendars)
  const line = useMemo(() => parseEvent(text), [text])
  const draft = draftOf(line)

  async function make() {
    if (!calendar || busy) return
    if (!line.summary.trim()) return setError(t('Give the event a name, as “Lunch with Anna tomorrow 12:30”.'))
    if (!draft.start) return setError(t('Give the event a time, as “tomorrow 12:30” or “fri 3pm”, or press Tab for the editor.'))
    setBusy(true)
    setError(null)
    try {
      await onMake(calendar.id, draft)
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (e.key === 'Enter') make()
    else if (e.key === 'Tab' && !e.shiftKey) (onClose(), onEditor({ ...draft, calendar: calendar?.id }))
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette quick-event" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <CalendarPlus size={16} />
          <input
            autoFocus
            aria-label={t('New event')}
            value={text}
            disabled={busy}
            onChange={(e) => (setText(e.target.value), setError(null))}
            placeholder={t('New event… “Lunch with Anna tomorrow 12:30 for 1h at Café Rosa”')}
          />
        </label>
        <div className="palette-list">
          {!calendar ? (
            <div className="palette-item muted">{shown(t('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.'))}</div>
          ) : (
            <>
              <div className="palette-item quick-event-read" aria-live="polite">
                <span className="dot" style={{ background: colorOf(calendar, accounts) }} />
                <span className="quick-event-what">{line.summary || <span className="muted">{t('Untitled event')}</span>}</span>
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
              </div>
              {error ? (
                <div className="palette-item danger" role="alert">
                  {error}
                </div>
              ) : (
                <div className="palette-item muted small">
                  {tx('{enter} in {calendar} · {tab} for the calendar, guests and more', {
                    enter: busy ? <span key="enter" className="spinner inline" /> : <kbd key="enter">↵</kbd>,
                    calendar: calendar.name,
                    tab: <kbd key="tab">Tab</kbd>,
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
