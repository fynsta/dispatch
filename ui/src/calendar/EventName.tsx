import { EventKindIcon } from '../components/EventKindIcon'
import { t } from '../i18n'
import type { Occurrence } from './calendar'

/** An event's name as the views show it, in every view alike: its kind's icon before it, as a birthday's cake or a flight's plane. */
export function EventName({ o }: { o: Pick<Occurrence, 'summary' | 'kind'> }) {
  return (
    <>
      {o.kind && <EventKindIcon kind={o.kind} className="event-icon" />}
      {o.summary || t('Untitled event')}
    </>
  )
}
