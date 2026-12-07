import { useState } from 'react'
import { CalendarClock, CloudOff, Send, Video } from 'lucide-react'
import { t } from '../i18n'
import { browse } from '../browser'
import { useCalled } from '../useCalled'
import { useEvent } from '../calendar/openEvent'
import { useNow } from '../useNow'
import { offlineHint, offlineLabel } from './outbox'
import { msOf } from '../../../server/text/dates.ts'
import type { Occurrence } from '../../../server/api/calendar.js'

const MINUTE = 60_000
const SOON = 30 * MINUTE

export function nextEvent(occurrences: Occurrence[], now: Date): Occurrence | null {
  const at = now.getTime()
  const coming = occurrences.filter((o) => !o.allDay && o.answer !== 'declined' && o.status !== 'cancelled' && msOf(o.end) > at && msOf(o.start) <= at + SOON)
  return coming.sort((a, b) => msOf(a.start) - msOf(b.start))[0] ?? null
}

export function StatusChip({ offline, cutOff, sending, events, version, onOffline, onEvent }: {
  offline: boolean
  cutOff: boolean
  sending: boolean
  events: boolean
  version: number
  onOffline: () => void
  onEvent: (event: Occurrence) => void
}) {
  const now = useNow()
  const [occurrences, setOccurrences] = useState<Occurrence[]>([])
  const [meeting, setMeeting] = useState<string | null>(null)
  useCalled('GET /api/occurrences', events ? [{ from: now.toISOString(), to: new Date(now.getTime() + SOON).toISOString() }] : null, [events, now, version], setOccurrences, { failed: () => setOccurrences([]) })
  const event = events ? nextEvent(occurrences, now) : null
  useEvent(event?.id ?? null, [event?.id], (e) => setMeeting(e.meeting), () => setMeeting(null))

  if (offline)
    return (
      <button className="window-bar-status" title={offlineHint(cutOff)} onClick={onOffline}>
        <CloudOff size={14} />
        {offlineLabel(cutOff)}
      </button>
    )
  if (sending)
    return (
      <span className="window-bar-status">
        <Send size={14} />
        {t('Sending…')}
      </span>
    )
  if (!event) return null
  const starts = Math.ceil((msOf(event.start) - now.getTime()) / MINUTE)
  const when = starts > 0 ? t('in {n} min', { n: starts }) : t('now, {n} min left', { n: Math.ceil((msOf(event.end) - now.getTime()) / MINUTE) })
  return (
    <span className="window-bar-status">
      <button className="window-bar-status-event" title={`${event.summary}, ${when}`} onClick={() => onEvent(event)}>
        <CalendarClock size={14} />
        <span className="window-bar-status-name">{event.summary}</span>
        <span className="muted">{when}</span>
      </button>
      {meeting && (
        <button className="window-bar-status-join" onClick={() => browse(meeting)}>
          <Video size={14} />
          {t('Join')}
        </button>
      )}
    </span>
  )
}
