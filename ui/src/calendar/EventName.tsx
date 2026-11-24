import { EventKindIcon } from '../components/EventKindIcon'
import { t } from '../i18n'
import type { Occurrence } from '../../../server/api/calendar.js'

export function EventName({ o }: { o: Pick<Occurrence, 'summary' | 'kind'> & Partial<Pick<Occurrence, 'answer' | 'status'>> }) {
  return (
    <>
      {o.answer === 'needs-action' && o.status !== 'cancelled' && <span className="event-unanswered" role="img" aria-label={t('Not answered yet')} />}
      {o.kind && <EventKindIcon kind={o.kind} className="event-icon" />}
      {o.summary || t('Untitled event')}
    </>
  )
}
