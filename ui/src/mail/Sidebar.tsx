import { Bookmark, Check, CircleAlert, Clock, CloudOff, FileText, Folder as FolderIcon, FolderOpen, Hash, Inbox, Layers, Mails, MessagesSquare, Plus, RefreshCw, Send, Settings2, ShieldAlert, Star, Tag, Trash2, X, type LucideIcon } from 'lucide-react'
import { Fragment, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type ReactElement } from 'react'
import { hueOf } from '../../../server/colors.ts'
import { accountName, shownColor } from '../api'
import { ContextMenu } from '../components/ContextMenu'
import { NavFolder, NavGroup, NavItem, SideNav } from '../components/SideNav'
import { folderName, hasRole, mayIn, moved, roleName, sidebarFolders, unfoldedFolders } from './folders'
import { t } from '../i18n'
import type { Command } from '../components/Palette'
import { shown, useKey } from '../keys'
import { mac } from '../platform'
import type { Account } from '../../../server/api/accounts.js'
import type { Folder } from '../../../server/api/mail.js'
import { foldKey, GMAIL_OWN } from '../../../server/mail/foldernames.ts'

/**
 * A list of mail: an account's folder; without `folder`, one account's inbox (or all accounts' inbox without
 * `account`); with `role` and no account, every account's folder with that role (all Sent, say). `split` selects one
 * of an inbox's splits.
 */
export type View = { account?: string; folder?: string; role?: string; split?: string }

/** The roles shown under All accounts, in order, for roles any account has a folder for; the inbox is always shown. */
export const TOGETHER = ['inbox', 'drafts', 'sent', 'snoozed', 'archive', 'spam', 'trash']
/** All accounts' key in the list of collapsed accounts. */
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
// Placeholder shown until an account's folders are loaded.
const INBOX_ONLY: Folder[] = [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }]

/** What is dragged: an account, or a folder among its siblings in the same account. */
type Drag = { account: string; folder?: string; parent?: string | null }
/** The drop position: before or after an account or folder. */
type Drop = Drag & { after: boolean }

// An account can only be dropped among accounts; a folder only among its siblings (same parent, same account).
const fits = (drag: Drag, to: Drag) =>
  drag.folder === undefined ? to.folder === undefined : to.folder !== undefined && drag.account === to.account && drag.parent === to.parent

const same = (a: Drag, b: Drag) => a.account === b.account && a.folder === b.folder

// Dropping in the lower half of the hovered row puts the dragged item after it.
const isAfter = (e: DragEvent<HTMLElement>) => {
  const box = e.currentTarget.getBoundingClientRect()
  return e.clientY > box.top + box.height / 2
}

type Props = {
  accounts: Account[]
  folders: Record<string, Folder[]>
  unread: Record<string, number>
  /** Draft count per account ID, shown beside Drafts. */
  drafts?: Record<string, number>
  /** Unread count per shared folder (account ID, then folder path), shown beside the folder. */
  sharedUnread?: Record<string, Record<string, number>>
  /** IDs of accounts whose servers can't be reached (`offline`) and of accounts with queued offline actions (`waiting`). */
  offline: string[]
  waiting: string[]
  /** Lists the account's queued actions, to cancel them or retry. */
  onOffline: (accountId: string) => void
  view: View
  /** Whether All accounts shows above the accounts: with several accounts, unless Settings → Appearance hides it. */
  together: boolean
  /** What is folded: accounts by ID, and folders by `foldKey`. */
  collapsed: string[]
  /** User-defined folder order (folder paths) per account ID. */
  folderOrder: Record<string, string[]>
  onView: (view: View) => void
  /** Folds or unfolds an account or a folder, by its key in `collapsed`. */
  onCollapse: (key: string) => void
  onOrderAccounts: (ids: string[]) => void
  onOrderFolders: (accountId: string, paths: string[]) => void
  onSettings: (accountId: string) => void
  /** Commands for the right-click menu of an account's folder (or of the account when there is no path). */
  folderMenu?: (accountId: string, path?: string) => Command[]
  onAdd: () => void
  /** Opens the accounts' settings, from the sidebar's foot. */
  onManage: () => void
  onHide: () => void
  /** Drop support for conversations dragged from the list: whether a folder accepts them, and the drop handler. */
  conversations?: { fits: (to: View) => boolean; onDrop: (to: View) => void }
  /** In the app: returns the action that opens a row in a new window (right-click menu or ⌘-click); undefined for rows that can't. */
  newWindow?: (to: View) => (() => void) | undefined
  /** The splits to list under an inbox (when Settings → Searches shows them in the sidebar), with their unread counts. */
  splits?: (inbox: View) => { id: string; name: string; unread?: number }[]
  /** Unread count of an inbox's own list once splits take theirs out of it; undefined for an inbox with no splits. */
  inboxUnread?: (inbox: View) => number | undefined
}

/**
 * The mail sidebar, laid out like Outlook's: All accounts (inboxes and other folders together), then each account
 * with its folders, both in user-dragged order; the foot has Add account and Manage accounts.
 */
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
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  /** Opens a row's right-click menu: `folderMenu`'s commands for the account or folder plus Open in a new window. */
  const openMenu = (e: MouseEvent, accountId: string | undefined, path?: string, to?: View) => {
    const opening = to && newWindow?.(to)
    const items = [
      ...((accountId !== undefined && folderMenu?.(accountId, path)) || []),
      ...(opening ? [{ id: 'menu:window', label: t('Open in a new window'), group: '', run: opening }] : []),
    ]
    if (!items.length) return
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  // Rendered from state but read from the ref: drag events can arrive before the next render.
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragging = useRef<Drag | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  const end = () => {
    dragging.current = null
    setDrag(null)
    setDrop(null)
  }
  const start = (e: DragEvent<HTMLElement>, what: Drag) => {
    e.stopPropagation()
    e.dataTransfer?.setData('text/plain', what.folder ?? what.account)
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
    dragging.current = what
    setDrag(what)
  }
  const listed = (a: Account) => sidebarFolders(folders[a.id] ?? INBOX_ONLY, folderOrder[a.id])
  /** Drop handlers for an account, or a folder beside the dragged one, that reorder it. */
  const target = (to: Drag) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!dragging.current || !fits(dragging.current, to)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      const after = isAfter(e)
      if (!drop || !same(drop, to) || drop.after !== after) setDrop({ ...to, after })
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      const from = dragging.current
      if (!from || !fits(from, to)) return
      e.preventDefault()
      e.stopPropagation()
      const after = isAfter(e)
      if (from.folder === undefined) onOrderAccounts(moved(accounts.map((a) => a.id), from.account, to.account, after))
      else {
        const a = accounts.find((a) => a.id === from.account)!
        onOrderFolders(a.id, moved(listed(a).map(({ folder }) => folder.path), from.folder, to.folder!, after))
      }
      end()
    },
  })
  // Over anything the item can't be dropped among, or outside the sidebar, the drop line disappears and the pointer
  // shows "not allowed", so a drop there isn't mistaken for a move.
  const nowhere = {
    onDragOver: (e: DragEvent<HTMLElement>) => {
      setInto(null)
      if (!dragging.current) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      setDrop(null)
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) (setDrop(null), setInto(null))
    },
  }
  // The folder that dragged conversations would be dropped into, highlighted.
  const [into, setInto] = useState<View | null>(null)
  const takes = (to: View) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (dragging.current || !conversations?.fits(to)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      if (into?.account !== to.account || into?.folder !== to.folder) setInto(to)
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      if (dragging.current || !conversations?.fits(to)) return
      e.preventDefault()
      e.stopPropagation()
      setInto(null)
      conversations.onDrop(to)
    },
  })
  const marked = (at: Drag, base: string) =>
    [base, drop && same(drop, at) && (drop.after ? 'drop-after' : 'drop-before'), drag && same(drag, at) && 'dragged'].filter(Boolean).join(' ')

  const total = Object.values(unread).reduce((sum, n) => sum + n, 0)
  // With one account, All accounts' inbox is that account's inbox.
  const here = accounts.length === 1 && !view.account ? { account: accounts[0].id, folder: view.folder, split: view.split } : view
  /** Opens the row in a new window on ⌘-click (Ctrl off the Mac) where possible; returns whether it did. */
  const opensWindow = (e: MouseEvent, to: View) => {
    const opening = (mac ? e.metaKey : e.ctrlKey) && newWindow?.(to)
    if (opening) opening()
    return Boolean(opening)
  }
  // A row's icon is a lucide icon or a custom element (such as a feed's site icon).
  // `own`: a folder of the user's own rather than one the server keeps (Inbox, say); it can be renamed and colored.
  const item = (to: View, label: string, Icon: LucideIcon | ReactElement, count = 0, depth = 0, title?: string, dragged?: Drag, alert?: boolean, color?: string, own?: boolean) => {
    const on = to.account === here.account && to.folder === here.folder && to.role === here.role && to.split === here.split
    // Only while conversations are dragged over it; with nothing dragged, an All accounts row (no account) would match.
    const lit = into !== null && into.account === to.account && into.folder === to.folder
    const base = [own && 'own', lit && 'drop-into'].filter(Boolean).join(' ')
    const reorder = dragged && target(dragged)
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
        after={alert && <CircleAlert size={13} className="alert" aria-label={t('Could not be fetched')} />}
        className={dragged ? marked(dragged, base) : base}
        draggable={!!dragged}
        onDragStart={dragged && ((e) => start(e, dragged))}
        onDragEnd={dragged && end}
        onDragOver={(e) => (reorder?.onDragOver(e), take.onDragOver(e))}
        onDrop={(e) => (reorder?.onDrop(e), take.onDrop(e))}
        title={title}
        onClick={(e) => (opensWindow(e, to) ? undefined : onView(to))}
        onContextMenu={(e) => openMenu(e, dragged?.account, dragged?.folder, to)}
      />
    )
  }

  // An inbox row counting only its own list's unread mail (after splits take theirs), with its splits under it where shown.
  const inbox = (to: View, count: number, title?: string, dragged?: Drag) => {
    const row = item(to, roleName('inbox'), Inbox, inboxUnread?.(to) ?? count, 0, title, dragged)
    const under = splits?.(to) ?? []
    if (!under.length) return row
    return (
      <Fragment key={`inbox:${to.account ?? ''}`}>
        {row}
        {under.map((s) => item({ ...to, split: s.id }, s.name, Hash, s.unread, 1))}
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
          return (
            <NavGroup
              key={a.id}
              className={marked({ account: a.id }, '')}
              {...target({ account: a.id })}
              name={name}
              badge={<AccountBadge account={a} />}
              open={open}
              onToggle={() => onCollapse(a.id)}
              count={unread[a.id]}
              title={a.label ? a.email : undefined}
              head={{ draggable: true, onDragStart: (e) => start(e, { account: a.id }), onDragEnd: end, onContextMenu: (e) => openMenu(e, a.id) }}
              actions={
                <>
                  {(offline.includes(a.id) || waiting.includes(a.id)) && <OfflineSign offline={offline.includes(a.id)} onClick={() => onOffline(a.id)} />}
                  <button className="icon small" title={t('Account settings')} aria-label={t('Settings for {name}', { name })} onClick={() => onSettings(a.id)}>
                    <Settings2 size={13} />
                  </button>
                </>
              }
            >
              {unfoldedFolders(listed(a), (path) => collapsed.includes(foldKey(a.id, path))).map(({ folder: f, depth, parent, holds }, i, all) => {
                  const dragged = { account: a.id, folder: f.path, parent }
                  if (f.role === 'inbox') return inbox({ account: a.id }, unread[a.id], undefined, dragged)
                  // Gmail's own folders are labels: shown with a tag in the label's color under their own heading.
                  const gmailLabel = a.kind === 'google' && !f.role && !GMAIL_OWN.test(f.path) && !f.shared
                  const open = !collapsed.includes(foldKey(a.id, f.path))
                  const plain = (f.role && ICONS[f.role]) || (holds && open ? FolderOpen : FolderIcon)
                  const folderRow = item(
                    { account: a.id, folder: f.path },
                    folderName(f),
                    gmailLabel ? <Tag size={15} className="label-icon" style={f.color ? ({ '--label': shownColor(f.color) } as CSSProperties) : undefined} /> : f.shared?.inbox ? Inbox : plain,
                    f.role === 'drafts' ? (drafts[a.id] ?? 0) : f.shared ? (sharedUnread[a.id]?.[f.path] ?? 0) : 0,
                    depth,
                    f.shared ? sharedTitle(f) : f.role ? undefined : f.path,
                    dragged,
                    false,
                    shownColor(f.color),
                    !f.role,
                  )
                  const row = holds ? <NavFolder key={f.path} name={folderName(f)} open={open} depth={depth} onToggle={() => onCollapse(foldKey(a.id, f.path))} row={folderRow} /> : folderRow
                  const first = gmailLabel && !all.slice(0, i).some(({ folder }) => !folder.role && !folder.shared && !GMAIL_OWN.test(folder.path))
                  if (first) return [<div key="labels" className="sidebar-heading">{t('Labels')}</div>, row]
                  // Folders shared with the user go under their own heading.
                  if (f.shared && !all[i - 1]?.folder.shared) return [<div key="shared" className="sidebar-heading">{t('Shared')}</div>, row]
                  return row
                })}
            </NavGroup>
          )
        })}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </SideNav>
  )
}

/** Tooltip for a folder another user shares: the owner, plus "Read only" if the user can't move mail out of it. */
function sharedTitle(f: Folder) {
  const whose = f.shared?.owner ? t('Shared by {owner}', { owner: f.shared.owner }) : t('Public folder')
  return mayIn(f, 'move') ? whose : `${whose} · ${t('Read only')}`
}

/** Indicator beside an account whose server is unreachable or that is still catching up on offline actions; its tooltip explains which. Clicking lists the queued actions to cancel or retry. */
function OfflineSign({ offline, onClick }: { offline: boolean; onClick: () => void }) {
  const title = offline ? t('Offline: Dispatch can’t reach this account’s server. What you do waits until it can.') : t('Catching up on what you did offline.')
  return (
    <button className={offline ? 'offline-sign' : 'offline-sign catching-up'} title={title} aria-label={title} onClick={onClick}>
      {offline ? <CloudOff size={13} /> : <RefreshCw size={12} />}
    </button>
  )
}

/** The account's initial on its color: from its label, else its domain (which tells one person's accounts apart better than their name). */
export function AccountBadge({ account, large }: { account: Account; large?: boolean }) {
  const letter = (account.label || account.email.split('@')[1] || account.email).trim()[0]?.toUpperCase()
  return (
    <span className={large ? 'badge large' : 'badge'} style={{ '--hue': hueOf(account) } as CSSProperties} aria-hidden>
      {letter}
    </span>
  )
}
