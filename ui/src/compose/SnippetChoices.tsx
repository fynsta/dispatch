import { LayoutTemplate, Paperclip } from 'lucide-react'
import { Suggestions } from '../components/Suggestions'
import { t, tx } from '../i18n'
import { filesOf } from './attachments'
import type { Offer, useSnippets } from './useSnippets'

const nameOf = (offer: Offer) => ('emoji' in offer ? offer.emoji.names[0] : 'snippet' in offer ? offer.snippet.name : offer.template.name)
const kindOf = (offer: Offer) => ('emoji' in offer ? 'emoji' : 'template' in offer ? 'template' : 'snippet')

type Offers = ReturnType<typeof useSnippets>

export function SnippetChoices({ offers: { offered, choice, setChoice, insert } }: { offers: Offers }) {
  return (
    <Suggestions className="snippets" items={offered} index={choice} keyOf={(offer) => `${kindOf(offer)} ${nameOf(offer)}`} onIndex={setChoice} onPick={insert}>
      {(offer) =>
        'emoji' in offer ? (
          <>
            <strong>{offer.emoji.char}</strong>
            <span className="muted">:{nameOf(offer)}</span>
          </>
        ) : (
          <>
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
          </>
        )
      }
    </Suggestions>
  )
}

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
