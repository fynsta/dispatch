import { t } from '../i18n'
import { weekdayName } from '../times'
import { Checkbox } from '../components/Controls'
import { HourPairs } from './HourPairs'
import { weekdaysFrom } from '../../../server/text/dates.ts'
import type { HoursByWeekday } from '../../../server/api/calendar.ts'
import type { Hours } from '../../../server/calendar/availability.ts'

export function WeekdayHours({ hours, weekStart, begins, none, onChange }: { hours: HoursByWeekday; weekStart: number; begins: Hours[]; none: string; onChange: (hours: HoursByWeekday) => void }) {
  return weekdaysFrom(weekStart).map((day) => {
    const pairs = hours[day] ?? []
    const change = (changed: Hours[]) => onChange({ ...hours, [day]: changed })
    return (
      <div key={day} className="booking-day">
        <Checkbox label={weekdayName(day)} checked={pairs.length > 0} onChange={(on) => change(on ? begins : [])} />
        {pairs.length ? <HourPairs pairs={pairs} addLabel={t('Add hours on {day}', { day: weekdayName(day) })} onChange={change} /> : <span className="muted small">{none}</span>}
      </div>
    )
  })
}
