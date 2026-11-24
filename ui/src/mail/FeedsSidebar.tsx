import { CircleAlert, CircleDot, Folder as FolderIcon, FolderOpen, Plus, Rss, Settings2, Star, Sun, type LucideIcon } from 'lucide-react'
import { useState, type DragEvent, type MouseEvent, type ReactElement } from 'react'
import { FEEDS } from '../../../server/mail/listed.ts'
import { useContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { NavFolder, NavItem, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { useKey } from '../keys'
import { FeedIcon } from '../components/FeedIcon'
import type { View } from '../app/view'
import type { Folder } from '../../../server/api/mail.js'
import { foldKey } from '../../../server/mail/foldernames.ts'
import { inOrder, moved, useReorder, type Spot } from '../order'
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
  onHide,
}: {
  folders?: Folder[]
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
  onHide: () => void
}) {
  const key = useKey()
  const all = folders ?? []
  const { open, menu } = useContextMenu()
  const ordered = inOrder(all, (f) => f.path, order)
  const feedFolders = ordered.filter((f) => f.role === 'folder')
  const feedsIn = (parent: string) => ordered.filter((f) => !f.role && (f.parent ?? '') === parent)
  const reorder = useReorder<FeedSpot>((from, to, after) =>
    onOrder(moved([...feedFolders, ...feedFolders.flatMap((g) => feedsIn(g.path)), ...feedsIn('')].map((f) => f.path), from.key, to.key, after)),
  )
  const moving = () => reorder.dragging.current?.feed
  const [over, setOver] = useState<string | null>(null)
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
      onContextMenu={(e) => openMenu(e, folder ?? all.find((f) => f.role === 'inbox')?.path)}
    />
  )
  const feed = (f: Folder, depth: number) =>
    item(f.path, f.name, <FeedIcon id={f.path} icon={f.icon} />, unread[f.path], depth, f.error ? `${f.url}\n${f.error}` : f.url, Boolean(f.error), {
      group: `feeds ${f.parent ?? ''}`,
      key: f.path,
      feed: f,
    })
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
      {menu}
    </SideNav>
  )
}
