import { Quote, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type * as React from 'react'
import { Action } from '../components/Action'
import { useDarkScheme } from '../appearance'
import { markForwards } from '../mail/forwards'
import { t } from '../i18n'
import { shown } from '../keys'
import { COMPOSING } from '../../../server/keys.ts'
import { Editor } from './editor/Editor'
import type { RichText } from './editor/richText'
import { QuoteFrame } from './QuoteFrame'
import type { useComposerFiles } from './useComposerFiles'
import type { useClosedLinks } from './useClosedLinks'
import type { useSnippets } from './useSnippets'
import type { useFind } from './useFind'
import type { Draft } from '../../../server/api/compose.ts'
import type { Person } from '../../../server/api/person.ts'

type Props = {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  body: React.RefObject<RichText | null>
  placed: React.RefObject<boolean>
  files: ReturnType<typeof useComposerFiles>
  links: ReturnType<typeof useClosedLinks>
  offers: ReturnType<typeof useSnippets>
  found: ReturnType<typeof useFind>['found']
  onKeyDown: (e: KeyboardEvent, area: RichText) => void
  isOwn: (p: Person) => boolean
  spellcheck: boolean
  running: boolean
  hints: { snippets: boolean; templates: boolean; ai: boolean; dictation: boolean }
}

export function ComposerText({ draft, setDraft, body, placed, files, links, offers, found, onKeyDown, isOwn, spellcheck, running, hints }: Props) {
  const [showQuote, setShowQuote] = useState(false)
  const dark = useDarkScheme()
  const forwarded = useMemo(() => (draft.forward && draft.quote ? (markForwards(draft.quote, draft.subject, isOwn) ?? draft.quote) : null), [draft.forward, draft.quote])
  const leaveOut = () => setDraft(({ quote, ...d }) => d)
  return (
    <div className="composer-text">
      <Editor
        areaRef={(area) => (body.current = area)}
        value={draft.text}
        onChange={(text) => setDraft((d) => ({ ...d, text }))}
        onSelect={offers.notice}
        onKeyDown={onKeyDown}
        label={t('Message')}
        spellCheck={spellcheck}
        readOnly={running}
        found={found}
        imageSrc={files.imageSrc}
        nameOf={links.documentName}
        onFiles={(dropped, area) => (files.setFilesOver(false), files.insertFiles(dropped, area))}
        onBlur={() => offers.setTyping(null)}
        onMouseDown={(e, area) => {
          if (placed.current) return
          e.preventDefault()
          area.focus()
        }}
        onFocus={(area) => {
          if (placed.current) return
          placed.current = true
          area.setSelectionRange(0, 0)
        }}
        after={
          forwarded ? (
            <div className="composer-forwarded">
              <QuoteFrame html={forwarded} images={!!draft.quoteImages} dark={dark} />
              <Action className="small" icon={<X size={12} />} label={t('Leave out the forwarded message')} onClick={leaveOut} />
            </div>
          ) : (
            draft.quote && (
              <div className="quoted">
                <button className="ghost small" onClick={() => setShowQuote((open) => !open)} aria-expanded={showQuote}>
                  <Quote size={14} /> {showQuote ? t('Hide the quoted message') : t('Quoted message')}
                </button>
                <Action className="small" icon={<X size={12} />} label={t('Leave out the quoted message')} onClick={leaveOut} />
                {showQuote && <QuoteFrame html={draft.quote} images={!!draft.quoteImages} dark={dark} />}
              </div>
            )
          )
        }
        placeholder={[
          t('Write your message…'),
          (hints.snippets || hints.templates) && (hints.templates ? t('Type ; for a snippet or template.') : t('Type ; for a snippet.')),
          hints.ai && t('{key} writes it with AI.', { key: shown(COMPOSING.ai) }),
          hints.dictation && t('{key} dictates.', { key: shown(COMPOSING.dictate) }),
        ]
          .filter(Boolean)
          .join(' ')}
      />
    </div>
  )
}
