import { Rss } from 'lucide-react'
import { call } from '../api'
import { SubscribeForm } from '../components/SubscribeForm'
import { t } from '../i18n'
import type { Feed } from '../../../server/api/feeds.js'

/** Follows a feed by its URL, or one of those a site offers, listed as its URL is typed or pasted. */
export function Subscribe({ onDone, onClose }: { onDone: (feed: Feed) => void; onClose: () => void }) {
  return (
    <div className="scrim high" onMouseDown={onClose}>
      <SubscribeForm
        icon={<Rss size={16} />}
        label={t('Feed or site address')}
        placeholder={t('Subscribe to a feed… its address, or the site’s')}
        fetching={t('Looking for feeds…')}
        hint={t('Press Enter to subscribe. New posts show under Feeds, without notifications.')}
        find={async (url) => (await call('POST /api/feeds/find', { url })).map((feed) => ({ ...feed, note: feed.following ? t('Following') : undefined }))}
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
