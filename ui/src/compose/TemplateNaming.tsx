import { LayoutTemplate } from 'lucide-react'
import { t, tx } from '../i18n'
import type { useTemplateSaving } from './useTemplateSaving'

export function TemplateNaming({ template: { name, setName, save } }: { template: ReturnType<typeof useTemplateSaving> }) {
  if (name === null) return null
  return (
    <form className="ask" aria-label={t('Save as template')} onSubmit={(e) => (e.preventDefault(), save())}>
      <LayoutTemplate size={15} />
      <label className="template-name">
        <span>{t('Save as the template ;')}</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('name')} spellCheck={false} aria-label={t('Template name')} />
      </label>
      <span className="ask-actions">
        <span className="muted small">{tx('{key} to keep writing', { key: <kbd key="key">Esc</kbd> })}</span>
        <button className="primary" type="submit" disabled={!name.trim()}>
          {t('Save')} <kbd>↵</kbd>
        </button>
      </span>
    </form>
  )
}
