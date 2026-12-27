import { Plus, Trash2 } from 'lucide-react'
import { t } from '../i18n'
import { dayText } from '../times'
import { Action } from '../components/Action'
import { CardEmpty, Checkbox } from '../components/Controls'
import { DatePicker } from '../components/DatePicker'
import { dayKey, dayOf } from '../../../server/text/dates.ts'
import type { DaysOff } from '../../../server/api/calendar.ts'

const offDay = (day: string) => dayText(dayOf(day))
const daysOffText = ({ from, to }: DaysOff) => (from === to ? offDay(from) : `${offDay(from)} – ${offDay(to)}`)

export function DaysOffList({ daysOff, onChange }: { daysOff: DaysOff[]; onChange: (daysOff: DaysOff[]) => void }) {
  function add() {
    const today = dayKey(new Date())
    onChange([...daysOff, { from: today, to: today }])
  }
  return (
    <>
      {daysOff.map((days, i) => (
        <div key={i} className="booking-day-off">
          <span className="booking-range">
            <DatePicker label={t('First day off')} value={days.from} onChange={(from) => onChange(daysOff.with(i, { ...days, from, to: days.to >= from ? days.to : from }))} />
            –
            <DatePicker label={t('Last day off')} value={days.to} min={days.from} onChange={(to) => onChange(daysOff.with(i, { ...days, to }))} />
            <Checkbox label={t('Every year')} checked={Boolean(days.yearly)} onChange={(yearly) => onChange(daysOff.with(i, { ...days, yearly }))} />
          </span>
          <Action className="small" icon={<Trash2 size={13} />} label={t('Remove {name}', { name: daysOffText(days) })} tip={t('Remove')} onClick={() => onChange(daysOff.toSpliced(i, 1))} />
        </div>
      ))}
      {!daysOff.length && <CardEmpty>{t('No days off yet.')}</CardEmpty>}
      <button className="settings-card-add" onClick={add}>
        <Plus size={15} /> {t('Add days off')}
      </button>
    </>
  )
}
