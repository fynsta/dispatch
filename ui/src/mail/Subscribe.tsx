import { Rss } from 'lucide-react'
import { call, type Feed } from '../api'
import { SubscribeForm } from '../components/SubscribeForm'
import { t } from '../i18n'

/** Follows a feed by its URL, or by a site's URL, from which Dispatch discovers the feed. */
export function Subscribe({ onDone, onClose }: { onDone: (feed: Feed) => void; onClose: () => void }) {
  return (
    <div className="scrim high" onMouseDown={onClose}>
      <SubscribeForm
        icon={<Rss size={16} />}
        label={t('Feed or site address')}
        placeholder={t('Subscribe to a feed… its address, or the site’s')}
        fetching={t('Looking for the feed…')}
        hint={t('Press Enter to subscribe. New posts show under Feeds, without notifications.')}
        subscribe={async (url) => {
          const feed = await call('POST /api/feeds', { url })
          onClose()
          onDone(feed)
        }}
        onClose={onClose}
      />
    </div>
  )
}
