import { t } from '../i18n'
import { shown, titled } from '../keys'
import { displayName } from '../../../server/text/addresses.ts'
import { ANSWERS } from './answers'
import type { Rsvp } from '../../../server/api/calendar.ts'
import type { Person } from '../../../server/api/person.ts'

export function GoingButtons({ answer, organizer, keyOf, disabled, onAnswer }: { answer: Rsvp | null; organizer: Person | null; keyOf?: (shortcut: string) => string | undefined; disabled?: boolean; onAnswer: (answer: Rsvp, tell: boolean) => void }) {
  const quietly = organizer && shown(t('⌥-click to answer without telling {name}', { name: displayName(organizer) }))
  return (
    <div className="segmented going-buttons" role="group" aria-label={t('Going?')}>
      {ANSWERS.map(({ answer: value, label, key }) => (
        <button key={value} aria-pressed={answer === value} disabled={disabled} title={titled(quietly || t(label), keyOf?.(key))} onClick={(e) => onAnswer(value, !e.altKey)}>
          {t(label)}
        </button>
      ))}
    </div>
  )
}
