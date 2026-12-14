import { CircleAlert, CircleDot, Folder as FolderIcon, FolderOpen, Plus, Rss, Settings2, Star, Sun, type LucideIcon } from 'lucide-react'
import type { DragEvent, MouseEvent, ReactElement } from 'react'
import { FEEDS } from '../../../server/mail/listed.ts'
import { classes } from '../classes'
import { useContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { folding, NavFolder, NavItem, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { FeedIcon } from '../components/FeedIcon'
import type { View } from '../app/view'
import type { Folder, Folders } from '../../../server/api/mail.ts'
import { foldKey } from '../../../server/mail/foldernames.ts'
import { inOrder, moved, useDropInto, useReorder, type Spot } from '../order'
import { feedName } from './folders'

type FeedSpot = Spot & { feed?: Folder }

const FEED_ICONS: Record<string, LucideIcon> = { inbox: Rss, today: Sun, unread: CircleDot, starred: Star }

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
}: {
  folders?: Folders
  unread: Record<string, number>
  view: View
  collapsed: string[]
  onCollapse: (id: string) => void
  onView: (view: View) => void
  onSubscribe: () => void
  onManage: () => void
  onMoveFeed: (feedId: string, folder: string) => void
  order?: string[]
  onOrder: (paths: string[]) => void
  feedMenu?: (path?: string) => Command[]
}) {
  const all = folders?.all ?? []
  const { open, menu } = useContextMenu()
  const ordered = inOrder(all, (f) => f.path, order)
  const feedFolders = inOrder(folders?.withRole('folder') ?? [], (f) => f.path, order)
  const feedsIn = (parent: string) => ordered.filter((f) => !f.role && (f.parent ?? '') === parent)
  const reorder = useReorder<FeedSpot>((from, to, after) =>
    onOrder(moved([...feedFolders, ...feedFolders.flatMap((g) => feedsIn(g.path)), ...feedsIn('')].map((f) => f.path), from.key, to.key, after)),
  )
  const moving = () => reorder.dragging.current?.feed
  const dropInto = useDropInto()
  const fold = folding(collapsed, onCollapse)
  const openMenu = (e: MouseEvent, path?: string) => open(e, feedMenu?.(path) ?? [])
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
      after={alert && <CircleAlert size={13} className="alert" aria-label={t('Couldn’t be fetched')} />}
      onClick={() => onView(folder ? { account: FEEDS, folder } : { account: FEEDS })}
      onContextMenu={(e) => openMenu(e, folder ?? folders?.byRole('inbox')?.path)}
    />
  )
  const feed = (f: Folder, depth: number) =>
    item(f.path, f.name, <FeedIcon id={f.path} icon={f.icon} />, unread[f.path], depth, f.error ? `${f.url}\n${f.error}` : f.url, Boolean(f.error), {
      group: `feeds ${f.parent ?? ''}`,
      key: f.path,
      feed: f,
    })
  const into = (path: string) => {
    const moveInto = () => {
      const feed = moving()!
      reorder.end()
      onMoveFeed(feed.path, path && folders!.at(path)!.name)
    }
    const target = dropInto(path, () => (moving()!.parent ?? '') !== path, moveInto)
    const holdingFeed = (handle: (e: DragEvent<HTMLElement>) => void) => (e: DragEvent<HTMLElement>) => moving() && (e.stopPropagation(), handle(e))
    return { ...target, onDragOver: holdingFeed(target.onDragOver), onDrop: holdingFeed(target.onDrop) }
  }
  const tree = into('')
  return (
    <SideNav
      label={t('Feeds')}
      {...reorder.nowhere}
      foot={
        <>
          <NavItem icon={Plus} label={t('Subscribe to a feed…')} onClick={onSubscribe} />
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
        <div {...tree} className={classes('feed-tree', tree.className)} onContextMenu={(e) => openMenu(e)}>
          {feedFolders.map((g) => {
              const folded = fold(foldKey(FEEDS, g.path))
              return (
                <NavFolder
                  key={g.path}
                  {...into(g.path)}
                  {...folded}
                  name={g.name}
                  row={item(g.path, g.name, folded.open ? FolderOpen : FolderIcon, unread[g.path], 0, undefined, false, { group: 'folders', key: g.path })}
                >
                  {feedsIn(g.path).map((f) => feed(f, 1))}
                </NavFolder>
              )
            })}
          {feedsIn('').map((f) => feed(f, 0))}
        </div>
      {menu}
    </SideNav>
  )
}
