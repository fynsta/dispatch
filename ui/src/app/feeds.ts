import { call } from '../api'
import { FEEDS } from '../../../server/mail/listed.ts'
import type { Bodies } from '../mail/bodies'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import type { Looking } from './view'
import { folderPath } from '../../../server/feeds/spanning.ts'
import { askName, askRename, renamed } from './asking'
import type { Shared } from './screen'
import { failed } from './toast'
import { markAllRead, markReadCommand } from './markAllRead'
import type { Feed } from '../../../server/api/feeds.js'
import type { Folder } from '../../../server/api/mail.js'
import type { Data } from './data'
import { sameName } from '../../../server/text/fold.ts'
import { feedName, folderAt } from '../mail/folders'
import { toClipboard } from '../clipboard'

export function feedActions({
  notify,
  setOverlay,
  openSettings,
  remember,
  folders,
  refreshFolders,
  refreshUnread,
  refreshSettings,
  view,
  inFeeds,
  setView,
  show,
  reload,
  bodies,
}: Shared &
  Pick<Looking, 'view' | 'inFeeds' | 'setView' | 'show'> & {
    folders: Record<string, Folder[]>
    refreshFolders: () => Promise<Record<string, Folder[]>>
    refreshUnread: () => void
    refreshSettings: Data['refreshSettings']
    reload: () => void
    bodies: Bodies
  }) {
  const feedAt = (path: string) => folderAt(folders, { account: FEEDS, folder: path })

  async function changeFeeds<T>(work: () => Promise<T>, then: (result: T) => void = () => {}) {
    try {
      const result = await work()
      await refreshFolders()
      then(result)
    } catch (e) {
      failed(notify)(e)
    }
  }

  function feedMenu(path?: string): Command[] {
    const item = path ? feedAt(path) : undefined
    const shown = item?.path ?? 'INBOX'
    const read = { id: 'menu:read', label: t('Mark all read'), group: '', run: () => markFeedRead(shown) }
    const fetchNow = { id: 'menu:refresh', label: t('Fetch now'), group: '', run: () => fetchFeeds(shown) }
    if (!item)
      return [
        read,
        fetchNow,
        { id: 'menu:new', label: t('New folder…'), group: '', run: newFeedFolder },
        { id: 'menu:subscribe', label: t('Subscribe to a feed…'), group: '', run: () => setOverlay({ name: 'subscribe' }) },
        { id: 'menu:manage', label: t('Feed settings…'), group: '', run: () => openSettings('feeds') },
      ]
    if (item.role === 'folder')
      return [
        read,
        fetchNow,
        { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFeedFolder(item.name) },
        { id: 'menu:delete', label: t('Delete'), group: '', danger: true, run: () => deleteFeedFolder(item.name) },
      ]
    if (item.role) return [read, fetchNow]
    return [
      read,
      fetchNow,
      { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFeed(item) },
      { id: 'menu:move', label: t('Move to folder…'), group: '', run: () => chooseFeedFolder(item) },
      articlesToggle(item, 'menu:articles', '', { label: t('Show whole articles') }, { label: t('Show only what the feed sends') }),
      { id: 'menu:address', label: t('Change address…'), group: '', run: () => changeFeedAddress(item) },
      ...(item.url ? [{ id: 'menu:copy', label: t('Copy the feed’s address'), group: '', run: () => void toClipboard(item.url!, t('Copied the feed’s address')) }] : []),
      { id: 'menu:delete', label: t('Unsubscribe…'), group: '', danger: true, run: () => confirmUnfollow([item.path]) },
    ]
  }

  const shownPath = () => (inFeeds && view.folder) || 'INBOX'
  const placeName = (path: string) => {
    const f = feedAt(path)
    return f ? feedName(f) : t('All feeds')
  }

  function markFeedRead(path: string) {
    const feed = placeName(path)
    void markAllRead(
      { notify, remember },
      {
        places: [{ accountId: FEEDS, folder: path }],
        name: feed,
        after: () => (refreshUnread(), inFeeds && reload()),
        told: (n) => tn(n, 'Marked {n} item in {feed} read', 'Marked {n} items in {feed} read', { feed }),
      },
    )
  }

  function shownCommands(): Command[] {
    if (!inFeeds) return []
    const group = t('Feeds')
    const shown = feedAt(shownPath())
    const feed = shown?.role ? undefined : shown
    return [
      markReadCommand(placeName(shownPath()), group, () => markFeedRead(shownPath())),
      ...(feed
        ? [
            articlesToggle(feed, 'feeds-articles', group, named('Show whole articles in {feed}', { feed: feed.name }), named('Show only what {feed} sends', { feed: feed.name })),
            { id: 'unfollow', ...named('Unsubscribe from {feed}', { feed: feed.name }), group, run: () => confirmUnfollow([feed.path]) },
          ]
        : []),
    ]
  }

  const commands = (): Command[] => [
    { id: 'subscribe', label: t('Subscribe to a feed'), group: t('Feeds'), run: () => setOverlay({ name: 'subscribe' }) },
    { id: 'new-feed-folder', label: t('New folder of feeds'), group: t('Feeds'), run: newFeedFolder },
    { id: 'manage-feeds', label: t('Feed settings'), group: t('Feeds'), run: () => openSettings('feeds') },
    ...shownCommands(),
  ]

  function articlesToggle(feed: Folder, id: string, group: string, whole: Pick<Command, 'label' | 'shown'>, sent: Pick<Command, 'label' | 'shown'>): Command {
    const on = feed.articles === false
    return { id, ...(on ? whole : sent), group, run: () => setArticles(feed, on) }
  }

  function setArticles(feed: Folder, on: boolean) {
    void changeFeeds(
      async () => {
        await call('PATCH /api/feeds/:id', { id: feed.path }, { articles: on })
        bodies.outdateFeed(feed.path)
      },
      () => {
        if (inFeeds) reload()
        notify(on ? t('Showing whole articles in {feed}', { feed: feed.name }) : t('Showing only what {feed} sends', { feed: feed.name }))
      },
    )
  }

  function newFeedFolder() {
    askName(setOverlay, {
      placeholder: t('Name of the new folder of feeds…'),
      group: t('Folder'),
      label: (name) => named('New folder {name}', { name }),
      onName: (name) => void changeFeeds(() => call('POST /api/feeds/folders', { name }), (made) => notify(t('Made the folder {name}', { name: made.name }))),
    })
  }

  function renameFeedFolder(from: string) {
    const rename = async (name: string) => {
      const made = await call('POST /api/feeds/folders/rename', { from, name })
      await refreshSettings('sidebar')
      return made
    }
    askRename(setOverlay, from, t('Folder'), (name) => void changeFeeds(() => rename(name), (made) => followRenamed(from, made.name)))
  }

  function followRenamed(from: string, name: string) {
    refreshUnread()
    if (inFeeds && view.folder === folderPath(from)) setView({ account: FEEDS, folder: folderPath(name) })
    notify(renamed(from, name))
  }

  function deleteFeedFolder(name: string) {
    void changeFeeds(
      () => call('POST /api/feeds/folders/delete', { name }),
      () => (refreshUnread(), notify(t('Deleted {folder}; its feeds are in no folder now', { folder: name }))),
    )
  }

  function renameFeed(feed: Folder) {
    askRename(setOverlay, feed.name, t('Feed'), (name, done) => void changeFeeds(() => call('PATCH /api/feeds/:id', { id: feed.path }, { title: name }), () => notify(done)))
  }

  function changeFeedAddress(feed: Folder) {
    askName(setOverlay, {
      initial: feed.url ?? '',
      placeholder: t('New address for {feed}…', { feed: feed.name }),
      group: t('Feed'),
      label: (url) => named('Change the address of {feed} to {url}', { feed: feed.name, url }),
      onName: (url) =>
        void changeFeeds(
          () => call('PATCH /api/feeds/:id', { id: feed.path }, { url }),
          () => {
            refreshUnread()
            if (inFeeds) reload()
            notify(t('Changed the address of {feed}', { feed: feed.name }))
          },
        ),
    })
  }

  function moveFeed(id: string, folder: string) {
    const feed = feedAt(id)
    const from = feed?.parent ? feedAt(feed.parent)?.name : undefined
    const name = feed?.name ?? t('the feed')
    void changeFeeds(
      () => call('PATCH /api/feeds/:id', { id }, { folder }),
      () => {
        refreshUnread()
        notify(folder ? t('Moved {feed} to {folder}', { feed: name, folder }) : t('Took {feed} out of {folder}', { feed: name, folder: from ?? t('its folder') }))
      },
    )
  }

  function chooseFeedFolder(feed: Folder) {
    const feedFolders = (folders[FEEDS] ?? []).filter((f) => f.role === 'folder')
    const from = feedFolders.find((f) => f.path === feed.parent)
    setOverlay({
      name: 'palette',
      commands: [
        ...(from ? [{ id: 'out', ...named('Out of {from}', { from: from.name }), group: feed.name, run: () => moveFeed(feed.path, '') }] : []),
        ...feedFolders.filter((f) => f !== from).map((f) => ({ id: f.path, label: f.name, group: feed.name, run: () => moveFeed(feed.path, f.name) })),
      ],
      placeholder: t('Move {feed} to…', { feed: feed.name }),
      typed: (name) =>
        feedFolders.some((f) => sameName(f.name, name))
          ? null
          : { id: 'new-folder', ...named('New folder {name}', { name }), group: feed.name, run: () => moveFeed(feed.path, name) },
    })
  }

  const fetchFeeds = (path: string) => void changeFeeds(() => call('POST /api/refresh', { accountId: FEEDS, folder: path }))

  function confirmUnfollow(ids: string[]) {
    if (!ids.length) return
    const name = feedAt(ids[0])?.name ?? t('the feed')
    setOverlay({
      name: 'confirm',
      title: ids.length > 1 ? t('Unsubscribe from {n} feeds?', { n: ids.length }) : t('Unsubscribe from {feed}?', { feed: name }),
      detail: ids.length > 1 ? t('Their items go with them.') : t('Its items go with it.'),
      confirm: t('Unsubscribe'),
      danger: true,
      run: () => unfollow(ids),
    })
  }

  async function showFollowed(feed: Feed) {
    await refreshFolders().catch(() => {})
    refreshUnread()
    show({ account: FEEDS, folder: feed.id })
    notify(t('Subscribed to {feed}', { feed: feed.title }))
  }

  async function unfollow(ids: string[]) {
    const names = ids.map((id) => feedAt(id)?.name ?? t('the feed'))
    try {
      for (const id of ids) await call('DELETE /api/feeds/:id', { id })
    } catch (e) {
      return failed(notify)(e)
    }
    if (!inFeeds) reload()
    await refreshFolders().catch(() => {})
    refreshUnread()
    notify(ids.length > 1 ? t('Unsubscribed from {n} feeds', { n: ids.length }) : t('Unsubscribed from {feed}', { feed: names[0] }))
  }

  return { feedMenu, commands, moveFeed, showFollowed, confirmUnfollow }
}
