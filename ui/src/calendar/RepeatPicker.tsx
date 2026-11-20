import { Repeat } from 'lucide-react'
import { Choose, type Option } from '../components/Choose'
import { t } from '../i18n'
import { parseTask } from '../times'
import { endOf } from '../../../server/calendar/rrule.ts'
import { repeatChoices, repeatText, sameRule } from './repeat'

/**
 * Picks how an event or a task starting `start` repeats: the usual rules from its start, none, or one typed such as "every
 * 3 days". What it does now (`rule`) comes first, so ↵ keeps it.
 */
export function RepeatPicker({ title, start, rule, onPick, onClose }: { title: string; start: Date; rule: string | null; onPick: (rule: string | null) => void; onClose: () => void }) {
  const option = (value: string | null, label = value ? repeatText(value, { start }) : t('Doesn’t repeat')): Option<string | null> => ({ label, value })
  const usual = [...repeatChoices(start).map(([value, label]) => option(value, label)), option(null)]
  const now = usual.find((o) => o.value === rule || (o.value && rule && !endOf(rule) && sameRule(o.value, rule, start))) ?? option(rule)
  return (
    <Choose
      icon={<Repeat size={16} />}
      label={t('How it repeats')}
      placeholder={t('How does “{title}” repeat? Or type “every 3 days”', { title })}
      options={[now, ...usual.filter((o) => o !== now)]}
      // "3 days" means every 3 days, in English or German.
      read={(typed) => {
        const read = parseTask(typed).repeat ?? parseTask(`every ${typed}`).repeat ?? parseTask(`alle ${typed}`).repeat
        return read ? option(read) : null
      }}
      nothing={t('That is not a way to repeat: try “every 3 days” or “every month”.')}
      onPick={(picked) => picked !== now.value && onPick(picked)}
      onClose={onClose}
    />
  )
}
