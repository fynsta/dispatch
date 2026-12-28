import { LayoutTemplate, Paperclip } from 'lucide-react'
import { Suggestions } from '../components/Suggestions'
import { t } from '../i18n'
import { filesOf } from './attachments'
import type { Offer, useSnippets } from './useSnippets'

const nameOf = (offer: Offer) => ('emoji' in offer ? offer.emoji.names[0] : 'snippet' in offer ? offer.snippet.name : offer.template.name)
const kindOf = (offer: Offer) => ('emoji' in offer ? 'emoji' : 'template' in offer ? 'template' : 'snippet')

export function SnippetChoices({ offers: { offered, choice, setChoice, insert } }: { offers: ReturnType<typeof useSnippets> }) {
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
