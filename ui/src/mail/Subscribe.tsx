import { Rss } from 'lucide-react'
import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { call, type Feed } from '../api'
import { t } from '../i18n'

/** Follows a feed by its URL, or by a site's URL, from which Dispatch discovers the feed. */
export function Subscribe({ onDone, onClose }: { onDone: (feed: Feed) => void; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!url.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const feed = await call('POST /api/feeds', { url: url.trim() })
      onClose()
      onDone(feed)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    onClose()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <form className="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown} onSubmit={submit}>
        <label className="palette-input">
          <Rss size={16} />
          <input
            autoFocus
            aria-label={t('Feed or site address')}
            value={url}
            onChange={(e) => (setUrl(e.target.value), setError(null))}
            placeholder={t('Subscribe to a feed… its address, or the site’s')}
            disabled={busy}
          />
        </label>
        <div className="palette-list">
          {busy ? (
            <div className="palette-item muted">
              <span className="spinner inline" /> {t('Looking for the feed…')}
            </div>
          ) : error ? (
            <div className="palette-item danger" role="alert">
              {error}
            </div>
          ) : (
            <div className="palette-item muted">{t('Press Enter to subscribe. New posts show under Feeds, without notifications.')}</div>
          )}
        </div>
      </form>
    </div>
  )
}
