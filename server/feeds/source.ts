import { isOn } from '../settings.ts'
import { addSource, type Source } from '../mail/sources.ts'
import { t } from '../text/words.ts'
import * as store from './store.ts'
import { FEEDS } from '../mail/listed.ts'
import * as items from './items.ts'
import * as reading from './reading.ts'
import * as fetching from './fetching.ts'
import { sidebarFolders } from './folders.ts'

function setFlag(uids: (number | string)[], flag: string, value: boolean) {
  if (flag === 'seen') return items.markSeen(uids, value)
  if (flag === 'starred') return items.star(uids, value)
  throw new Error(t('Feeds have no such flag.'))
}

const feedSource: Source = {
  id: FEEDS,
  email: 'Feeds',
  kind: 'feeds',
  folders: async () => sidebarFolders(),
  page: async (path, at, split, oldest, size) => reading.page(path, at, oldest, size),
  search: async (path, q, deep, at, most) => ({ messages: reading.search(path, q, undefined, most) }),
  best: async () => [],
  message: async (path, uid, options) => reading.message(uid, options),
  conversation: async () => [],
  trashed: async () => [],
  inFolder: async () => [],
  setFlag: async (path, uids, flag, value) => setFlag(uids, flag, value),
  unread: async () => reading.unreadByPlace().INBOX,
  unreadUids: async (path) => reading.unreadUids(path),
  move: async (folder, moving, to) => items.move(folder, moving, to),
  restore: async (move) => items.restore(move),
  refresh: (path = 'INBOX') => fetching.fetchPlace(path),
}

addSource(feedSource, () => isOn('feeds') && store.list().length > 0)
