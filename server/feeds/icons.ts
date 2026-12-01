import * as log from '../log.ts'
import { getImage } from '../net/http.ts'
import { iconLinks } from './pages.ts'
import { data, feedOf, itemOf, type FeedRow } from './store.ts'
import { getPage, READER } from './web.ts'
import { DAY_MS } from '../text/dates.ts'

const ICON_AGAIN = 7 * DAY_MS

export const iconDue = (feed: Pick<FeedRow, 'icon_checked'>) => !feed.icon_checked || Date.parse(feed.icon_checked) + ICON_AGAIN <= Date.now()

export function storedIcon(id: string) {
  const row = (data().prepare('SELECT icon, icon_type FROM feeds WHERE id = ?').get(id) as Pick<FeedRow, 'icon' | 'icon_type'> | undefined)
  return row?.icon ? { type: row.icon_type, data: Buffer.from(row.icon) } : null
}

async function firstImage(urls: Iterable<string>, own: string) {
  for (const url of urls) {
    const image = await getImage(url, { own, agent: READER }).catch(() => null)
    if (image) return image
  }
  return null
}

async function pageIconLinks(address: string, own: string) {
  const page = await getPage(address, { own }).catch(() => null)
  return iconLinks(page?.body ?? '', page?.url ?? address)
}

export async function itemIcon(uid: number | string) {
  const row = itemOf(uid)
  const address = row?.external ?? row?.link
  if (!row || !address) return null
  return firstImage(await pageIconLinks(address, row.feed_url), row.feed_url)
}

export async function findIcon(id: string, named?: string | null) {
  const feed = feedOf(id)
  if (!feed) return
  try {
    const links = feed.site_url ? await pageIconLinks(feed.site_url, feed.url) : iconLinks('', feed.url)
    const image = await firstImage(new Set([...(named ? [named] : []), ...links]), feed.url)
    if (image) {
      data().prepare('UPDATE feeds SET icon = ?, icon_type = ?, icon_checked = ? WHERE id = ?').run(image.data, image.type, new Date().toISOString(), id)
      return
    }
  } catch (error) {
    log.warn('feeds: could not look for an icon', { feed: id, error })
  }
  data().prepare('UPDATE feeds SET icon_checked = ? WHERE id = ?').run(new Date().toISOString(), id)
}
