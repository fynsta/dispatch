import { Clock } from 'lucide-react'
import { t } from '../i18n'
import { describe, type Choice } from '../times'
import { parse, read } from '../typedTimes'
import { Choose } from './Choose'

/** Picks a time: one of the usual choices, or a typed time, shown as it was read before it is taken. */
export function When({ title, choices, onPick, onClose }: { title: string; choices: Choice[]; onPick: (at: Date) => void; onClose: () => void }) {
  return (
    <Choose
      icon={<Clock size={16} />}
      label={title}
      placeholder={t('{title}… or type “fri 3pm”, “in 2 hours”, “3.11.”', { title })}
      options={choices.map((c) => ({ label: c.label, value: c.at, hint: describe(c.at) }))}
      read={(typed) => {
        const at = parse(typed.toLowerCase())
        return at && { label: describe(at), value: at }
      }}
      nothing={(typed) => (read(typed, new Date(), { past: true }) ? t('That time has passed.') : t('Not a time Dispatch can read. Try “tomorrow 9am” or “next week”.'))}
      onPick={onPick}
      onClose={onClose}
    />
  )
}
