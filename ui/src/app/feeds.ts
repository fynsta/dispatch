import { call } from '../api'
import { FEEDS } from '../../../server/mail/listed.ts'
import type { Bodies } from '../mail/bodies'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { listKey, type Looking } from './view'
import { folderPath } from '../../../server/feeds/spanning.ts'
import { askName, askRename } from './asking'
import type { Listing } from './listing'
import type { Shared } from './screen'
import { failed } from '../toast'
import { markAllRead, markReadCommand } from './markAllRead'
import type { Feed } from '../../../server/api/feeds.ts'
import type { Folder } from '../../../server/api/mail.ts'
import type { Data } from './data'
import { sameName } from '../../../server/text/fold.ts'
import { feedName } from '../mail/folders'
import { toClipboard } from '../clipboard'

export function feedActions({
  notify,
  setOverlay,
  openSettings,
  remember,
  undoable,
  cannotUndo,
  folders,
  refreshFolders,
  refreshUnread,
  refreshSettings,
  view,
  inFeeds,
  setView,
  show,
  search,
  latestView,
  latest,
  bodies,
}: Shared &
  Pick<Looking, 'view' | 'inFeeds' | 'setView' | 'show' | 'search' | 'latestView'> &
  Pick<Listing, 'latest'> & {
    folders: Data['folders']
    refreshFolders: Data['refreshFolders']
    refreshUnread: () => void
    refreshSettings: Data['refreshSettings']
    bodies: Bodies
  }) {
  const feedAt = (path: string) => folders[FEEDS]?.at(path)
  const nameOf = (id: string) => feedAt(id)?.name ?? t('the feed')

  async function showChanged() {
    await refreshFolders()
    refreshUnread()
    void latest.current.reload()
  }

  const showAndSay = (change: Promise<unknown>, done: string, undo: boolean) =>
    void change
      .then(showChanged)
      .then(() => notify(done, undo))
      .catch(failed(notify))
  const changeFeeds = <T>(change: Promise<T>, putBack: (changed: T) => Promise<unknown>, done: string) =>
    showAndSay(undoable(change, (changed) => putBack(changed).then(showChanged)), done, true)
  const changeFeedsForGood = (change: Promise<unknown>, done: string) => showAndSay(cannotUndo(change), done, false)

  const patchFeed = (id: string, change: { url?: string; title?: string; folder?: string; articles?: boolean }) => call('PATCH /api/feeds/:id', { id }, change)

  function feedMenu(path?: string): Command[] {
    const item = path ? feedAt(path) : undefined
    const place = item?.path ?? 'INBOX'
    return [
      { id: 'menu:read', label: t('Mark all read'), group: '', run: () => markPlaceRead(place) },
      { id: 'menu:refresh', label: t('Fetch now'), group: '', run: () => fetchPlace(place) },
      ...(item ? menuOf(item) : allFeedsMenu()),
    ]
  }

  const allFeedsMenu = (): Command[] => [
    { id: 'menu:new', label: t('New folder…'), group: '', run: newFeedFolder },
    { id: 'menu:subscribe', label: t('Subscribe to a feed…'), group: '', run: () => setOverlay({ name: 'subscribe' }) },
    { id: 'menu:manage', label: t('Feed settings'), group: '', run: () => openSettings('feeds') },
  ]

  function menuOf(item: Folder): Command[] {
    if (item.role === 'folder')
      return [
        { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFeedFolder(item.name) },
        { id: 'menu:delete', label: t('Delete…'), group: '', danger: true, run: () => confirmDeleteFolder(item.name) },
      ]
    if (item.role) return []
    return [
      { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFeed(item) },
      { id: 'menu:move', label: t('Move to folder…'), group: '', run: () => chooseFeedFolder(item) },
      articlesToggle(item, 'menu:articles', '', { label: t('Show whole articles') }, { label: t('Show only what the feed sends') }),
      { id: 'menu:address', label: t('Change address…'), group: '', run: () => changeFeedAddress(item) },
      ...(item.url ? [{ id: 'menu:copy', label: t('Copy the feed’s address'), group: '', run: () => void toClipboard(item.url!, t('Copied the feed’s address')) }] : []),
      { id: 'menu:delete', label: t('Unsubscribe…'), group: '', danger: true, run: () => confirmUnfollow([item.path]) },
    ]
  }

  const placeName = (path: string) => {
    const f = feedAt(path)
    return f ? feedName(f) : t('All feeds')
  }

  function markPlaceRead(path: string) {
    const feed = placeName(path)
    void markAllRead(
      { notify, remember },
      {
        places: [{ accountId: FEEDS, folder: path }],
        name: feed,
        after: () => (refreshUnread(), inFeeds && void latest.current.reload()),
        told: (n) => tn(n, 'Marked {n} item in {feed} read', 'Marked {n} items in {feed} read', { feed }),
      },
    )
  }

  function shownCommands(): Command[] {
    if (!inFeeds) return []
    const group = t('Feeds')
    const place = view.folder || 'INBOX'
    const shown = feedAt(place)
    const feed = shown?.role ? undefined : shown
    return [
      markReadCommand(placeName(place), group, () => markPlaceRead(place)),
      ...(feed
        ? [
            articlesToggle(feed, 'feeds-articles', group, named('Show whole articles in {feed}', { feed: feed.name }), named('Show only what {feed} sends', { feed: feed.name })),
            { id: 'unfollow', ...named('Unsubscribe from {feed}…', { feed: feed.name }), group, run: () => confirmUnfollow([feed.path]) },
          ]
        : []),
    ]
  }

  const commands = (): Command[] => [
    { id: 'subscribe', label: t('Subscribe to a feed…'), group: t('Feeds'), run: () => setOverlay({ name: 'subscribe' }) },
    { id: 'new-feed-folder', label: t('New folder of feeds…'), group: t('Feeds'), run: newFeedFolder },
    { id: 'manage-feeds', label: t('Feed settings'), group: t('Feeds'), run: () => openSettings('feeds') },
    ...shownCommands(),
  ]

  function articlesToggle(feed: Folder, id: string, group: string, whole: Pick<Command, 'label' | 'shown'>, sent: Pick<Command, 'label' | 'shown'>): Command {
    const on = feed.articles === false
    return { id, ...(on ? whole : sent), group, run: () => setArticles(feed, on) }
  }

  function setArticles(feed: Folder, on: boolean) {
    const show = (articles: boolean) => patchFeed(feed.path, { articles }).then(() => bodies.outdateFeed(feed.path))
    changeFeeds(show(on), () => show(!on), on ? t('Showing whole articles in {feed}', { feed: feed.name }) : t('Showing only what {feed} sends', { feed: feed.name }))
  }

  const makeFolder = (name: string) => call('POST /api/feeds/folders', { name })
  const removeFolder = (name: string) => call('POST /api/feeds/folders/delete', { name })

  function newFeedFolder() {
    askName(setOverlay, {
      placeholder: t('Name of the new folder of feeds…'),
      group: t('Folder'),
      label: (name) => named('New folder {name}', { name }),
      onName: (name) => changeFeeds(makeFolder(name), (made) => removeFolder(made.name), t('Made the folder {name}', { name })),
    })
  }

  async function renameFolder(from: string, to: string) {
    const showing = latestView.current === listKey({ account: FEEDS, folder: folderPath(from) }, search)
    const { name } = await call('POST /api/feeds/folders/rename', { from, name: to })
    await Promise.all([refreshSettings(), refreshFolders()])
    if (showing) setView({ account: FEEDS, folder: folderPath(name) })
    return name
  }

  const renameFeedFolder = (from: string) =>
    askRename(setOverlay, from, t('Folder'), (to, done) => changeFeeds(renameFolder(from, to), (name) => renameFolder(name, from), done))

  function confirmDeleteFolder(name: string) {
    setOverlay({
      name: 'confirm',
      title: t('Delete {folder}?', { folder: name }),
      detail: t('You stay subscribed to its feeds.'),
      confirm: t('Delete {folder}', { folder: name }),
      danger: true,
      run: () => deleteFeedFolder(name),
    })
  }

  function deleteFeedFolder(name: string) {
    const inIt = (folders[FEEDS]?.all ?? []).filter((f) => f.parent === folderPath(name))
    const restore = async () => {
      await makeFolder(name)
      await Promise.all(inIt.map((feed) => patchFeed(feed.path, { folder: name })))
    }
    changeFeeds(removeFolder(name), restore, t('Deleted {folder}; its feeds are in no folder now', { folder: name }))
  }

  const renameFeed = (feed: Folder) =>
    askRename(setOverlay, feed.name, t('Feed'), (title, done) => changeFeeds(patchFeed(feed.path, { title }), () => patchFeed(feed.path, { title: feed.name }), done))

  function changeFeedAddress(feed: Folder) {
    askName(setOverlay, {
      initial: feed.url ?? '',
      placeholder: t('New address for {feed}…', { feed: feed.name }),
      group: t('Feed'),
      label: (url) => named('Change the address of {feed} to {url}', { feed: feed.name, url }),
      onName: (url) => changeFeedsForGood(patchFeed(feed.path, { url }), t('Changed the address of {feed}', { feed: feed.name })),
    })
  }

  function moveFeed(id: string, folder: string) {
    const feed = feedAt(id)
    const from = feed?.parent ? feedAt(feed.parent)?.name : undefined
    const name = nameOf(id)
    changeFeeds(
      patchFeed(id, { folder }),
      () => patchFeed(id, { folder: from ?? '' }),
      folder ? t('Moved {feed} to {folder}', { feed: name, folder }) : t('Took {feed} out of {folder}', { feed: name, folder: from ?? t('its folder') }),
    )
  }

  function chooseFeedFolder(feed: Folder) {
    const feedFolders = folders[FEEDS]?.withRole('folder') ?? []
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

  const fetchPlace = (path: string) => void call('POST /api/refresh', { accountId: FEEDS, folder: path }).then(refreshFolders).catch(failed(notify))

  function confirmUnfollow(ids: string[]) {
    if (!ids.length) return
    const name = nameOf(ids[0])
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
    void undoable(Promise.resolve(feed), () => unsubscribe([feed.id]).then(showChanged))
    await refreshFolders().catch(() => {})
    refreshUnread()
    show({ account: FEEDS, folder: feed.id })
    notify(t('Subscribed to {feed}', { feed: feed.title }), true)
  }

  async function unsubscribe(ids: string[]) {
    for (const id of ids) await call('DELETE /api/feeds/:id', { id })
  }

  function unfollow(ids: string[]) {
    changeFeedsForGood(unsubscribe(ids), ids.length > 1 ? t('Unsubscribed from {n} feeds', { n: ids.length }) : t('Unsubscribed from {feed}', { feed: nameOf(ids[0]) }))
  }

  return { feedMenu, commands, moveFeed, showFollowed, confirmUnfollow }
}
