import { EventKindIcon } from '../components/EventKindIcon'
import { t } from '../i18n'
import type { Occurrence } from './calendar'

/**
 * An event's name as the views show it, in every view alike: its kind's icon before it, as a birthday's cake or a flight's
 * plane, and a dot while an invitation waits for your answer.
 */
export function EventName({ o }: { o: Pick<Occurrence, 'summary' | 'kind'> & Partial<Pick<Occurrence, 'answer' | 'status'>> }) {
  return (
    <>
      {o.answer === 'needs-action' && o.status !== 'cancelled' && <span className="event-unanswered" role="img" aria-label={t('Not answered yet')} />}
      {o.kind && <EventKindIcon kind={o.kind} className="event-icon" />}
      {o.summary || t('Untitled event')}
    </>
  )
}
