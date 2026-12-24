import { CalendarSearch } from 'lucide-react'
import { Choose, type Option } from '../components/Choose'
import { t } from '../i18n'
import { dayText, nextWeek } from '../times'
import { read } from '../typedTimes'
import { addMonths, startOfDay } from '../../../server/text/dates.ts'

export function GoToDate({ onPick, onClose }: { onPick: (day: Date) => void; onClose: () => void }) {
  const now = new Date()
  const day = (label: string, at: Date): Option<Date> => ({ label, value: at, hint: dayText(at, now) })
  return (
    <Choose
      icon={<CalendarSearch size={16} />}
      label={t('Go to date')}
      placeholder={t('Go to… type “fri”, “3.11.” or “2027-03-15”')}
      options={[day(t('Today'), now), day(t('Next week'), nextWeek(now)), day(t('Next month'), addMonths(startOfDay(now), 1))]}
      read={(typed) => {
        const found = read(typed, now, { past: true })
        return found && { label: dayText(found.at, now), value: found.at }
      }}
      nothing={t('That is not a day: try “tomorrow”, “fri 10:00” or “3.11.”')}
      onPick={onPick}
      onClose={onClose}
    />
  )
}
