import { Download, Plus, Rss } from 'lucide-react'
import { call, opmlUrl } from '../api'
import { t, tn } from '../i18n'
import { shown } from '../keys'
import { mac } from '../platform'
import { useSettingsUndo } from './undoing'
import { useImport } from './useImport'
import { Choice, Group, Hint, Switch } from '../components/Controls'
import type { SectionEntry } from './sections'
import { sectionOn } from '../../../server/sections.ts'
import type { FeedClick, Settings } from '../../../server/api/settings.ts'
import type { ListOrder } from '../../../server/api/mail.ts'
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
    { label: phrase('Open pages behind Dispatch'), also: 'feeds browser background focus', when: (settings, desktop) => feedsOn(settings) && desktop.open && mac },
    { label: phrase('Import OPML'), also: 'feeds export opml subscribe', when: feedsOn },
  ],
}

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
  behind: boolean
  onBehind?: (behind: boolean) => void
  browser?: string | null
  order: ListOrder
  onOrder: (order: ListOrder) => void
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
            {/^Google Chrome/.test(browser ?? '') && <Hint>{t('This doesn’t work with Chrome.')}</Hint>}
          </>
        )}
      </Group>
      <Group title={t('Subscriptions')}>
        <Following onSubscribe={onSubscribe} onChanged={onChanged} />
      </Group>
    </div>
  )
}

function Following({ onSubscribe, onChanged }: { onSubscribe: () => void; onChanged: () => void }) {
  const { cannotUndo } = useSettingsUndo()
  const { busy, error, imported, button } = useImport(
    { label: t('Import OPML…'), kind: t('OPML file'), accept: '.opml,.xml,text/x-opml,text/xml,application/xml' },
    (text) => cannotUndo(call('POST /api/feeds/opml', { text })),
    onChanged,
  )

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
          <Plus size={15} /> {t('Subscribe…')}
        </button>
        {button}
        <a className="ghost" href={opmlUrl()} download={t('Dispatch feeds.opml')}>
          <Download size={15} /> {t('Export OPML')}
        </a>
      </div>
    </>
  )
}
