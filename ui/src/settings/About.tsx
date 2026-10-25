import { ArrowUpRight, Code2, X } from 'lucide-react'
import appIcon from '../../../assets/icon.svg'
import { version } from '../../../package.json'
import { t } from '../i18n'

export function About({ onClose }: { onClose: () => void }) {
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet about" role="dialog" aria-modal="true" aria-label={t('About Dispatch')} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
        <button className="icon close" aria-label={t('Close')} onClick={onClose} autoFocus><X size={18} /></button>
        <div className="about-brand">
          <img className="about-icon" src={appIcon} alt="" width={112} height={112} />
          <h2>Dispatch</h2>
          <p className="about-version">{t('Version {version}', { version })}</p>
          <p className="about-description">{t('A keyboard-first mail client.')}</p>
          <a className="about-source" href="/source" target="_blank" rel="noreferrer">
            <Code2 size={16} /><span>{t('Source code')}</span><ArrowUpRight size={14} />
          </a>
        </div>
        <footer className="about-footer">
          <span>© 2026 Fynn Starke</span>
          <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">AGPL-3.0-or-later<ArrowUpRight size={12} /></a>
        </footer>
      </div>
    </div>
  )
}
