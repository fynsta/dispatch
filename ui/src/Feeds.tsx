import { CircleAlert, Download, Plus, RotateCw, Rss, Trash2, Upload } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { api, feedIconUrl, opmlUrl, type Feed, type Imported } from './api'
import { t, tn } from './i18n'
import { shortDate } from './MessageList'
import { Hint, Switch } from './Settings'

/** A feed's site's icon, or the feeds' own where it has none. */
export function FeedIcon({ id, icon, size = 15 }: { id: string; icon?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false)
  if (!icon || failed) return <Rss size={size} />
  return <img className="feed-icon" src={feedIconUrl(id, icon)} width={size} height={size} alt="" onError={() => setFailed(true)} />
}

/**
 * Settings → Feeds: whether there are feeds at all, off until turned on; and once on, the feeds followed. Off, they leave
 * the sidebar and the palette and are not fetched, but what they brought is kept for when they are on again.
 */
export function FeedSettings({
  on,
  onTurn,
  behind,
  onBehind,
  onSubscribe,
  onChanged,
}: {
  on: boolean
  onTurn: (on: boolean) => void
  /** Whether items' pages open behind Dispatch; without `onBehind`, as outside the Mac app, there is no choosing. */
  behind: boolean
  onBehind?: (behind: boolean) => void
  onSubscribe: () => void
  onChanged: () => void
}) {
  return (
    <div className="feeds">
      <Switch label={t('Feeds')} checked={on} onChange={onTurn} />
      <Hint>
        {t('RSS, Atom and JSON feeds, below the accounts in the sidebar. Fetched every five minutes while Dispatch runs, and kept on this Mac. Read items go after a month, unless starred.')}
      </Hint>
      {on && onBehind && (
        <>
          <Switch label={t('Open pages behind Dispatch')} checked={behind} onChange={onBehind} />
          <Hint>{t('An item’s page, opened with ⇧O or its link, waits in the browser while you go on through the list.')}</Hint>
        </>
      )}
      {on && <FeedList onSubscribe={onSubscribe} onChanged={onChanged} />}
    </div>
  )
}

/**
 * The feeds followed: each to rename, put in a folder, fetch again or unsubscribe from, with when it was last fetched or why it could not be;
 * and to bring others from another reader's OPML file, or take these to one. `onChanged` hears of every change.
 */
function FeedList({ onSubscribe, onChanged }: { onSubscribe: () => void; onChanged: () => void }) {
  const [feeds, setFeeds] = useState<Feed[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // Unsubscribing forgets everything a feed brought, so it asks once more.
  const [confirming, setConfirming] = useState<string | null>(null)
  const [imported, setImported] = useState<Imported | null>(null)
  const file = useRef<HTMLInputElement>(null)

  const reload = () =>
    api<Feed[]>('feeds')
      .then(setFeeds)
      .catch((e) => setError(e.message))
  useEffect(() => {
    reload()
  }, [])

  async function run(id: string, work: () => Promise<unknown>) {
    setBusy(id)
    setError(null)
    try {
      await work()
      await reload()
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  function rename(feed: Feed, title: string) {
    if (!title.trim() || title.trim() === feed.title) return
    run(feed.id, () => api(`feeds/${feed.id}`, { title }, 'PATCH'))
  }

  // A folder is only the name its feeds share: typing a new one makes it, and taking the last feed out ends it.
  function moveToFolder(feed: Feed, folder: string) {
    if (folder.trim() === (feed.folder ?? '')) return
    run(feed.id, () => api(`feeds/${feed.id}`, { folder: folder.trim() }, 'PATCH'))
  }
  const folders = [...new Set((feeds ?? []).map((f) => f.folder).filter((f): f is string => Boolean(f)))].sort((a, b) => a.localeCompare(b))

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0]
    e.target.value = ''
    if (!chosen) return
    setImported(null)
    run('import', async () => setImported(await api<Imported>('feeds/opml', { text: await chosen.text() })))
  }

  return (
    <>

      {feeds === null && !error && <span className="spinner" />}
      <datalist id="feed-folders">
        {folders.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      {feeds?.length === 0 && <p className="muted">{t('You follow no feeds yet.')}</p>}
      {feeds?.map((feed) => (
        <div key={feed.id} className="feed-row" aria-busy={busy === feed.id || undefined}>
          <FeedIcon id={feed.id} icon={feed.icon} size={18} />
          <div className="feed-about">
            <input
              key={feed.title}
              defaultValue={feed.title}
              aria-label={t('Name of {feed}', { feed: feed.title })}
              onBlur={(e) => rename(feed, e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
            <span className="muted small feed-url" title={feed.url}>
              {feed.url}
            </span>
            <input
              key={`folder ${feed.folder}`}
              className="feed-folder small"
              list="feed-folders"
              defaultValue={feed.folder ?? ''}
              placeholder={t('In no folder')}
              aria-label={t('Folder of {feed}', { feed: feed.title })}
              onBlur={(e) => moveToFolder(feed, e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
            {feed.error ? (
              <span className="small feed-error">
                <CircleAlert size={12} /> {feed.error}
              </span>
            ) : (
              feed.checked && <span className="muted small">{t('Fetched {date}', { date: shortDate(feed.checked) })}</span>
            )}
          </div>
          <button className="icon" title={t('Fetch now')} aria-label={t('Fetch {feed} now', { feed: feed.title })} disabled={busy !== null} onClick={() => run(feed.id, () => api('feeds/refresh', { id: feed.id }))}>
            <RotateCw size={15} />
          </button>
          {confirming === feed.id ? (
            <button className="ghost danger" onClick={() => (setConfirming(null), run(feed.id, () => api(`feeds/${feed.id}`, undefined, 'DELETE')))}>
              {t('Unsubscribe and forget its items')}
            </button>
          ) : (
            <button className="icon" title={t('Unsubscribe')} aria-label={t('Unsubscribe from {feed}', { feed: feed.title })} disabled={busy !== null} onClick={() => setConfirming(feed.id)}>
              <Trash2 size={15} />
            </button>
          )}
        </div>
      ))}

      {error && <div className="error">{error}</div>}
      {busy === 'import' && (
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
        <button className="ghost" disabled={busy !== null} onClick={() => file.current?.click()}>
          <Upload size={15} /> {t('Import OPML')}
        </button>
        <input ref={file} type="file" accept=".opml,.xml,text/x-opml,text/xml,application/xml" hidden aria-label={t('OPML file')} onChange={importFile} />
        {Boolean(feeds?.length) && (
          <a className="ghost" href={opmlUrl()} download={t('Dispatch feeds.opml')}>
            <Download size={15} /> {t('Export OPML')}
          </a>
        )}
      </div>
    </>
  )
}
