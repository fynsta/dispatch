import { X } from 'lucide-react'
import { version } from '../../package.json'
import { t } from './i18n'

export function About({ onClose }: { onClose: () => void }) {
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet confirm" role="dialog" aria-label={t('About Dispatch')} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
        <button className="icon close" aria-label={t('Close')} onClick={onClose} autoFocus><X size={18} /></button>
        <h2>{t('About Dispatch')}</h2>
        <p>Dispatch {version}</p>
        <p>© 2026 Fynn Starke</p>
        <p><a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">AGPL-3.0-or-later</a></p>
        <p><a href="/source" target="_blank" rel="noreferrer">{t('Source code')}</a></p>
      </div>
    </div>
  )
}
