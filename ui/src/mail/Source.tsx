import { Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, query, type Summary } from '../api'
import { t } from '../i18n'

// More than this is cut short on screen; Copy takes all of it.
const SHOWN = 500_000

/** "Show original": a message as it came, headers and all. */
export function Source({ summary, onClose }: { summary: Summary; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    api<{ source: string }>(`source?${query({ account: summary.accountId, folder: summary.folder, uid: summary.uid })}`)
      .then((r) => setText(r.source))
      .catch((e) => setError(e.message))
  }, [summary.id])

  function copy() {
    if (text === null) return
    navigator.clipboard.writeText(text).then(() => setCopied(true))
  }

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet source" onMouseDown={(e) => e.stopPropagation()}>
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
          <div className="empty small-empty">
            <span className="spinner" />
          </div>
        ) : (
          <pre>{text.length > SHOWN ? `${text.slice(0, SHOWN)}\n\n${t('… {size} KB more, which Copy takes too', { size: Math.round((text.length - SHOWN) / 1024) })}` : text}</pre>
        )}
      </div>
    </div>
  )
}
