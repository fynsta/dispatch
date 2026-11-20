import { Copy } from 'lucide-react'
import { useState } from 'react'
import { useCalled } from '../useCalled'
import { Dialog } from '../components/Dialog'
import { t } from '../i18n'
import { toClipboard } from '../clipboard'
import type { Summary } from '../../../server/api/mail.js'

// Characters shown on screen; longer sources are truncated there, but Copy copies everything.
const SHOWN = 500_000

/** "Show original": the raw message with headers. */
export function Source({ summary, onClose }: { summary: Summary; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useCalled('GET /api/source', [{ account: summary.accountId, folder: summary.folder, uid: String(summary.uid) }], [summary.id], (r) => setText(r.source), { failed: (e) => setError(e.message) })

  function copy() {
    if (text === null) return
    void toClipboard(text).then(setCopied)
  }

  return (
    <Dialog className="sheet source" label={t('Original message')} onClose={onClose}>
      <h2>{t('Original message')}</h2>
      <div className="source-head">
        <span className="muted small">{summary.subject || t('(no subject)')}</span>
        <span className="spacer" />
        <button className="ghost" onClick={copy} disabled={text === null}>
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
        <pre>{text.length > SHOWN ? `${text.slice(0, SHOWN)}\n\n${t('… {size} KB more, which Copy takes too', { size: Math.round((text.length - SHOWN) / 1024) })}` : text}</pre>
      )}
    </Dialog>
  )
}
