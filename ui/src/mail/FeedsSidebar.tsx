import { ChevronRight, CircleAlert, CircleDot, Folder as FolderIcon, Plus, Rss, Settings2, Star, Sun, type LucideIcon } from 'lucide-react'
import { useRef, useState, type DragEvent, type MouseEvent, type ReactElement } from 'react'
import { FEEDS, type Folder } from '../api'
import { ContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { NavGroup, NavItem, SideNav } from '../components/SideNav'
import { phrase, t } from '../i18n'
import { useKey } from '../keys'
import { FeedIcon } from '../settings/Feeds'
import type { View } from './Sidebar'

const FEED_ICONS: Record<string, LucideIcon> = { inbox: Rss, today: Sun, unread: CircleDot, starred: Star }
/** The names of the feeds' own folders, by role, in English as the server has them; `t` gives them in the language shown. */
const FEED_NAMES: Record<string, string> = { inbox: phrase('All feeds'), today: phrase('Today'), unread: phrase('Unread'), starred: phrase('Starred') }
export const feedName = (f: Folder) => (f.role && FEED_NAMES[f.role] ? t(FEED_NAMES[f.role]) : f.name)

/**
 * The feeds' sidebar: All feeds, Today, Unread and Starred, then below a line the folders of feeds, each folding away the
 * feeds in it, and the feeds in none. Folded, a folder is in `collapsed` as `feeds:` and its path, as the feeds themselves are as
 * `feeds`. A feed whose last fetch failed says so, and why on hover. A right-click on the feeds or below them makes a
 * folder; on the feeds' own folders, a folder or a feed, it offers what can be done with it. A feed dragged onto a folder,
 * or onto one of the feeds in it, goes into it; dropped anywhere else among the feeds, it leaves its folder.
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
  folderMenu,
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
  /** A feed dragged onto a folder of feeds, by the folder's name, or out of its folder, with ''. */
  onMoveFeed: (feedId: string, folder: string) => void
  /** What a right-click offers: on the feeds without a path, else on one of the feeds' own folders, a folder of feeds or a feed. */
  folderMenu?: (accountId: string, path?: string) => Command[]
  onHide: () => void
}) {
  const key = useKey()
  const all = folders ?? []
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  // The feed being dragged, read from the ref as the sidebar's own drags are; and the folder it is over, '' for none.
  const moving = useRef<Folder | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const openMenu = (e: MouseEvent, path?: string) => {
    const items = folderMenu?.(FEEDS, path) ?? []
    if (!items.length) return
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  const item = (folder: string | undefined, label: string, icon: LucideIcon | ReactElement, count = 0, depth = 0, title?: string, alert?: boolean) => (
    <NavItem
      key={folder ?? 'inbox'}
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
  const feed = (f: Folder, depth: number) => (
    <div
      key={f.path}
      className="feed-drag"
      draggable
      onDragStart={(e) => {
        e.stopPropagation()
        e.dataTransfer?.setData('text/plain', f.name)
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
        moving.current = f
      }}
      onDragEnd={() => ((moving.current = null), setOver(null))}
    >
      {item(f.path, f.name, <FeedIcon id={f.path} icon={f.icon} />, unread[f.path], depth, f.error ? `${f.url}\n${f.error}` : f.url, Boolean(f.error))}
    </div>
  )
  /** Where a feed dragged goes: into the folder at `path`, or with '' out of any. Where it already is takes nothing. */
  const into = (path: string) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!moving.current) return
      e.stopPropagation()
      if ((moving.current.parent ?? '') === path) return setOver(null)
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      if (over !== path) setOver(path)
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      const f = moving.current
      if (!f) return
      e.preventDefault()
      e.stopPropagation()
      moving.current = null
      setOver(null)
      if ((f.parent ?? '') !== path) onMoveFeed(f.path, path && all.find((g) => g.path === path)!.name)
    },
  })
  return (
    <SideNav label={t('Feeds')} hideKey={key('sidebar')} onHide={onHide}>
      <NavGroup
        className="sidebar-feeds"
        name={t('Feeds')}
        badge={
          <span className="badge feeds" aria-hidden>
            <Rss size={11} strokeWidth={2.75} />
          </span>
        }
        open={!collapsed.includes(FEEDS)}
        onToggle={() => onCollapse(FEEDS)}
        count={unread.INBOX}
        head={{ onContextMenu: (e) => openMenu(e) }}
        actions={
          <>
            <button className="icon small" title={t('Subscribe to a feed')} aria-label={t('Subscribe to a feed')} onClick={onSubscribe}>
              <Plus size={13} />
            </button>
            <button className="icon small" title={t('Feed settings')} aria-label={t('Feed settings')} onClick={onManage}>
              <Settings2 size={13} />
            </button>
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
        <div className={over === '' ? 'feed-tree drop-into' : 'feed-tree'} {...into('')} onContextMenu={(e) => openMenu(e)}>
          {all
            .filter((f) => f.role === 'folder')
            .map((g) => {
              const shut = collapsed.includes(`${FEEDS}:${g.path}`)
              return (
                <div key={g.path} className={over === g.path ? 'feed-folder drop-into' : 'feed-folder'} {...into(g.path)}>
                  <button className="fold" aria-expanded={!shut} aria-label={shut ? t('Unfold {folder}', { folder: g.name }) : t('Fold {folder}', { folder: g.name })} onClick={() => onCollapse(`${FEEDS}:${g.path}`)}>
                    <ChevronRight size={12} className="chevron" />
                  </button>
                  {item(g.path, g.name, FolderIcon, unread[g.path])}
                  {!shut && all.filter((f) => !f.role && f.parent === g.path).map((f) => feed(f, 1))}
                </div>
              )
            })}
          {all.filter((f) => !f.role && !f.parent).map((f) => feed(f, 0))}
        </div>
      </NavGroup>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </SideNav>
  )
}
