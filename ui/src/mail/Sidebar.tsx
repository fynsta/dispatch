import { Bookmark, Check, CircleAlert, Clock, CloudOff, FileText, Folder as FolderIcon, FolderOpen, Hash, Inbox, Layers, Mails, MessagesSquare, Plus, RefreshCw, Send, Settings2, ShieldAlert, Star, Tag, Trash2, type LucideIcon } from 'lucide-react'
import { Fragment, useState, type CSSProperties, type DragEvent, type MouseEvent, type ReactElement } from 'react'
import { AccountBadge } from '../components/AccountBadge'
import { Action } from '../components/Action'
import type { View } from '../app/view'
import { accountName } from '../../../server/accounts/names.ts'
import { shownColor } from '../../../server/mail/foldercolors.ts'
import { useContextMenu } from '../components/ContextMenu'
import { NavFolder, NavGroup, NavItem, SideNav } from '../components/SideNav'
import { folderName, hasRole, roleName, sidebarFolders, TOGETHER, unfoldedFolders } from './folders'
import { moved, useReorder, type Spot } from '../order'
import { t } from '../i18n'
import type { Command } from '../components/Palette'
import { commandHeld, useKey } from '../keys'
import type { Account } from '../../../server/api/accounts.js'
import type { Folder } from '../../../server/api/mail.js'
import { foldKey, GMAIL_OWN, mayIn } from '../../../server/mail/foldernames.ts'
import { providerOf } from '../../../server/mail/providers.ts'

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
  onAdd: () => void
  onManage: () => void
  onHide: () => void
  conversations?: { fits: (to: View) => boolean; onDrop: (to: View) => void }
  newWindow?: (to: View) => (() => void) | undefined
  splits?: (inbox: View) => { id: string; name: string; unread?: number }[]
  inboxUnread?: (inbox: View) => number | undefined
}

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
  onAdd,
  onManage,
  onHide,
  conversations,
  newWindow,
  splits,
  inboxUnread,
}: Props) {
  const key = useKey()
  const { open, menu } = useContextMenu()
  const openMenu = (e: MouseEvent, accountId: string | undefined, path?: string, to?: View) => {
    const opening = to && newWindow?.(to)
    open(e, [...(folderMenu?.(accountId, path) ?? []), ...(opening ? [{ id: 'menu:window', label: t('Open in a new window'), group: '', run: opening }] : [])])
  }
  const listed = (a: Account) => sidebarFolders(folders[a.id] ?? FOLDERS_BEFORE_LOADED, folderOrder[a.id])
  const reorder = useReorder<Dragged>((from, to, after) => {
    const account = accounts.find((a) => a.id === from.account)
    if (from.group === ACCOUNTS) onOrderAccounts(moved(accounts.map((a) => a.id), from.key, to.key, after))
    else if (account) onOrderFolders(account.id, moved(listed(account).map(({ folder }) => folder.path), from.key, to.key, after))
    else onMoveSplit(from.key, to.key, after)
  })
  const nowhere = {
    onDragOver: (e: DragEvent<HTMLElement>) => (setInto(null), reorder.nowhere.onDragOver(e)),
    onDragLeave: (e: DragEvent<HTMLElement>) => (reorder.nowhere.onDragLeave(e), !e.currentTarget.contains(e.relatedTarget as Node | null) && setInto(null)),
  }
  const [into, setInto] = useState<View | null>(null)
  const takes = (to: View) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (reorder.dragging.current || !conversations?.fits(to)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      if (into?.account !== to.account || into?.folder !== to.folder) setInto(to)
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      if (reorder.dragging.current || !conversations?.fits(to)) return
      e.preventDefault()
      e.stopPropagation()
      setInto(null)
      conversations.onDrop(to)
    },
  })
  const total = Object.values(unread).reduce((sum, n) => sum + n, 0)
  const here = accounts.length === 1 && !view.account ? { account: accounts[0].id, folder: view.folder, split: view.split } : view
  const opensWindow = (e: MouseEvent, to: View) => {
    const opening = commandHeld(e) && newWindow?.(to)
    if (opening) opening()
    return Boolean(opening)
  }
  const item = (to: View, label: string, Icon: LucideIcon | ReactElement, count = 0, depth = 0, title?: string, spot?: Dragged, alert?: boolean, color?: string, own?: boolean) => {
    const on = to.account === here.account && to.folder === here.folder && to.role === here.role && to.split === here.split
    const lit = into !== null && into.account === to.account && into.folder === to.folder
    const base = [own && 'own', lit && 'drop-into'].filter(Boolean).join(' ')
    const moving = spot && reorder.row(spot, base)
    const take = takes(to)
    return (
      <NavItem
        key={to.split ? `split:${to.split}` : (to.folder ?? to.account ?? to.role ?? 'inbox')}
        icon={Icon}
        label={label}
        count={count}
        current={on}
        depth={depth}
        color={color}
        after={alert && <CircleAlert size={13} className="alert" aria-label={t('Couldn’t be fetched')} />}
        {...moving}
        className={moving?.className ?? (base || undefined)}
        onDragOver={(e) => (moving?.onDragOver(e), take.onDragOver(e))}
        onDrop={(e) => (moving?.onDrop(e), take.onDrop(e))}
        title={title}
        onClick={(e) => (opensWindow(e, to) ? undefined : onView(to))}
        onContextMenu={(e) => openMenu(e, spot?.account, spot?.account && spot.key, to)}
      />
    )
  }

  const inbox = (to: View, count: number, title?: string, spot?: Dragged) => {
    const row = item(to, roleName('inbox'), Inbox, inboxUnread?.(to) ?? count, 0, title, spot)
    const under = splits?.(to) ?? []
    if (!under.length) return row
    return (
      <Fragment key={`inbox:${to.account ?? ''}`}>
        {row}
        {under.map((s) => item({ ...to, split: s.id }, s.name, Hash, s.unread, 1, undefined, splitSpot(to, s.id)))}
      </Fragment>
    )
  }

  return (
    <SideNav
      label={t('Accounts')}
      hideKey={key('sidebar')}
      onHide={onHide}
      foot={
        <>
          <NavItem icon={Plus} label={t('Add account')} onClick={onAdd} />
          <NavItem icon={Settings2} label={t('Manage accounts')} onClick={onManage} />
        </>
      }
      {...nowhere}
    >
        {together && (
          <NavGroup
            className="sidebar-together"
            name={t('All accounts')}
            badge={
              <span className="badge together" aria-hidden>
                <Layers size={11} strokeWidth={2.75} />
              </span>
            }
            open={!collapsed.includes(ALL_ACCOUNTS)}
            onToggle={() => onCollapse(ALL_ACCOUNTS)}
            head={{ onContextMenu: (e) => openMenu(e, undefined) }}
            count={total}
          >
            {TOGETHER.filter((role) => role === 'inbox' || accounts.some((a) => hasRole(a, folders[a.id], role))).map((role) =>
              role === 'inbox'
                ? inbox({}, total)
                : item({ role }, roleName(role), ICONS[role], role === 'drafts' ? Object.values(drafts).reduce((sum, n) => sum + n, 0) : 0),
            )}
          </NavGroup>
        )}
        {accounts.map((a) => {
          const open = !collapsed.includes(a.id)
          const name = accountName(a)
          const moving = reorder.headed({ group: ACCOUNTS, key: a.id })
          return (
            <NavGroup
              key={a.id}
              {...moving}
              name={name}
              badge={<AccountBadge account={a} />}
              open={open}
              onToggle={() => onCollapse(a.id)}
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
              {unfoldedFolders(listed(a), (path) => collapsed.includes(foldKey(a.id, path))).map(({ folder: f, depth, parent, holds }, i, all) => {
                  const spot = folderSpot(a.id, f.path, parent)
                  if (f.role === 'inbox') return inbox({ account: a.id }, unread[a.id], undefined, spot)
                  const gmailLabel = providerOf(a).labels && isLabel(f)
                  const open = !collapsed.includes(foldKey(a.id, f.path))
                  const plain = (f.role && ICONS[f.role]) || (holds && open ? FolderOpen : FolderIcon)
                  const folderRow = item(
                    { account: a.id, folder: f.path },
                    folderName(f),
                    gmailLabel ? <Tag size={15} className="label-icon" style={f.color ? ({ '--label': shownColor(f.color) } as CSSProperties) : undefined} /> : f.shared?.inbox ? Inbox : plain,
                    f.role === 'drafts' ? (drafts[a.id] ?? 0) : f.shared ? (sharedUnread[a.id]?.[f.path] ?? 0) : 0,
                    depth,
                    f.shared ? sharedTitle(f) : f.role ? undefined : f.path,
                    spot,
                    false,
                    shownColor(f.color),
                    !f.role,
                  )
                  const row = holds ? <NavFolder key={f.path} name={folderName(f)} open={open} depth={depth} onToggle={() => onCollapse(foldKey(a.id, f.path))} row={folderRow} /> : folderRow
                  const first = gmailLabel && !all.slice(0, i).some(({ folder }) => isLabel(folder))
                  if (first) return [<div key="labels" className="sidebar-heading">{t('Labels')}</div>, row]
                  if (f.shared && !all[i - 1]?.folder.shared) return [<div key="shared" className="sidebar-heading">{t('Shared')}</div>, row]
                  return row
                })}
            </NavGroup>
          )
        })}
      {menu}
    </SideNav>
  )
}

const isLabel = (f: Folder) => !f.role && !f.shared && !GMAIL_OWN.test(f.path)

function sharedTitle(f: Folder) {
  const whose = f.shared?.owner ? t('Shared by {owner}', { owner: f.shared.owner }) : t('Public folder')
  return mayIn(f, 'move') ? whose : `${whose} · ${t('Read only')}`
}

function OfflineSign({ offline, onClick }: { offline: boolean; onClick: () => void }) {
  const title = offline ? t('Offline: Dispatch can’t reach this account’s server. What you do waits until it can.') : t('Catching up on what you did offline.')
  return (
    <button className={offline ? 'offline-sign' : 'offline-sign catching-up'} title={title} aria-label={title} onClick={onClick}>
      {offline ? <CloudOff size={13} /> : <RefreshCw size={12} />}
    </button>
  )
}
