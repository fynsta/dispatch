import { classes } from '../classes'
import { Bookmark, Check, Clock, CloudOff,FileText, Folder as FolderIcon, FolderOpen, Hash, Inbox, Layers, Mails, MessagesSquare, Plus, RefreshCw, Send, Settings2, ShieldAlert, Star, Tag, Trash2, type LucideIcon } from 'lucide-react'
import { Fragment, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { AccountMark } from '../components/AccountMark'
import { Action } from '../components/Action'
import type { View } from '../app/view'
import { openHereOrInWindow, windowItem } from '../app/windows'
import { accountName } from '../../../server/accounts/names.ts'
import { shownColor } from '../../../server/mail/foldercolors.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { useContextMenu } from '../components/ContextMenu'
import { folding, NavFolder, NavGroup, NavItem, SideNav } from '../components/SideNav'
import { folderAt, folderName, hasRole, isLabelFolder, roleName, sidebarFolders, TOGETHER, unfoldedFolders } from './folders'
import { totalOf } from './searches'
import { moved, useDropInto, useReorder, type Spot } from '../order'
import { t } from '../i18n'
import type { Command } from '../components/Palette'
import type { Account } from '../../../server/api/accounts.js'
import type { Folder, Label } from '../../../server/api/mail.js'
import type { Favorite, SavedSearch } from '../../../server/api/settings.js'
import { favoriteKey, favoriteOf } from './favorites'
import { foldKey, mayIn } from '../../../server/mail/foldernames.ts'
import { labelsAreFolders, providerOf } from '../../../server/mail/providers.ts'

export const ALL_ACCOUNTS = 'all-accounts'

const ICONS: Record<string, LucideIcon> = {
  inbox: Inbox,
  starred: Star,
  snoozed: Clock,
  important: Bookmark,
  drafts: FileText,
  sent: Send,
  archive: Check,
  all: Mails,
  spam: ShieldAlert,
  trash: Trash2,
  history: MessagesSquare,
}
const FOLDERS_BEFORE_LOADED: Folder[] = [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }]

type Dragged = Spot & { account?: string }
const ACCOUNTS = 'accounts'
const FAVORITES = 'favorites'
const folderSpot = (account: string, path: string, parent: string | null | undefined): Dragged => ({ group: `folders ${account} ${parent ?? ''}`, key: path, account })
const splitSpot = (inbox: View, id: string): Dragged => ({ group: `splits ${inbox.account ?? ''}`, key: id })

type Props = {
  accounts: Account[]
  folders: Record<string, Folder[]>
  unread: Record<string, number>
  drafts?: Record<string, number>
  sharedUnread?: Record<string, Record<string, number>>
  offline: string[]
  waiting: string[]
  onOffline: (accountId: string) => void
  view: View
  together: boolean
  collapsed: string[]
  folderOrder: Record<string, string[]>
  onView: (view: View) => void
  onCollapse: (key: string) => void
  onOrderAccounts: (ids: string[]) => void
  onOrderFolders: (accountId: string, paths: string[]) => void
  onMoveSplit: (from: string, to: string, after: boolean) => void
  onSettings: (accountId: string) => void
  folderMenu?: (accountId: string | undefined, path?: string) => Command[]
  labels?: Record<string, Label[]>
  labelMenu?: (accountId: string, name: string) => Command[]
  onAdd: () => void
  onManage: () => void
  conversations?: { fits: (to: View) => boolean; onDrop: (to: View) => void }
  inWindow: (to: View) => (() => void) | undefined
  splits?: (inbox: View) => { id: string; name: string; unread?: number }[]
  inboxUnread?: (inbox: View) => number | undefined
  favorites?: Favorites
}

type Favorites = {
  list: Favorite[]
  searches: SavedSearch[]
  onSaved: (saved: SavedSearch) => void
  savedMenu: (saved: SavedSearch) => Command[]
  favoriteItem: (favorite: Favorite) => Command
  onOrder: (keys: string[]) => void
}

type Row = { count?: number; depth?: number; title?: string; spot?: Dragged; menuFolder?: { account: string; path: string }; color?: string; own?: boolean; after?: ReactNode }

export function Sidebar({
  accounts,
  folders,
  unread,
  drafts = {},
  sharedUnread = {},
  offline,
  waiting,
  onOffline,
  view,
  together,
  collapsed,
  folderOrder,
  onView,
  onCollapse,
  onOrderAccounts,
  onOrderFolders,
  onMoveSplit,
  onSettings,
  folderMenu,
  labels = {},
  labelMenu,
  onAdd,
  onManage,
  conversations,
  inWindow,
  splits,
  inboxUnread,
  favorites,
}: Props) {
  const { open, menu } = useContextMenu()
  const fold = folding(collapsed, onCollapse)
  const openMenu = (e: MouseEvent, accountId: string | undefined, path?: string, to?: View) => {
    const own = to?.account && to.label ? labelMenu?.(to.account, to.label) : folderMenu?.(accountId, path)
    open(e, [...(own ?? []), ...windowItem(to && inWindow(to)), ...(to && favorites ? [favorites.favoriteItem(favoriteOf(to))] : [])])
  }
  const listed = (a: Account) => sidebarFolders(folders[a.id] ?? FOLDERS_BEFORE_LOADED, folderOrder[a.id])
  const reorder = useReorder<Dragged>((from, to, after) => {
    const account = accounts.find((a) => a.id === from.account)
    if (from.group === FAVORITES) favorites?.onOrder(moved(favorites.list.map(favoriteKey), from.key, to.key, after))
    else if (from.group === ACCOUNTS) onOrderAccounts(moved(accounts.map((a) => a.id), from.key, to.key, after))
    else if (account) onOrderFolders(account.id, moved(listed(account).map(({ folder }) => folder.path), from.key, to.key, after))
    else onMoveSplit(from.key, to.key, after)
  })
  const dropInto = useDropInto()
  const total = totalOf(unread)
  const here = accounts.length === 1 && !view.account ? { account: accounts[0].id, folder: view.folder, split: view.split, label: view.label } : view
  const item = (to: View, label: string, Icon: LucideIcon | ReactElement, { count = 0, depth = 0, title, spot, menuFolder, color, own, after }: Row = {}) => {
    const forMenu = menuFolder ?? (spot?.account ? { account: spot.account, path: spot.key } : undefined)
    const on = samePlace(to, here) && to.role === here.role && to.split === here.split
    const take = dropInto(placeKey(to), () => !reorder.dragging.current && Boolean(conversations?.fits(to)), () => conversations!.onDrop(to))
    const base = classes(own && 'own', take.className)
    const moving = spot && reorder.row(spot, base)
    return (
      <NavItem
        key={to.split ? `split:${to.split}` : to.label ? `label:${to.label}` : (to.folder ?? to.account ?? to.role ?? 'inbox')}
        icon={Icon}
        label={label}
        count={count}
        current={on}
        depth={depth}
        color={color}
        after={after}
        {...moving}
        className={moving?.className ?? (base || undefined)}
        onDragOver={(e) => (moving?.onDragOver(e), take.onDragOver(e))}
        onDragLeave={take.onDragLeave}
        onDrop={(e) => (moving?.onDrop(e), take.onDrop(e))}
        title={title}
        onClick={(e) => openHereOrInWindow(e, () => onView(to), inWindow(to))}
        onContextMenu={(e) => openMenu(e, forMenu?.account, forMenu?.path, to)}
      />
    )
  }

  const inboxItem = (to: View, count: number, row: Row = {}) => item(to, roleName('inbox'), Inbox, { count: inboxUnread?.(to) ?? count, ...row })

  const inboxWithSplits = (to: View, count: number, spot?: Dragged) => {
    const row = inboxItem(to, count, { spot })
    const under = splits?.(to) ?? []
    if (!under.length) return row
    return (
      <Fragment key={`inbox:${to.account ?? ''}`}>
        {row}
        {under.map((s) => item({ ...to, split: s.id }, s.name, Hash, { count: s.unread, depth: 1, spot: splitSpot(to, s.id) }))}
      </Fragment>
    )
  }

  const roleItem = (role: string, row: Row = {}) =>
    item({ role }, roleName(role), ICONS[role], { count: role === 'drafts' ? totalOf(drafts) : 0, ...row })

  const folderItem = (a: Account, f: Folder, row: Row & { open?: boolean; holds?: boolean } = {}) => {
    const plain = (f.role && ICONS[f.role]) || (row.holds && row.open ? FolderOpen : FolderIcon)
    const icon = isFolderLabel(a, f) ? labelIcon(f.color) : f.shared?.inbox ? Inbox : plain
    return item({ account: a.id, folder: f.path }, folderName(f), icon, {
      count: f.role === 'drafts' ? (drafts[a.id] ?? 0) : f.shared ? (sharedUnread[a.id]?.[f.path] ?? 0) : 0,
      title: f.shared ? sharedTitle(f) : f.role ? undefined : f.path,
      color: shownColor(f.color),
      own: !f.role,
      ...row,
    })
  }

  const labelItem = (a: Account, l: Label, row: Row = {}) => item({ account: a.id, label: l.name }, l.name, labelIcon(l.color), { own: true, ...row })

  const savedItem = ({ searches, onSaved, savedMenu, favoriteItem }: Favorites, f: { search: string }, spot: Dragged) => {
    const saved = searches.find((s) => s.id === f.search)
    if (!saved) return null
    return (
      <NavItem
        key={spot.key}
        icon={saved.split ? Hash : Bookmark}
        label={saved.name}
        current={saved.split && here.split === saved.id}
        {...reorder.row(spot)}
        onClick={() => onSaved(saved)}
        onContextMenu={(e) => open(e, [...savedMenu(saved), favoriteItem(f)])}
      />
    )
  }

  const favoriteRow = (f: Favorite) => {
    if (!favorites) return null
    const spot = { group: FAVORITES, key: favoriteKey(f) }
    if ('search' in f) return savedItem(favorites, f, spot)
    if (!f.account) return f.role ? roleItem(f.role, { spot }) : inboxItem({}, total, { spot })
    const a = accounts.find((a) => a.id === f.account)
    if (!a) return null
    const after = accounts.length > 1 && <AccountMark account={a} />
    if (f.label) {
      const l = labels[a.id]?.find((l) => l.name === f.label)
      return l ? labelItem(a, l, { spot, after }) : null
    }
    const folder = folderAt(folders, f)
    if (!folder) return null
    const row = { spot, menuFolder: { account: a.id, path: folder.path }, after }
    return f.folder ? folderItem(a, folder, row) : inboxItem({ account: a.id }, unread[a.id], { ...row, title: accountName(a) })
  }
  const favoriteRows = favorites?.list.map(favoriteRow).filter(Boolean) ?? []

  const folderRows = (a: Account) =>
    unfoldedFolders(listed(a), (path) => collapsed.includes(foldKey(a.id, path))).map(({ folder: f, depth, parent, holds }, i, all) => {
      const spot = folderSpot(a.id, f.path, parent)
      if (f.role === 'inbox') return inboxWithSplits({ account: a.id }, unread[a.id], spot)
      const folded = fold(foldKey(a.id, f.path))
      const folderRow = folderItem(a, f, { depth, spot, open: folded.open, holds })
      const row = holds ? <NavFolder key={f.path} name={folderName(f)} depth={depth} {...folded} row={folderRow} /> : folderRow
      const heading = headingBefore(a, all.map(({ folder }) => folder), i)
      return heading ? [<div key={heading} className="sidebar-heading">{t(heading)}</div>, row] : row
    })

  const accountGroup = (a: Account) => {
    const name = accountName(a)
    const moving = reorder.headed({ group: ACCOUNTS, key: a.id })
    return (
      <NavGroup
        key={a.id}
        {...moving}
        name={name}
        mark={<AccountMark account={a} />}
        {...fold(a.id)}
        count={unread[a.id]}
        title={a.label ? a.email : undefined}
        head={{ ...moving.head, onContextMenu: (e) => openMenu(e, a.id) }}
        actions={
          <>
            {(offline.includes(a.id) || waiting.includes(a.id)) && <OfflineSign offline={offline.includes(a.id)} onClick={() => onOffline(a.id)} />}
            <Action className="small" icon={<Settings2 size={13} />} label={t('Settings for {name}', { name })} tip={t('Account settings')} onClick={() => onSettings(a.id)} />
          </>
        }
      >
        {folderRows(a)}
        {providerOf(a).labels === 'categories' && Boolean(labels[a.id]?.length) && (
          <>
            <div className="sidebar-heading">{t('Labels')}</div>
            {labels[a.id].map((l) => labelItem(a, l))}
          </>
        )}
      </NavGroup>
    )
  }

  return (
    <SideNav
      label={t('Accounts')}
      foot={
        <>
          <NavItem icon={Plus} label={t('Add account')} onClick={onAdd} />
          <NavItem icon={Settings2} label={t('Manage accounts')} onClick={onManage} />
        </>
      }
      {...reorder.nowhere}
    >
      {favoriteRows.length > 0 && (
        <NavGroup className="sidebar-favorites" name={t('Favorites')} mark={Star} {...fold(FAVORITES)}>
          {favoriteRows}
        </NavGroup>
      )}
      {together && (
        <NavGroup className="sidebar-together" name={t('All accounts')} mark={Layers} {...fold(ALL_ACCOUNTS)} head={{ onContextMenu: (e) => openMenu(e, undefined) }} count={total}>
          {TOGETHER.filter((role) => role === 'inbox' || accounts.some((a) => hasRole(a, folders[a.id], role))).map((role) =>
            role === 'inbox' ? inboxWithSplits({}, total) : roleItem(role),
          )}
        </NavGroup>
      )}
      {accounts.map(accountGroup)}
      {menu}
    </SideNav>
  )
}

const isFolderLabel = (a: Account, f: Folder) => labelsAreFolders(a) && isLabelFolder(f)

function headingBefore(a: Account, folders: Folder[], i: number) {
  const f = folders[i]
  if (isFolderLabel(a, f) && !folders.slice(0, i).some(isLabelFolder)) return phrase('Labels')
  if (f.shared && !folders[i - 1]?.shared) return phrase('Shared')
}

const placeKey = (v: View) => [v.account, v.folder, v.label].join('\n')

const samePlace = (a: View, b: View) => placeKey(a) === placeKey(b)

const labelIcon = (color?: string | null) => <Tag size={15} className="label-icon" style={color ? ({ '--label': shownColor(color) } as CSSProperties) : undefined} />

function sharedTitle(f: Folder) {
  const whose = f.shared?.owner ? t('Shared by {owner}', { owner: f.shared.owner }) : t('Public folder')
  return mayIn(f, 'move') ? whose : `${whose} · ${t('Read only')}`
}

function OfflineSign({ offline, onClick }: { offline: boolean; onClick: () => void }) {
  const title = offline ? t('Offline: this account’s server can’t be reached. Your changes go through once it can.') : t('Catching up on what you did offline.')
  return (
    <button className={offline ? 'offline-sign' : 'offline-sign catching-up'} title={title} aria-label={title} onClick={onClick}>
      {offline ? <CloudOff size={13} /> : <RefreshCw size={12} />}
    </button>
  )
}
