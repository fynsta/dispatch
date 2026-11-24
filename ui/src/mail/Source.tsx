import { Copy } from 'lucide-react'
import { useState } from 'react'
import { useCalled } from '../useCalled'
import { messageAsked } from '../api'
import { Dialog } from '../components/Dialog'
import { t } from '../i18n'
import { subjectOf } from './threads'
import { useCopied } from '../clipboard'
import { LongText } from './LongText'
import type { Summary } from '../../../server/api/mail.js'

/** "Show original": the raw message with headers. */
export function Source({ summary, onClose }: { summary: Summary; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  const { copied, copy } = useCopied()

  useCalled('GET /api/source', [messageAsked(summary)], [summary.id], (r) => setText(r.source), { failed: (e) => setError(e.message) })

  return (
    <Dialog className="sheet source" label={t('Original message')} onClose={onClose}>
      <h2>{t('Original message')}</h2>
      <div className="source-head">
        <span className="muted small">{subjectOf(summary.subject)}</span>
        <span className="spacer" />
        <button className="ghost" onClick={() => text !== null && void copy(text)} disabled={text === null}>
          <Copy size={14} /> {copied ? t('Copied') : t('Copy')}
        </button>
      </div>
      {error ? (
        <div className="error">{error}</div>
      ) : text === null ? (
        <div className="empty empty-small">
          <span className="spinner" />
        </div>
      ) : (
        <LongText text={text} more={(size) => t('… {size} KB more, which Copy takes too', { size })} />
      )}
    </Dialog>
  )
}
