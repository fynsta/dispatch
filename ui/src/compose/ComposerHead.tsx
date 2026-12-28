import { SquareArrowOutUpRight, X } from 'lucide-react'
import { COMPOSING } from '../../../server/keys.ts'
import { Action } from '../components/Action'
import { t } from '../i18n'

export function ComposerHead({ subject, onPopOut, onClose }: { subject: string; onPopOut?: () => void; onClose: () => void }) {
  return (
    <div className="composer-head">
      <span className="composer-title">{subject || t('New message')}</span>
      <span className="composer-head-actions">
        {onPopOut && <Action icon={<SquareArrowOutUpRight size={15} />} label={t('Open in its own window')} keys={COMPOSING['pop-out']} onClick={onPopOut} />}
        <Action icon={<X size={16} />} label={t('Close and keep the draft')} keys="Esc" onClick={onClose} />
      </span>
    </div>
  )
}
