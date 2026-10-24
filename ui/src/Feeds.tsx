import { Download, Plus, Rss, Upload } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { api, feedIconUrl, opmlUrl, type FeedClick, type Imported, type ListOrder } from './api'
import { t, tn } from './i18n'
import { shown } from './keys'
import { computer } from './platform'
import { Choice, Hint, Switch } from './Settings'

/** A feed's site's icon, or the feeds' own where it has none. */
export function FeedIcon({ id, icon, size = 15 }: { id: string; icon?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false)
  if (!icon || failed) return <Rss size={size} />
  return <img className="feed-icon" src={feedIconUrl(id, icon)} width={size} height={size} alt="" onError={() => setFailed(true)} />
}

/**
 * Settings → Feeds: whether there are feeds at all, off until turned on; and once on, the order items list in, what a
 * click on one does, where their pages open, and following feeds, or bringing them from another reader's OPML file and
 * taking them to one. Each feed is renamed, moved, fetched or unsubscribed from with a right-click in the sidebar. Off,
 * they leave the sidebar and the palette and are not fetched, but what they brought is kept for when they are on again.
 */
export function FeedSettings({
  on,
  onTurn,
  behind,
  onBehind,
  browser,
  order,
  onOrder,
  click,
  onClick,
  onSubscribe,
  onChanged,
}: {
  on: boolean
  onTurn: (on: boolean) => void
  /** Whether items' pages open behind Dispatch; without `onBehind`, as outside the Mac app, there is no choosing. */
  behind: boolean
  onBehind?: (behind: boolean) => void
  /** The default browser's name: Chrome comes forward with each page whatever it is asked, which is said here. */
  browser?: string | null
  /** The order items list in. */
  order: ListOrder
  onOrder: (order: ListOrder) => void
  /** What a click on an item in the list does: read it here, or open its page. */
  click: FeedClick
  onClick: (click: FeedClick) => void
  onSubscribe: () => void
  onChanged: () => void
}) {
  return (
    <div className="feeds">
      <h2>{t('Feeds')}</h2>
      <Switch label={t('Feeds')} checked={on} onChange={onTurn} />
      <Hint>
        {computer(t('RSS, Atom and JSON feeds, below the accounts. Fetched every quarter of an hour, or less often where a site asks, kept on this Mac; read items go after a month unless starred.'))}
      </Hint>
      {on && (
        <>
          <Choice
            label={t('List items')}
            value={order}
            options={[
              ['newest', t('Newest first')],
              ['oldest', t('Oldest first')],
            ]}
            onChange={onOrder}
          />
          <Hint>{t('Oldest first, you read a feed in the order it was written, and new items come at the end.')}</Hint>
          <Choice
            label={t('Clicking an item')}
            value={click}
            options={[
              ['read', t('Reads it here')],
              ['page', t('Opens its page')],
            ]}
            onChange={onClick}
          />
          <Hint>{shown(t('Opening its page marks it read. Either way, ↵ reads it here and ⇧O opens its page.'))}</Hint>
        </>
      )}
      {on && onBehind && (
        <>
          <Switch label={t('Open pages behind Dispatch')} checked={behind} onChange={onBehind} />
          <Hint>{shown(t('An item’s page, opened with ⇧O, a click or its link, waits in the browser while you go on through the list.'))}</Hint>
          {/^Google Chrome/.test(browser ?? '') && <Hint>{t('Chrome doesn’t allow this: it comes forward with each page it opens.')}</Hint>}
        </>
      )}
      {on && <Following onSubscribe={onSubscribe} onChanged={onChanged} />}
    </div>
  )
}

/**
 * Following feeds: one by its address, or those of another reader's OPML file; and taking those followed to one.
 * `onChanged` hears of feeds brought.
 */
function Following({ onSubscribe, onChanged }: { onSubscribe: () => void; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [imported, setImported] = useState<Imported | null>(null)
  const file = useRef<HTMLInputElement>(null)

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0]
    e.target.value = ''
    if (!chosen) return
    setImported(null)
    setError(null)
    setBusy(true)
    try {
      setImported(await api<Imported>('feeds/opml', { text: await chosen.text() }))
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Hint>{t('Right-click a feed in the sidebar to rename it, move it to a folder, fetch it now or unsubscribe from it.')}</Hint>
      {error && <div className="error">{error}</div>}
      {busy && (
        <p className="muted small">
          <span className="spinner inline" /> {t('Following the feeds in the file…')}
        </p>
      )}
      {imported && (
        <div className="imported" role="status">
          {imported.added ? tn(imported.added, 'Subscribed to {n} feed.', 'Subscribed to {n} feeds.') : t('No new feeds.')}
          {imported.known > 0 && ' ' + t('{n} you follow already.', { n: imported.known })}
          {imported.failed.length > 0 && (
            <>
              {' ' + t('{n} could not be fetched:', { n: imported.failed.length })}
              <ul>
                {imported.failed.map((f) => (
                  <li key={f.url}>
                    {f.title || f.url} <span className="muted">({f.error})</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <div className="feed-actions">
        <button className="ghost" onClick={onSubscribe}>
          <Plus size={15} /> {t('Subscribe')}
        </button>
        <button className="ghost" disabled={busy} onClick={() => file.current?.click()}>
          <Upload size={15} /> {t('Import OPML')}
        </button>
        <input ref={file} type="file" accept=".opml,.xml,text/x-opml,text/xml,application/xml" hidden aria-label={t('OPML file')} onChange={importFile} />
        <a className="ghost" href={opmlUrl()} download={t('Dispatch feeds.opml')}>
          <Download size={15} /> {t('Export OPML')}
        </a>
      </div>
    </>
  )
}
