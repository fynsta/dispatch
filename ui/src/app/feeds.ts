import { call, FEEDS, type Feed, type Folder, type Settings } from '../api'
import type { Bodies } from '../mail/bodies'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { feedName } from '../mail/FeedsSidebar'
import type { View } from '../mail/Sidebar'
import type { Shared } from './shared'

/**
 * Folders of feeds, and the feeds, from the sidebar's right-click menu, as NetNewsWire has them; marking all of one read;
 * following and unfollowing them; and turning them on and off in Settings → Feeds.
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
  askFolderName,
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
  askFolderName: (placeholder: string, initial: string, label: (name: string) => Pick<Command, 'label' | 'shown'>, onName: (name: string) => void) => void
  sidebar: NonNullable<Settings['sidebar']>
  saveSidebar: (changes: NonNullable<Settings['sidebar']>) => void
  view: View
  setView: (view: View) => void
  /** A view picked, which ends a search. */
  show: (view: View) => void
  load: () => void
  bodies: Bodies
}) {
  const inFeeds = view.account === FEEDS

  /** A right-click in the feeds: on their head with no path, else on All feeds, Today, Unread or Starred, a folder of feeds or a feed. */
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
      ...(item.url ? [{ id: 'menu:copy', label: t('Copy the feed’s address'), group: '', run: () => copyFeedAddress(item.url!) }] : []),
      { id: 'menu:delete', label: t('Unsubscribe…'), group: '', run: () => confirmUnfollow([item.path]) },
    ]
  }

  /** The feeds' folder shown, by its path: INBOX for all of them. */
  const shownPath = () => (inFeeds && view.folder) || 'INBOX'
  const nameOf = (path: string) => {
    const f = folders[FEEDS]?.find((g) => g.path === path)
    return f ? feedName(f) : t('All feeds')
  }

  /** Marks all a folder of the feeds shows read, from its right-click menu or ⌘K; Z marks them unread again. */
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

  /** ⌘K, in the feeds: marks all the folder shown read; in a feed, shows its whole articles or not. */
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

  /** Whether a feed's items show the whole article from their pages, or only what the feed sends. */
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

  /** ⌘K → New feed folder, or New folder… on the feeds' head: its name, typed in the palette. */
  function newFeedFolder() {
    askFolderName(t('Name of the new folder of feeds…'), '', (name) => named('New folder {name}', { name }), async (name) => {
      try {
        const made = await call('POST /api/feeds/folders', { name })
        await refreshFolders()
        notify(t('Made the folder {name}', { name: made.name }))
      } catch (e) {
        notify((e as Error).message)
      }
    })
  }

  /** Renames a folder of feeds; shown, it stays shown by its new name, and folded, folded. */
  function renameFeedFolder(from: string) {
    askFolderName(t('New name for {folder}…', { folder: from }), from, (name) => named('Rename {folder} to {name}', { folder: from, name }), async (name) => {
      try {
        const now = (await call('POST /api/feeds/folders/rename', { from, name })).name
        const was = `folder:${from}`
        const shut = sidebar.collapsed ?? []
        if (shut.includes(`${FEEDS}:${was}`)) saveSidebar({ collapsed: shut.map((c) => (c === `${FEEDS}:${was}` ? `${FEEDS}:folder:${now}` : c)) })
        await refreshFolders()
        refreshUnread()
        if (view.account === FEEDS && view.folder === was) setView({ account: FEEDS, folder: `folder:${now}` })
        notify(t('Renamed {folder} to {name}', { folder: from, name: now }))
      } catch (e) {
        notify((e as Error).message)
      }
    })
  }

  /** Deletes a folder of feeds; its feeds stay, out of any folder. */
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

  function renameFeed(feed: Folder) {
    setOverlay({
      name: 'palette',
      commands: [],
      text: feed.name,
      placeholder: t('New name for {feed}…', { feed: feed.name }),
      typed: (name) => ({
        id: 'name',
        ...named('Rename {feed} to {name}', { feed: feed.name, name }),
        group: t('Feed'),
        run: async () => {
          try {
            await call('PATCH /api/feeds/:id', { id: feed.path }, { title: name })
            await refreshFolders()
            notify(t('Renamed {feed} to {name}', { feed: feed.name, name }))
          } catch (e) {
            notify((e as Error).message)
          }
        },
      }),
    })
  }

  /** A feed dragged in the sidebar, or moved from its menu, into the folder of feeds named `folder`, or with '' out of its folder. */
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

  /** The folders of feeds to move one into, or out of the one it is in; a name no folder has makes that folder. */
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

  /** Unsubscribing forgets everything a feed brought, so it asks once more, in the palette, however it was asked for. */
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

  /** A feed just followed: its folder is listed, and shown. */
  async function followed(feed: Feed) {
    await refreshFolders().catch(() => {})
    refreshUnread()
    show({ account: FEEDS, folder: feed.id })
    notify(t('Subscribed to {feed}', { feed: feed.title }))
  }

  /** Stops following feeds, which forgets what they brought; the view of one goes back to all feeds, or to the inbox after the last. */
  async function unfollow(ids: string[]) {
    if (!ids.length) return
    const names = ids.map((id) => folders[FEEDS]?.find((f) => f.path === id)?.name ?? t('the feed'))
    try {
      for (const id of ids) await call('DELETE /api/feeds/:id', { id })
    } catch (e) {
      return notify((e as Error).message)
    }
    // Its view, if it is shown, goes as the folders are listed without it.
    if (!inFeeds) load()
    await refreshFolders().catch(() => {})
    refreshUnread()
    notify(ids.length > 1 ? t('Unsubscribed from {n} feeds', { n: ids.length }) : t('Unsubscribed from {feed}', { feed: names[0] }))
  }

  /** Settings → Feeds: turns the feeds on or off; their folders come or go once the server has it. */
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
