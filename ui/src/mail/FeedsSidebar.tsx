import { CircleAlert, CircleDot, Folder as FolderIcon, FolderOpen, Plus, Rss, Settings2, Star, Sun, type LucideIcon } from 'lucide-react'
import { useState, type DragEvent, type MouseEvent, type ReactElement } from 'react'
import { FEEDS } from '../api'
import { ContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { NavFolder, NavItem, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { useKey } from '../keys'
import { FeedIcon } from '../components/FeedIcon'
import type { View } from './Sidebar'
import type { Folder } from '../../../server/api/mail.js'
import { phrase } from '../../../server/text/i18n.ts'
import { foldKey } from '../../../server/mail/foldernames.ts'
import { inOrder, moved, useReorder, type Spot } from '../order'

/** A feed folder dragged among the folders, or a feed (`feed`) among those beside it or into a folder. */
type FeedSpot = Spot & { feed?: Folder }

const FEED_ICONS: Record<string, LucideIcon> = { inbox: Rss, today: Sun, unread: CircleDot, starred: Star }
/** English names of the feeds' own folders by role, as the server has them; translated with `t` for display. */
const FEED_NAMES: Record<string, string> = { inbox: phrase('All feeds'), today: phrase('Today'), unread: phrase('Unread'), starred: phrase('Starred') }
export const feedName = (f: Folder) => (f.role && FEED_NAMES[f.role] ? t(FEED_NAMES[f.role]) : f.name)

/**
 * The feeds' sidebar: All feeds, Today, Unread and Starred, a divider, then folders of feeds (collapsible) and feeds
 * in no folder; the foot has Subscribe and Feed settings. A collapsed folder is in `collapsed` as `feeds:` plus its
 * path. A feed whose last fetch failed shows an alert icon, with the reason on hover. A right-click among the feeds
 * makes a folder; on a built-in folder, a folder or a feed it offers that item's actions. Dragging a feed onto a
 * folder (or onto a feed in it) moves it there; dropping it elsewhere among the feeds takes it out of its folder, and
 * among those beside it, into another place there. Folders are dragged among folders.
 */
export function FeedsSidebar({
  folders,
  unread,
  view,
  collapsed,
  onCollapse,
  onView,
  onSubscribe,
  onManage,
  onMoveFeed,
  order,
  onOrder,
  feedMenu,
  onHide,
}: {
  folders?: Folder[]
  /** Unread items in all feeds (INBOX), Today and each feed, by its ID. */
  unread: Record<string, number>
  view: View
  collapsed: string[]
  onCollapse: (id: string) => void
  onView: (view: View) => void
  onSubscribe: () => void
  onManage: () => void
  /** A feed was dragged into the folder with this name, or out of its folder when `folder` is ''. */
  onMoveFeed: (feedId: string, folder: string) => void
  /** Folders' and feeds' paths in the order they were dragged into, and saving another. */
  order?: string[]
  onOrder: (paths: string[]) => void
  /** The right-click menu's commands: for the feeds area (no path), or for a built-in folder, a feed folder or a feed. */
  feedMenu?: (path?: string) => Command[]
  onHide: () => void
}) {
  const key = useKey()
  const all = folders ?? []
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  // Folders, and feeds among those beside them, in the order dragged into.
  const ordered = inOrder(all, (f) => f.path, order)
  const feedFolders = ordered.filter((f) => f.role === 'folder')
  const feedsIn = (parent: string) => ordered.filter((f) => !f.role && (f.parent ?? '') === parent)
  const reorder = useReorder<FeedSpot>((from, to, after) =>
    onOrder(moved([...feedFolders, ...feedFolders.flatMap((g) => feedsIn(g.path)), ...feedsIn('')].map((f) => f.path), from.key, to.key, after)),
  )
  const moving = () => reorder.dragging.current?.feed
  // The folder a feed dragged out of its own is over ('' for none).
  const [over, setOver] = useState<string | null>(null)
  const openMenu = (e: MouseEvent, path?: string) => {
    const items = feedMenu?.(path) ?? []
    if (!items.length) return
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  const item = (folder: string | undefined, label: string, icon: LucideIcon | ReactElement, count = 0, depth = 0, title?: string, alert?: boolean, spot?: FeedSpot) => (
    <NavItem
      key={folder ?? 'inbox'}
      {...(spot && reorder.row(spot))}
      icon={icon}
      label={label}
      count={count}
      depth={depth}
      current={view.account === FEEDS && view.folder === folder}
      title={title}
      after={alert && <CircleAlert size={13} className="alert" aria-label={t('Could not be fetched')} />}
      onClick={() => onView(folder ? { account: FEEDS, folder } : { account: FEEDS })}
      onContextMenu={(e) => openMenu(e, folder ?? all.find((f) => f.role === 'inbox')?.path)}
    />
  )
  const feed = (f: Folder, depth: number) =>
    item(f.path, f.name, <FeedIcon id={f.path} icon={f.icon} />, unread[f.path], depth, f.error ? `${f.url}\n${f.error}` : f.url, Boolean(f.error), {
      group: `feeds ${f.parent ?? ''}`,
      key: f.path,
      feed: f,
    })
  /**
   * Drop target handlers: a dragged feed goes into the folder at `path`, or out of any folder with ''. Over its own
   * folder, the feeds beside it take it instead, into another place among them.
   */
  const into = (path: string) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      const f = moving()
      if (!f) return
      e.stopPropagation()
      if ((f.parent ?? '') === path) return setOver(null)
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      if (over !== path) setOver(path)
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      const f = moving()
      if (!f) return
      e.preventDefault()
      e.stopPropagation()
      reorder.end()
      setOver(null)
      if ((f.parent ?? '') !== path) onMoveFeed(f.path, path && all.find((g) => g.path === path)!.name)
    },
  })
  return (
    <SideNav
      label={t('Feeds')}
      hideKey={key('sidebar')}
      onHide={onHide}
      {...reorder.nowhere}
      foot={
        <>
          <NavItem icon={Plus} label={t('Subscribe to a feed')} onClick={onSubscribe} />
          <NavItem icon={Settings2} label={t('Feed settings')} onClick={onManage} />
        </>
      }
    >
        {all
          .filter((f) => f.role && f.role !== 'folder')
          .map((f) =>
            f.role === 'inbox'
              ? item(undefined, feedName(f), Rss)
              : item(f.path, feedName(f), FEED_ICONS[f.role!] || Rss, f.role === 'unread' ? unread.INBOX : f.role === 'today' ? unread.today : 0),
          )}
        <hr className="feeds-divider" />
        <div className={over === '' ? 'feed-tree drop-into' : 'feed-tree'} {...into('')} onDragEnd={() => setOver(null)} onContextMenu={(e) => openMenu(e)}>
          {feedFolders.map((g) => {
              const open = !collapsed.includes(foldKey(FEEDS, g.path))
              return (
                <NavFolder
                  key={g.path}
                  className={over === g.path ? 'drop-into' : undefined}
                  {...into(g.path)}
                  name={g.name}
                  open={open}
                  onToggle={() => onCollapse(foldKey(FEEDS, g.path))}
                  row={item(g.path, g.name, open ? FolderOpen : FolderIcon, unread[g.path], 0, undefined, false, { group: 'folders', key: g.path })}
                >
                  {feedsIn(g.path).map((f) => feed(f, 1))}
                </NavFolder>
              )
            })}
          {feedsIn('').map((f) => feed(f, 0))}
        </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </SideNav>
  )
}
