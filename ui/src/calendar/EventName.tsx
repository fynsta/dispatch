import { EventKindIcon } from '../components/EventKindIcon'
import { t } from '../i18n'
import { shownSummary } from './calendar'
import type { Occurrence } from '../../../server/api/calendar.ts'

export function EventName({ o }: { o: Occurrence }) {
  return (
    <>
      {o.answer === 'needs-action' && !o.isCancelled && <span className="event-unanswered" role="img" aria-label={t('Not answered yet')} />}
      {o.kind && <EventKindIcon kind={o.kind} className="event-icon" />}
      {shownSummary(o) || t('Untitled event')}
    </>
  )
}
