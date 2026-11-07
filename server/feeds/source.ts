import { settings } from '../settings.ts'
import { addSource, type MessageOptions, type Source } from '../mail/sources.ts'
import type { Message } from '../api/mail.js'
import * as store from './store.ts'
import * as reading from './reading.ts'
import * as fetching from './fetching.ts'

/** Whether feeds are enabled in Settings → Feeds: off until switched on, but on for anyone who followed feeds before the switch existed. */
export const feedsOn = () => settings().feeds ?? store.list().length > 0

const feedSource: Source = {
  id: store.ID,
  email: 'Feeds',
  kind: 'feeds',
  folders: async () => reading.folders(),
  // Loading the first page of a feed folder fetches its feeds, like a mail folder syncing; see feeds.soon.
  page: async (path, at, split, oldest) => {
    if (at == null) fetching.soon(path).catch(() => {})
    return reading.page(path, at, oldest)
  },
  search: async (path, q, deep, at, most) => ({ messages: reading.search(path, q, undefined, most), deeper: undefined }),
  message: async (path, uid, { peek, whole }: MessageOptions = {}): Promise<Message> => reading.message(uid, { peek, whole }),
  // Each feed item is its own conversation.
  conversation: async () => [],
  inFolder: async () => [],
  setFlag: async (path, uids, flag, value) => reading.setFlag(uids, flag, value),
  unread: async () => reading.unread().INBOX,
  move: async (folder, items, to) => reading.move(folder, items, to),
  restore: async (move) => reading.restore(move),
}

addSource(feedSource, () => feedsOn() && store.list().length > 0)
