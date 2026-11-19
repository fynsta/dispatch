import { ArrowUpRight, Code2 } from 'lucide-react'
import appIcon from '../../../assets/icon.svg'
import { version } from '../../../package.json'
import { CloseButton, Dialog } from '../components/Dialog'
import { t } from '../i18n'

export function About({ onClose }: { onClose: () => void }) {
  return (
    <Dialog className="sheet about" label={t('About Dispatch')} onClose={onClose} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <CloseButton onClick={onClose} />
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
    </Dialog>
  )
}
