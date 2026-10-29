import { Bookmark, CalendarDays, Check,ChevronRight, CircleAlert, CircleCheck, CircleDot, Clock, CloudOff, FileText, Folder as FolderIcon, Hash, Inbox, Layers, Mails, MessagesSquare, PanelLeftClose, Plus, RefreshCw, Rss, Send, Settings, Settings2, ShieldAlert, Star, Sun, Tag, Trash2, Users, X, type LucideIcon } from 'lucide-react'
import { Fragment, isValidElement, useEffect, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type ReactElement } from 'react'
import { accountName, CONTACTS, FEEDS, hueOf, shownColor, type Account, type Folder } from '../api'
import { ContextMenu } from '../components/ContextMenu'
import { FeedIcon } from '../settings/Feeds'
import { folderName, GMAIL_OWN, mayIn, moved, roleName, sidebarFolders } from './folders'
import { phrase, t } from '../i18n'
import type { Command } from '../components/Palette'
import { shown, titled, useKey } from '../keys'
import { mac } from '../platform'

/**
 * An account's folder; without a folder, the inbox of one account or, without an account, of all of them, or with `role`
 * every account's folder with that role, such as all their Sent.
 */
/** A list of mail: an account's, a folder of one, or of all of them with `role`; in an inbox, one of its splits. */
export type View = { account?: string; folder?: string; role?: string; split?: string }

/** The folders All accounts has, in this order, of the roles any account has a folder for: the inbox always. */
export const TOGETHER = ['inbox', 'drafts', 'sent', 'snoozed', 'archive', 'spam', 'trash']
/** All accounts' key among the folded-away accounts. */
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
// Until an account's folders are listed, its inbox is there to go to.
const INBOX_ONLY: Folder[] = [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }]

/** What is being dragged: an account, or a folder among the others in the same one. */
type Drag = { account: string; folder?: string; parent?: string | null }
/** Where it would go: before or after an account, or a folder. */
type Drop = Drag & { after: boolean }

// An account goes among the accounts; a folder among those beside it, in the same folder of the same account.
const fits = (drag: Drag, to: Drag) =>
  drag.folder === undefined ? to.folder === undefined : to.folder !== undefined && drag.account === to.account && drag.parent === to.parent

const same = (a: Drag, b: Drag) => a.account === b.account && a.folder === b.folder

// Below the middle of what the pointer is over, what is dragged goes after it.
const isAfter = (e: DragEvent<HTMLElement>) => {
  const box = e.currentTarget.getBoundingClientRect()
  return e.clientY > box.top + box.height / 2
}

type Props = {
  accounts: Account[]
  folders: Record<string, Folder[]>
  unread: Record<string, number>
  /** How many drafts each account has, by account ID, counted beside Drafts. */
  drafts?: Record<string, number>
  /** The accounts whose servers can't be reached, and those with something done offline still waiting to be done. */
  offline: string[]
  waiting: string[]
  /** Lists what waits for an account, to call it off, or tries it again. */
  onOffline: (accountId: string) => void
  /** Whether feeds are on, in Settings → Feeds; off, they are not in the sidebar at all. */
  feeds: boolean
  /** The feeds' folders, once one is followed: all feeds, Unread, Starred, then each feed. */
  feedFolders?: Folder[]
  /** Unread items in all feeds (INBOX) and in each, by its ID. */
  feedUnread: Record<string, number>
  view: View
  /** Whether All accounts shows, above the accounts: with more than one, unless Settings → Appearance says not. */
  together: boolean
  /** Without All accounts, whose head has a + for it, whether Add account heads the list, until its × dismisses it. */
  addLine: boolean
  onDismissAdd: () => void
  /** The accounts whose folders are folded away. */
  collapsed: string[]
  /** The order folders were dragged into, by account ID. */
  folderOrder: Record<string, string[]>
  onView: (view: View) => void
  onCollapse: (accountId: string) => void
  onOrderAccounts: (ids: string[]) => void
  onOrderFolders: (accountId: string, paths: string[]) => void
  onSettings: (accountId: string) => void
  /** What a right-click on an account's folder, or with no path on the account, offers. */
  folderMenu?: (accountId: string, path?: string) => Command[]
  onAdd: () => void
  onSubscribe: () => void
  onManageFeeds: () => void
  /** A feed dragged onto a folder of feeds, by the folder's name, or out of its folder, with ''. */
  onMoveFeed: (feedId: string, folder: string) => void
  /** Whether the calendar shows, in place of mail; it is opened, and its calendars managed, from its row. */
  /** Whether Calendar and People are on, in Settings → Views; off, they are not in the sidebar. */
  calendar: boolean
  people: boolean
  calendarOpen: boolean
  onCalendar: () => void
  onManageCalendars: () => void
  /** Whether Tasks are on, in Settings → Views; whether they show, in place of mail; and how many are due today or overdue. */
  tasks: boolean
  tasksOpen: boolean
  tasksDue: number
  onTasks: () => void
  onHide: () => void
  /** Settings, always at the foot of the sidebar, where people look for it; whether its window is open. */
  settingsOpen: boolean
  onSettingsWindow: () => void
  /** Dragged down to its icons: each row its icon alone, its name on hover, and what is unread on the icon. */
  rail?: boolean
  /** Conversations dragged from the list: whether a folder takes them, and them dropped on it. */
  conversations?: { fits: (to: View) => boolean; onDrop: (to: View) => void }
  /** A conversation dragged from the list onto Tasks: whether it can be made a task, and it dropped there. */
  toTask?: { fits: () => boolean; onDrop: () => void }
  /**
   * In the app, what opens a row in a new window, which a right-click offers and a ⌘-click does; undefined for a row
   * that can't be.
   */
  newWindow?: (to: View | 'calendar' | 'tasks') => (() => void) | undefined
  /** The splits of an inbox to list under it, where Settings → Searches shows them in the sidebar, with what is unread in each. */
  splits?: (inbox: View) => { id: string; name: string; unread?: number }[]
  /** What is unread in an inbox's own list once splits take theirs out of it; undefined for an inbox nothing splits. */
  inboxUnread?: (inbox: View) => number | undefined
}

/**
 * The accounts on the left, as in Outlook: All accounts, their inboxes and other folders together, then each account with
 * its folders, both in the order they are dragged into; then the feeds. Calendar and People stay at the foot, whatever
 * scrolls above them.
 */
export function Sidebar({
  accounts,
  folders,
  unread,
  drafts = {},
  offline,
  waiting,
  onOffline,
  feeds,
  feedFolders,
  feedUnread,
  view,
  together,
  addLine,
  onDismissAdd,
  collapsed,
  folderOrder,
  onView,
  onCollapse,
  onOrderAccounts,
  onOrderFolders,
  onSettings,
  folderMenu,
  onAdd,
  onSubscribe,
  onManageFeeds,
  onMoveFeed,
  calendar,
  people,
  calendarOpen,
  onCalendar,
  onManageCalendars,
  tasks,
  tasksOpen,
  tasksDue,
  onTasks,
  onHide,
  settingsOpen,
  onSettingsWindow,
  rail = false,
  conversations,
  toTask,
  newWindow,
  splits,
  inboxUnread,
}: Props) {
  const key = useKey()
  const [taskOver, setTaskOver] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  /** A row's right-click menu: what folderMenu has for an account or folder, and opening it in a new window. */
  const openMenu = (e: MouseEvent, accountId: string | undefined, path?: string, to?: View | 'calendar' | 'tasks') => {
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
  // Shown from state, but read from the ref: the events of a drag can come before it renders again.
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
  /** Where an account, or a folder beside the one dragged, takes it. */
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
  // Over what it doesn't go among, or out of the sidebar, the line goes and the pointer says no, so a drop there isn't
  // taken for one that moves it.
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
  // The folder conversations from the list would be dropped into, lit up.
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
  // With one account, the inbox of all of them is its inbox.
  const here = accounts.length === 1 && !view.account ? { account: accounts[0].id, folder: view.folder, split: view.split } : view
  // A row's icon is one of lucide's, or a picture of its own, such as a feed's site's icon.
  /** A ⌘-click, which opens the row in a new window where it can be: whether it did. */
  const opensWindow = (e: MouseEvent, to: View | 'calendar' | 'tasks') => {
    const opening = (mac ? e.metaKey : e.ctrlKey) && newWindow?.(to)
    if (opening) opening()
    return Boolean(opening)
  }
  // `own`: a folder of the user's own, not one the server keeps such as Inbox, which can be renamed and colored.
  const item = (to: View, label: string, Icon: LucideIcon | ReactElement, count = 0, depth = 0, title?: string, dragged?: Drag, alert?: boolean, color?: string, own?: boolean) => {
    const on = !calendarOpen && !tasksOpen && to.account === here.account && to.folder === here.folder && to.role === here.role && to.split === here.split
    // Only while conversations are dragged over it: with nothing dragged, a row of All accounts, with no account, would match.
    const lit = into !== null && into.account === to.account && into.folder === to.folder
    const base = [on ? 'item on' : 'item', own && 'own', lit && 'drop-into'].filter(Boolean).join(' ')
    const reorder = dragged && target(dragged)
    const take = takes(to)
    return (
      <button
        key={to.split ? `split:${to.split}` : (to.folder ?? to.account ?? to.role ?? 'inbox')}
        className={dragged ? marked(dragged, base) : base}
        draggable={!!dragged}
        onDragStart={dragged && ((e) => start(e, dragged))}
        onDragEnd={dragged && end}
        onDragOver={(e) => (reorder?.onDragOver(e), take.onDragOver(e))}
        onDrop={(e) => (reorder?.onDrop(e), take.onDrop(e))}
        aria-current={on || undefined}
        style={depth ? ({ '--depth': depth } as CSSProperties) : undefined}
        title={title ?? (rail ? label : undefined)}
        aria-label={rail ? label : undefined}
        onClick={(e) => (opensWindow(e, to) ? undefined : onView(to))}
        onContextMenu={(e) => openMenu(e, dragged?.account, dragged?.folder, to)}
      >
        {isValidElement(Icon) ? Icon : <Icon size={15} style={color ? { color } : undefined} />}
        <span className="name">{label}</span>
        {alert && <CircleAlert size={13} className="alert" aria-label={t('Could not be fetched')} />}
        {count > 0 && <span className="count">{count}</span>}
      </button>
    )
  }

  // An inbox, counting what its own list has once splits take theirs, and the splits under it where they show here.
  const inbox = (to: View, count: number, title?: string, dragged?: Drag) => {
    const row = item(to, roleName('inbox'), Inbox, inboxUnread?.(to) ?? count, 0, title, dragged)
    const under = splits?.(to) ?? []
    if (!under.length) return row
    return (
      <Fragment key={`inbox:${to.account ?? ''}`}>
        {row}
        {under.map((s) => item({ ...to, split: s.id }, s.name, Hash, s.unread, 1, rail ? s.name : undefined))}
      </Fragment>
    )
  }

  return (
    <nav className={rail ? 'sidebar rail' : 'sidebar'} aria-label={t('Accounts')} {...nowhere}>
      <div className="sidebar-top">
        <button className="icon" title={titled(t('Hide sidebar'), key('sidebar'))} aria-label={t('Hide sidebar')} onClick={onHide}>
          <PanelLeftClose size={16} />
        </button>
      </div>
      <div className="sidebar-list">
        {addLine && (
          <div className="sidebar-add">
            <button className="item" title={rail ? t('Add account') : undefined} aria-label={rail ? t('Add account') : undefined} onClick={onAdd}>
              <Plus size={15} />
              <span className="name">{t('Add account')}</span>
            </button>
            <button className="icon small" title={shown(t('Hide this; ⌘K → Add account still adds one'))} aria-label={t('Hide Add account')} onClick={onDismissAdd}>
              <X size={13} />
            </button>
          </div>
        )}
        {together && (
          <section className="sidebar-account sidebar-together">
            <div className="account-head">
              <button className="toggle" aria-expanded={!collapsed.includes(ALL_ACCOUNTS)} title={rail ? t('All accounts') : undefined} onClick={() => onCollapse(ALL_ACCOUNTS)}>
                <ChevronRight size={13} className="chevron" />
                <span className="badge together" aria-hidden>
                  <Layers size={11} strokeWidth={2.75} />
                </span>
                <span className="name">{t('All accounts')}</span>
                {collapsed.includes(ALL_ACCOUNTS) && total > 0 && <span className="count">{total}</span>}
              </button>
              <AddAccount onAdd={onAdd} />
            </div>
            {!collapsed.includes(ALL_ACCOUNTS) &&
              TOGETHER.filter((role) => role === 'inbox' || accounts.some((a) => folders[a.id]?.some((f) => f.role === role))).map((role) =>
                role === 'inbox'
                  ? inbox({}, total, rail ? t('{folder}, all accounts', { folder: roleName('inbox') }) : undefined)
                  : item({ role }, roleName(role), ICONS[role], role === 'drafts' ? Object.values(drafts).reduce((sum, n) => sum + n, 0) : 0, 0, rail ? t('{folder}, all accounts', { folder: roleName(role) }) : undefined),
              )}
          </section>
        )}
        {accounts.map((a) => {
          const open = !collapsed.includes(a.id)
          const name = accountName(a)
          return (
            <section key={a.id} className={marked({ account: a.id }, 'sidebar-account')} {...target({ account: a.id })}>
              <div className="account-head" draggable onDragStart={(e) => start(e, { account: a.id })} onDragEnd={end} onContextMenu={(e) => openMenu(e, a.id)}>
                <button className="toggle" aria-expanded={open} title={rail ? `${name}${a.label ? `, ${a.email}` : ''}` : a.label ? a.email : undefined} onClick={() => onCollapse(a.id)}>
                  <ChevronRight size={13} className="chevron" />
                  <AccountBadge account={a} />
                  <span className="name">{name}</span>
                  {!open && unread[a.id] > 0 && <span className="count">{unread[a.id]}</span>}
                </button>
                {(offline.includes(a.id) || waiting.includes(a.id)) && <OfflineSign offline={offline.includes(a.id)} onClick={() => onOffline(a.id)} />}
                <button className="icon small" title={t('Account settings')} aria-label={t('Settings for {name}', { name })} onClick={() => onSettings(a.id)}>
                  <Settings2 size={13} />
                </button>
              </div>
              {open &&
                listed(a).map(({ folder: f, depth, parent }, i, all) => {
                  const dragged = { account: a.id, folder: f.path, parent }
                  if (f.role === 'inbox') return inbox({ account: a.id }, unread[a.id], undefined, dragged)
                  // Gmail's own folders are labels, as Gmail shows them: a tag in the label's color, under a heading of their own.
                  const gmailLabel = a.kind === 'google' && !f.role && !GMAIL_OWN.test(f.path) && !f.shared
                  const row = item(
                    { account: a.id, folder: f.path },
                    folderName(f),
                    gmailLabel ? <Tag size={15} className="label-icon" style={f.color ? ({ '--label': shownColor(f.color) } as CSSProperties) : undefined} /> : f.shared?.inbox ? Inbox : (f.role && ICONS[f.role]) || FolderIcon,
                    f.role === 'drafts' ? (drafts[a.id] ?? 0) : 0,
                    depth,
                    f.shared ? sharedTitle(f) : f.role ? undefined : f.path,
                    dragged,
                    false,
                    shownColor(f.color),
                    !f.role,
                  )
                  const first = gmailLabel && !all.slice(0, i).some(({ folder }) => !folder.role && !folder.shared && !GMAIL_OWN.test(folder.path))
                  if (first) return [<div key="labels" className="sidebar-heading">{t('Labels')}</div>, row]
                  // Folders others share with the user, under a heading of their own.
                  if (f.shared && !all[i - 1]?.folder.shared) return [<div key="shared" className="sidebar-heading">{t('Shared')}</div>, row]
                  return row
                })}
            </section>
          )
        })}
        {feeds && (
          <FeedsSection
            folders={feedFolders}
            unread={feedUnread}
            open={!collapsed.includes(FEEDS)}
            collapsed={collapsed}
            item={item}
            rail={rail}
            onCollapse={onCollapse}
            onSubscribe={onSubscribe}
            onManage={onManageFeeds}
            onMoveFeed={onMoveFeed}
            onMenu={(e, path) => openMenu(e, FEEDS, path)}
          />
        )}
      </div>
      {/* Calendar, Tasks, People and Settings, apart from the mail, which scrolls above them. */}
      <div className="sidebar-foot">
        {calendar && (
          <div className="sidebar-calendar">
            <button className={calendarOpen ? 'item on' : 'item'} aria-current={calendarOpen || undefined} title={titled(t('Calendar'), key('calendar'))} onClick={(e) => opensWindow(e, 'calendar') || onCalendar()} onContextMenu={(e) => openMenu(e, undefined, undefined, 'calendar')}>
              <CalendarDays size={15} />
              <span className="name">{t('Calendar')}</span>
            </button>
            <button className="icon small" title={t('Manage calendars')} aria-label={t('Manage calendars')} onClick={onManageCalendars}>
              <Settings2 size={13} />
            </button>
          </div>
        )}
        {tasks && (
          <button
            className={[tasksOpen ? 'item on' : 'item', taskOver && 'drop-into'].filter(Boolean).join(' ')}
            aria-current={tasksOpen || undefined}
            title={titled(t('Tasks'), key('tasks'))}
            aria-label={rail ? t('Tasks') : undefined}
            onClick={(e) => opensWindow(e, 'tasks') || onTasks()}
            onContextMenu={(e) => openMenu(e, undefined, undefined, 'tasks')}
            onDragOver={(e) => toTask?.fits() && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'), setTaskOver(true))}
            onDragLeave={() => setTaskOver(false)}
            onDrop={(e) => toTask?.fits() && (e.preventDefault(), setTaskOver(false), toTask.onDrop())}
          >
            <CircleCheck size={15} />
            <span className="name">{t('Tasks')}</span>
            {tasksDue > 0 && (
              <span className="count" title={t('Due today or overdue')}>
                {tasksDue}
              </span>
            )}
          </button>
        )}
        {people && item({ account: CONTACTS }, t('People'), Users, 0, 0, titled(t('People'), key('contacts')))}
        <button className={settingsOpen ? 'item on' : 'item'} aria-current={settingsOpen || undefined} title={titled(t('Settings'), key('settings'))} aria-label={rail ? t('Settings') : undefined} onClick={onSettingsWindow}>
          <Settings size={15} />
          <span className="name">{t('Settings')}</span>
        </button>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </nav>
  )
}

/** On hover over a folder another user shares: whose it is, and that it can only be read, if it can only be read. */
function sharedTitle(f: Folder) {
  const whose = f.shared?.owner ? t('Shared by {owner}', { owner: f.shared.owner }) : t('Public folder')
  return mayIn(f, 'move') ? whose : `${whose} · ${t('Read only')}`
}

const AddAccount = ({ onAdd }: { onAdd: () => void }) => (
  <button className="icon small" title={t('Add account')} aria-label={t('Add account')} onClick={onAdd}>
    <Plus size={13} />
  </button>
)

/**
 * By an account whose server can't be reached, or that is still doing what was done offline, with on hover what that
 * means. Clicking it lists what waits, to call off, and tries again.
 */
function OfflineSign({ offline, onClick }: { offline: boolean; onClick: () => void }) {
  const title = offline ? t('Offline: Dispatch can’t reach this account’s server. What you do waits until it can.') : t('Catching up on what you did offline.')
  return (
    <button className={offline ? 'offline-sign' : 'offline-sign catching-up'} title={title} aria-label={title} onClick={onClick}>
      {offline ? <CloudOff size={13} /> : <RefreshCw size={12} />}
    </button>
  )
}

const FEED_ICONS: Record<string, LucideIcon> = { inbox: Rss, today: Sun, unread: CircleDot, starred: Star }
/** The names of the feeds' own folders, by role, in English as the server has them; `t` gives them in the language shown. */
const FEED_NAMES: Record<string, string> = { inbox: phrase('All feeds'), today: phrase('Today'), unread: phrase('Unread'), starred: phrase('Starred') }
export const feedName = (f: Folder) => (f.role && FEED_NAMES[f.role] ? t(FEED_NAMES[f.role]) : f.name)

/**
 * The feeds, below the accounts and set apart from them: all feeds, Today, Unread and Starred, then a line, then each feed. Its head
 * subscribes to another and manages them, where an account's opens its settings. A feed whose last fetch failed says so,
 * and why on hover. How many are unread shows by Unread, which is what the number counts, and by Today and each feed.
 */
/**
 * The feeds: All feeds, Today, Unread and Starred, then below a line the folders of feeds, each folding away the feeds in it, and
 * the feeds in none. Folded, a folder is in `collapsed` as `feeds:` and its path, as the feeds themselves are as `feeds`.
 * A right-click on the head makes a folder; on the feeds' own folders, a folder or a feed, it offers what can be done with it.
 * A feed dragged onto a folder, or onto one of the feeds in it, goes into it; dropped anywhere else below the line, it
 * leaves its folder.
 */
function FeedsSection({
  folders,
  unread,
  open,
  collapsed,
  item,
  rail,
  onCollapse,
  onSubscribe,
  onManage,
  onMoveFeed,
  onMenu,
}: {
  folders?: Folder[]
  unread: Record<string, number>
  open: boolean
  collapsed: string[]
  rail: boolean
  item: (to: View, label: string, Icon: LucideIcon | ReactElement, count?: number, depth?: number, title?: string, dragged?: Drag, alert?: boolean) => ReactElement
  onCollapse: (id: string) => void
  onSubscribe: () => void
  onManage: () => void
  onMoveFeed: (feedId: string, folder: string) => void
  /** A right-click: on the head or the space below the feeds without a path, else on one of the feeds' own folders, a folder of feeds or a feed. */
  onMenu: (e: MouseEvent, path?: string) => void
}) {
  const all = folders ?? []
  // The feed being dragged, read from the ref as the sidebar's own drags are; and the folder it is over, '' for none.
  const moving = useRef<Folder | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const feed = (f: Folder, depth: number) => (
    <div
      key={f.path}
      className="feed-drag"
      draggable={!rail}
      onDragStart={(e) => {
        e.stopPropagation()
        e.dataTransfer?.setData('text/plain', f.name)
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
        moving.current = f
      }}
      onDragEnd={() => ((moving.current = null), setOver(null))}
      onContextMenu={(e) => onMenu(e, f.path)}
    >
      {item({ account: FEEDS, folder: f.path }, f.name, <FeedIcon id={f.path} icon={f.icon} />, unread[f.path], depth, f.error ? `${f.url}\n${f.error}` : f.url, undefined, Boolean(f.error))}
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
    <section className="sidebar-account sidebar-feeds">
      <div className="account-head" onContextMenu={(e) => onMenu(e)}>
        <button className="toggle" aria-expanded={open} title={rail ? t('Feeds') : undefined} onClick={() => onCollapse(FEEDS)}>
          <ChevronRight size={13} className="chevron" />
          <span className="badge feeds" aria-hidden>
            <Rss size={11} strokeWidth={2.75} />
          </span>
          <span className="name">{t('Feeds')}</span>
          {!open && unread.INBOX > 0 && <span className="count">{unread.INBOX}</span>}
        </button>
        <button className="icon small" title={t('Subscribe to a feed')} aria-label={t('Subscribe to a feed')} onClick={onSubscribe}>
          <Plus size={13} />
        </button>
        <button className="icon small" title={t('Feed settings')} aria-label={t('Feed settings')} onClick={onManage}>
          <Settings2 size={13} />
        </button>
      </div>
      {open && (
        <>
          {all
            .filter((f) => f.role && f.role !== 'folder')
            .map((f) => (
              <div key={f.path} onContextMenu={(e) => onMenu(e, f.path)}>
                {f.role === 'inbox'
                  ? item({ account: FEEDS }, feedName(f), Rss)
                  : item({ account: FEEDS, folder: f.path }, feedName(f), FEED_ICONS[f.role!] || Rss, f.role === 'unread' ? unread.INBOX : f.role === 'today' ? unread.today : 0)}
              </div>
            ))}
          <hr className="feeds-divider" />
          <div className={over === '' ? 'feed-tree drop-into' : 'feed-tree'} {...into('')} onContextMenu={(e) => onMenu(e)}>
            {all
              .filter((f) => f.role === 'folder')
              .map((g) => {
                const shut = collapsed.includes(`${FEEDS}:${g.path}`)
                return (
                  <div key={g.path} className={over === g.path ? 'feed-folder drop-into' : 'feed-folder'} {...into(g.path)} onContextMenu={(e) => onMenu(e, g.path)}>
                    <button className="fold" aria-expanded={!shut} aria-label={shut ? t('Unfold {folder}', { folder: g.name }) : t('Fold {folder}', { folder: g.name })} onClick={() => onCollapse(`${FEEDS}:${g.path}`)}>
                      <ChevronRight size={12} className="chevron" />
                    </button>
                    {item({ account: FEEDS, folder: g.path }, g.name, FolderIcon, unread[g.path])}
                    {!shut && all.filter((f) => !f.role && f.parent === g.path).map((f) => feed(f, 1))}
                  </div>
                )
              })}
            {all.filter((f) => !f.role && !f.parent).map((f) => feed(f, 0))}
          </div>
        </>
      )}
    </section>
  )
}

/** The account's initial on its color: its label's, else its domain's, which tells a person's accounts apart better than their name. */
export function AccountBadge({ account, large }: { account: Account; large?: boolean }) {
  const letter = (account.label || account.email.split('@')[1] || account.email).trim()[0]?.toUpperCase()
  return (
    <span className={large ? 'badge large' : 'badge'} style={{ '--hue': hueOf(account) } as CSSProperties} aria-hidden>
      {letter}
    </span>
  )
}
