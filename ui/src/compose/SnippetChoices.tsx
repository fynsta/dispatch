import { LayoutTemplate, Paperclip } from 'lucide-react'
import { t, tx } from '../i18n'
import { filesOf } from './largest'
import type { Offer, useSnippets } from './snippets'

const nameOf = (offer: Offer) => ('snippet' in offer ? offer.snippet.name : offer.template.name)

type Offers = ReturnType<typeof useSnippets>

/** The snippets and templates the name typed after ; finds, to put in with ↵ or a click. */
export function SnippetChoices({ offers: { offered, choice, setChoice, insert } }: { offers: Offers }) {
  if (!offered.length) return null
  return (
    <div className="snippets" role="listbox">
      {offered.map((offer, i) => (
        <div
          key={`${'template' in offer ? 'template' : 'snippet'} ${nameOf(offer)}`}
          role="option"
          aria-selected={i === choice}
          className="snippet-choice"
          data-selected={i === choice || undefined}
          onMouseDown={(e) => (e.preventDefault(), insert(offer))}
          onMouseEnter={() => setChoice(i)}
        >
          <strong>;{nameOf(offer)}</strong>
          {'template' in offer ? (
            <>
              <span className="tag">
                <LayoutTemplate size={12} /> {t('Template')}
              </span>
              <span className="muted">{[offer.template.subject, offer.template.text.replace(/\s+/g, ' ')].filter(Boolean).join(' · ')}</span>
              {filesOf(offer.template.attachments).length > 0 && (
                <span className="muted small nowrap">
                  <Paperclip size={12} /> {filesOf(offer.template.attachments).length}
                </span>
              )}
            </>
          ) : (
            <span className="muted">{offer.snippet.text.replace(/\s+/g, ' ')}</span>
          )}
        </div>
      ))}
    </div>
  )
}

/** Save as template: the name it is put in with after ;. */
export function TemplateNaming({ offers: { naming, setNaming, saveTemplate } }: { offers: Offers }) {
  if (naming === null) return null
  return (
    <form className="ask" aria-label={t('Save as template')} onSubmit={(e) => (e.preventDefault(), saveTemplate(naming))}>
      <LayoutTemplate size={15} />
      <label className="template-name">
        <span>{t('Save as the template ;')}</span>
        <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder={t('name')} spellCheck={false} aria-label={t('Template name')} />
      </label>
      <span className="ask-actions">
        <span className="muted small">{tx('{key} to keep writing', { key: <kbd key="key">Esc</kbd> })}</span>
        <button className="primary" type="submit" disabled={!naming.trim()}>
          {t('Save')} <kbd>↵</kbd>
        </button>
      </span>
    </form>
  )
}
