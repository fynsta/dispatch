import { Plus, Trash2 } from 'lucide-react'
import { t } from '../i18n'
import { Action } from '../components/Action'
import { TimePicker } from '../components/TimePicker'
import { hoursFrom, hoursUntil, type Hours } from '../../../server/calendar/availability.ts'

export function HourPairs({ pairs, addLabel = t('Add hours'), onChange }: { pairs: Hours[]; addLabel?: string; onChange: (pairs: Hours[]) => void }) {
  return (
    <div className="booking-ranges">
      {pairs.map((pair, i) => {
        const name = pair.join(' – ')
        return (
          <span key={i} className="booking-range" role="group" aria-label={name}>
            <TimePicker label={t('From')} value={pair[0]} onChange={(from) => onChange(pairs.with(i, hoursFrom(from, pair)))} />
            –
            <TimePicker label={t('Until')} value={pair[1]} onChange={(until) => onChange(pairs.with(i, hoursUntil(until, pair)))} />
            {pairs.length > 1 && <Action className="small" icon={<Trash2 size={13} />} label={t('Remove {name}', { name })} tip={t('Remove')} onClick={() => onChange(pairs.toSpliced(i, 1))} />}
          </span>
        )
      })}
      <Action className="small" icon={<Plus size={13} />} label={addLabel} tip={t('Add hours')} onClick={() => onChange([...pairs, ['13:00', '17:00']])} />
    </div>
  )
}
