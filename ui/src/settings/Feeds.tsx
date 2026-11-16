import { Download, Plus, Rss, Upload } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { call, opmlUrl } from '../api'
import { t, tn } from '../i18n'
import { shown } from '../keys'
import { Choice, Group, Hint, Switch } from '../components/Controls'
import type { SectionEntry } from './sections'
import { sectionOn } from '../../../server/sections.ts'
import type { FeedClick, Settings } from '../../../server/api/settings.js'
import type { Imported } from '../../../server/api/feeds.js'
import type { ListOrder } from '../../../server/api/mail.js'
import { phrase } from '../../../server/text/i18n.ts'

const feedsOn = (settings: Settings) => sectionOn(settings, 'feeds')

export const feedsSection: SectionEntry = {
  id: 'feeds',
  label: phrase('Feeds'),
  icon: Rss,
  find: [
    { label: phrase('Feeds'), also: 'rss atom turn on' },
    { label: phrase('List items'), also: 'feeds order sort oldest newest first reverse', when: feedsOn },
    { label: phrase('Clicking an item'), also: 'feeds click open page browser read', when: feedsOn },
    { label: phrase('Open pages behind Dispatch'), also: 'feeds browser background focus', when: feedsOn },
    { label: phrase('Import OPML'), also: 'feeds export opml subscribe', when: feedsOn },
  ],
}

/**
 * Settings → Feeds, while they are on: item order, what a click on an item does, where item pages open, and
 * subscribing, including OPML import and export. Individual feeds are renamed, moved, fetched or unsubscribed with a
 * right-click in the sidebar.
 */
export function FeedSettings({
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
  /** Whether item pages open behind Dispatch; without `onBehind` (outside the Mac app) the choice isn't offered. */
  behind: boolean
  onBehind?: (behind: boolean) => void
  /** The default browser's name; Chrome always comes to the front, which the settings say. */
  browser?: string | null
  order: ListOrder
  onOrder: (order: ListOrder) => void
  /** What a click on an item does: read it in Dispatch or open its page. */
  click: FeedClick
  onClick: (click: FeedClick) => void
  onSubscribe: () => void
  onChanged: () => void
}) {
  return (
    <div className="feeds">
      <Group>
        <Choice
          label={t('List items')}
          value={order}
          options={[
            ['newest', t('Newest first')],
            ['oldest', t('Oldest first')],
          ]}
          onChange={onOrder}
        />
        <Choice
          label={t('Clicking an item')}
          value={click}
          options={[
            ['read', t('Reads it here')],
            ['page', t('Opens its page')],
          ]}
          onChange={onClick}
        />
        <Hint>{shown(t('Either way, ↵ reads it here and ⇧O opens its page.'))}</Hint>
        {onBehind && (
          <>
            <Switch label={t('Open pages behind Dispatch')} checked={behind} onChange={onBehind} />
            {/^Google Chrome/.test(browser ?? '') && <Hint>{t('Chrome doesn’t allow this: it comes forward with each page it opens.')}</Hint>}
          </>
        )}
      </Group>
      <Group title={t('Subscriptions')}>
        <Following onSubscribe={onSubscribe} onChanged={onChanged} />
      </Group>
    </div>
  )
}

/** Subscribing to a feed or importing an OPML file, and exporting the subscriptions. `onChanged` runs after an import. */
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
      setImported(await call('POST /api/feeds/opml', { text: await chosen.text() }))
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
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
