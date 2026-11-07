import { call, FEEDS } from '../api'
import type { Bodies } from '../mail/bodies'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { feedName } from '../mail/FeedsSidebar'
import type { View } from '../mail/Sidebar'
import { askFolderName } from './folders'
import type { Shared } from './shared'
import type { Feed } from '../../../server/api/feeds.js'
import type { Folder } from '../../../server/api/mail.js'
import type { Settings } from '../../../server/api/settings.js'
import { foldKey } from '../../../server/mail/foldernames.ts'

/**
 * Feed actions: the sidebar's context menu for feeds and feed folders, mark all read, follow/unfollow, and turning
 * feeds on or off in Settings → Feeds.
 */
export function feedActions({
  setSettings,
  notify,
  setOverlay,
  openSettings,
  remember,
  folders,
  refreshFolders,
  refreshUnread,
  sidebar,
  saveSidebar,
  view,
  setView,
  show,
  load,
  bodies,
}: Shared & {
  folders: Record<string, Folder[]>
  refreshFolders: () => Promise<Record<string, Folder[]>>
  refreshUnread: () => void
  sidebar: NonNullable<Settings['sidebar']>
  saveSidebar: (changes: NonNullable<Settings['sidebar']>) => void
  view: View
  setView: (view: View) => void
  /** Shows a view; picking a view ends any search. */
  show: (view: View) => void
  load: () => void
  bodies: Bodies
}) {
  const inFeeds = view.account === FEEDS

  /** Context menu for a right-click in the feeds sidebar: the head (no path), a built-in entry (All feeds, Today, Unread, Starred), a feed folder or a feed. */
  function feedMenu(path?: string): Command[] {
    const item = path ? folders[FEEDS]?.find((f) => f.path === path) : undefined
    const read = { id: 'menu:read', label: t('Mark all read'), group: '', run: () => markAllRead(item?.path ?? 'INBOX') }
    if (!item)
      return [
        read,
        { id: 'menu:new', label: t('New folder…'), group: '', run: newFeedFolder },
        { id: 'menu:subscribe', label: t('Subscribe to a feed…'), group: '', run: () => setOverlay({ name: 'subscribe' }) },
        { id: 'menu:manage', label: t('Feed settings…'), group: '', run: () => openSettings('feeds') },
      ]
    if (item.role === 'folder')
      return [
        read,
        { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFeedFolder(item.name) },
        { id: 'menu:delete', label: t('Delete folder'), group: '', run: () => deleteFeedFolder(item.name) },
      ]
    if (item.role) return [read]
    return [
      read,
      { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFeed(item) },
      { id: 'menu:move', label: t('Move to folder…'), group: '', run: () => chooseFeedFolder(item) },
      { id: 'menu:refresh', label: t('Fetch now'), group: '', run: () => refreshFeed(item) },
      item.articles === false
        ? { id: 'menu:articles', label: t('Show whole articles'), group: '', run: () => setArticles(item, true) }
        : { id: 'menu:articles', label: t('Show only what the feed sends'), group: '', run: () => setArticles(item, false) },
      { id: 'menu:address', label: t('Change address…'), group: '', run: () => changeFeedAddress(item) },
      ...(item.url ? [{ id: 'menu:copy', label: t('Copy the feed’s address'), group: '', run: () => copyFeedAddress(item.url!) }] : []),
      { id: 'menu:delete', label: t('Unsubscribe…'), group: '', run: () => confirmUnfollow([item.path]) },
    ]
  }

  /** Path of the shown feeds folder; 'INBOX' means all feeds. */
  const shownPath = () => (inFeeds && view.folder) || 'INBOX'
  const nameOf = (path: string) => {
    const f = folders[FEEDS]?.find((g) => g.path === path)
    return f ? feedName(f) : t('All feeds')
  }

  /** Marks every item in a feeds folder read (context menu, ⌘K); Z marks them unread again. */
  async function markAllRead(path: string) {
    const name = nameOf(path)
    let uids: number[]
    try {
      uids = (await call('POST /api/feeds/read', { path })).uids
    } catch (e) {
      return notify((e as Error).message)
    }
    if (!uids.length) return notify(t('Nothing unread in {feed}', { feed: name }))
    const after = () => (refreshUnread(), inFeeds && load())
    after()
    remember({
      run: async () => {
        try {
          await call('POST /api/flag', { items: uids.map((uid) => ({ accountId: FEEDS, folder: 'INBOX', uid })), flag: 'seen', value: false })
        } catch (e) {
          return notify((e as Error).message)
        }
        after()
        notify(t('Undone'))
      },
    })
    notify(tn(uids.length, 'Marked {n} item in {feed} read', 'Marked {n} items in {feed} read', { feed: name }), true)
  }

  /** ⌘K commands in the feeds: mark the shown folder read; for a single feed, toggle whole articles. */
  const commands = (): Command[] => {
    if (!inFeeds) return []
    const feed = folders[FEEDS]?.find((f) => f.path === shownPath() && !f.role)
    return [
      { id: 'feeds-read', ...named('Mark all read in {feed}', { feed: nameOf(shownPath()) }), group: t('Feeds'), run: () => markAllRead(shownPath()) },
      ...(feed
        ? [
            feed.articles === false
              ? { id: 'feeds-articles', ...named('Show whole articles in {feed}', { feed: feed.name }), group: t('Feeds'), run: () => setArticles(feed, true) }
              : { id: 'feeds-articles', ...named('Show only what {feed} sends', { feed: feed.name }), group: t('Feeds'), run: () => setArticles(feed, false) },
          ]
        : []),
    ]
  }

  /** Chooses whether a feed's items show the whole article fetched from the page (`on`) or only what the feed sends. */
  async function setArticles(feed: Folder, on: boolean) {
    try {
      await call('PATCH /api/feeds/:id', { id: feed.path }, { articles: on })
      bodies.forgetFeed(feed.path)
      await refreshFolders()
      if (inFeeds) load()
      notify(on ? t('Showing whole articles in {feed}', { feed: feed.name }) : t('Showing only what {feed} sends', { feed: feed.name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** ⌘K → New feed folder, or New folder… on the feeds head: asks for the name in the palette. */
  function newFeedFolder() {
    askFolderName(setOverlay, t('Name of the new folder of feeds…'), '', (name) => named('New folder {name}', { name }), async (name) => {
      try {
        const made = await call('POST /api/feeds/folders', { name })
        await refreshFolders()
        notify(t('Made the folder {name}', { name: made.name }))
      } catch (e) {
        notify((e as Error).message)
      }
    })
  }

  /** Renames a feeds folder; it stays shown (or folded) under its new name. */
  function renameFeedFolder(from: string) {
    askFolderName(setOverlay, t('New name for {folder}…', { folder: from }), from, (name) => named('Rename {folder} to {name}', { folder: from, name }), async (name) => {
      try {
        const renamed = (await call('POST /api/feeds/folders/rename', { from, name })).name
        const oldPath = `folder:${from}`
        const collapsed = sidebar.collapsed ?? []
        const folded = foldKey(FEEDS, oldPath)
        if (collapsed.includes(folded)) saveSidebar({ collapsed: collapsed.map((c) => (c === folded ? foldKey(FEEDS, `folder:${renamed}`) : c)) })
        await refreshFolders()
        refreshUnread()
        if (view.account === FEEDS && view.folder === oldPath) setView({ account: FEEDS, folder: `folder:${renamed}` })
        notify(t('Renamed {folder} to {name}', { folder: from, name: renamed }))
      } catch (e) {
        notify((e as Error).message)
      }
    })
  }

  /** Deletes a feeds folder; its feeds stay, outside any folder. */
  async function deleteFeedFolder(name: string) {
    try {
      await call('POST /api/feeds/folders/delete', { name })
      await refreshFolders()
      refreshUnread()
      notify(t('Deleted {folder}; its feeds are in no folder now', { folder: name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Asks in the palette for a feed's new name or address, starting from `text`; ↵ hands what is typed to `change`. */
  function askForFeed(text: string, placeholder: string, label: (typed: string) => Pick<Command, 'label' | 'shown'>, change: (typed: string) => Promise<void>) {
    setOverlay({
      name: 'palette',
      commands: [],
      text,
      placeholder,
      typed: (typed) => ({
        id: 'typed',
        ...label(typed),
        group: t('Feed'),
        run: () => change(typed).catch((e) => notify((e as Error).message)),
      }),
    })
  }

  function renameFeed(feed: Folder) {
    askForFeed(feed.name, t('New name for {feed}…', { feed: feed.name }), (name) => named('Rename {feed} to {name}', { feed: feed.name, name }), async (name) => {
      await call('PATCH /api/feeds/:id', { id: feed.path }, { title: name })
      await refreshFolders()
      notify(t('Renamed {feed} to {name}', { feed: feed.name, name }))
    })
  }

  /** Follows a feed at another address, such as another view of the same site, keeping its name, folder and items. */
  function changeFeedAddress(feed: Folder) {
    askForFeed(feed.url ?? '', t('New address for {feed}…', { feed: feed.name }), (url) => named('Change the address of {feed} to {url}', { feed: feed.name, url }), async (url) => {
      await call('PATCH /api/feeds/:id', { id: feed.path }, { url })
      await refreshFolders()
      refreshUnread()
      if (inFeeds) load()
      notify(t('Changed the address of {feed}', { feed: feed.name }))
    })
  }

  /** Moves a feed (drag in the sidebar, or its menu) into the feeds folder named `folder`; '' takes it out of its folder. */
  async function moveFeed(id: string, folder: string) {
    const feed = folders[FEEDS]?.find((f) => f.path === id)
    const from = folders[FEEDS]?.find((f) => f.path === feed?.parent)?.name
    try {
      await call('PATCH /api/feeds/:id', { id }, { folder })
      await refreshFolders()
      refreshUnread()
      const name = feed?.name ?? t('the feed')
      notify(folder ? t('Moved {feed} to {folder}', { feed: name, folder }) : t('Took {feed} out of {folder}', { feed: name, folder: from ?? t('its folder') }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Palette to move a feed into a folder or out of its current one; typing an unused name creates that folder. */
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
        feedFolders.some((f) => f.name.toLowerCase() === name.trim().toLowerCase())
          ? null
          : { id: 'new-folder', ...named('New folder {name}', { name }), group: feed.name, run: () => moveFeed(feed.path, name) },
    })
  }

  async function refreshFeed(feed: Folder) {
    try {
      await call('POST /api/feeds/refresh', { id: feed.path })
      await refreshFolders()
      refreshUnread()
      if (inFeeds) load()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function copyFeedAddress(url: string) {
    navigator.clipboard
      .writeText(url)
      .then(() => notify(t('Copied the feed’s address')))
      .catch((e) => notify(e.message))
  }

  /** Unsubscribing deletes all of a feed's items, so it always asks for confirmation in the palette. */
  function confirmUnfollow(ids: string[]) {
    if (!ids.length) return
    const name = folders[FEEDS]?.find((f) => f.path === ids[0])?.name ?? t('the feed')
    setOverlay({
      name: 'palette',
      commands: [
        {
          id: 'unsubscribe',
          label: ids.length > 1 ? t('Unsubscribe and forget their items') : t('Unsubscribe and forget its items'),
          group: ids.length > 1 ? '' : name,
          run: () => unfollow(ids),
        },
      ],
      placeholder: ids.length > 1 ? t('Unsubscribe from {n} feeds?', { n: ids.length }) : t('Unsubscribe from {feed}?', { feed: name }),
    })
  }

  /** After following a feed: refreshes the folder list and shows the feed. */
  async function followed(feed: Feed) {
    await refreshFolders().catch(() => {})
    refreshUnread()
    show({ account: FEEDS, folder: feed.id })
    notify(t('Subscribed to {feed}', { feed: feed.title }))
  }

  /** Unfollows feeds and deletes their items; a view of one falls back to all feeds, or to the inbox after the last feed. */
  async function unfollow(ids: string[]) {
    if (!ids.length) return
    const names = ids.map((id) => folders[FEEDS]?.find((f) => f.path === id)?.name ?? t('the feed'))
    try {
      for (const id of ids) await call('DELETE /api/feeds/:id', { id })
    } catch (e) {
      return notify((e as Error).message)
    }
    // A feeds view resets once the folder list no longer holds the feed; otherwise reload the shown list now.
    if (!inFeeds) load()
    await refreshFolders().catch(() => {})
    refreshUnread()
    notify(ids.length > 1 ? t('Unsubscribed from {n} feeds', { n: ids.length }) : t('Unsubscribed from {feed}', { feed: names[0] }))
  }

  /** Settings → Feeds: turns feeds on or off; their folders appear or disappear once the server has applied it. */
  async function turnFeeds(on: boolean) {
    setSettings((s) => ({ ...s, feeds: on }))
    try {
      await call('POST /api/settings', { feeds: on })
    } catch (e) {
      return notify((e as Error).message)
    }
    refreshFolders().catch(() => {})
    refreshUnread()
  }

  return { feedMenu, markAllRead, commands, newFeedFolder, moveFeed, followed, confirmUnfollow, turnFeeds }
}
