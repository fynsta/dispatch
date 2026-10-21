import { Check, ChevronRight, Clock, FileText, Folder as FolderIcon, Inbox, Mails, PanelLeftClose, Plus, Send, Settings2, ShieldAlert, Star, Trash2, type LucideIcon } from 'lucide-react'
import { useRef, useState, type CSSProperties, type DragEvent } from 'react'
import { accountName, hueOf, type Account, type Folder } from './api'
import { folderName, moved, sidebarFolders } from './folders'

/** An account's folder; without a folder, the inbox of one account or, without an account, of all of them. */
export type View = { account?: string; folder?: string }

const ICONS: Record<string, LucideIcon> = {
  inbox: Inbox,
  starred: Star,
  snoozed: Clock,
  drafts: FileText,
  sent: Send,
  archive: Check,
  all: Mails,
  spam: ShieldAlert,
  trash: Trash2,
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
  view: View
  /** The accounts whose folders are folded away. */
  collapsed: string[]
  /** The order folders were dragged into, by account ID. */
  folderOrder: Record<string, string[]>
  onView: (view: View) => void
  onCollapse: (accountId: string) => void
  onOrderAccounts: (ids: string[]) => void
  onOrderFolders: (accountId: string, paths: string[]) => void
  onSettings: (accountId: string) => void
  onAdd: () => void
  onHide: () => void
}

/** The accounts on the left, as in Outlook: all inboxes together, then each account with its folders, both in the order they are dragged into. */
export function Sidebar({ accounts, folders, unread, view, collapsed, folderOrder, onView, onCollapse, onOrderAccounts, onOrderFolders, onSettings, onAdd, onHide }: Props) {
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
  const marked = (at: Drag, base: string) =>
    [base, drop && same(drop, at) && (drop.after ? 'drop-after' : 'drop-before'), drag && same(drag, at) && 'dragged'].filter(Boolean).join(' ')

  const total = Object.values(unread).reduce((sum, n) => sum + n, 0)
  // With one account, the inbox of all of them is its inbox.
  const here = accounts.length === 1 && !view.account ? { account: accounts[0].id, folder: view.folder } : view
  const item = (to: View, label: string, Icon: LucideIcon, count = 0, depth = 0, title?: string, dragged?: Drag) => {
    const on = to.account === here.account && to.folder === here.folder
    const base = on ? 'item on' : 'item'
    return (
      <button
        key={to.folder ?? 'inbox'}
        className={dragged ? marked(dragged, base) : base}
        draggable={!!dragged}
        onDragStart={dragged && ((e) => start(e, dragged))}
        onDragEnd={dragged && end}
        {...(dragged && target(dragged))}
        aria-current={on || undefined}
        style={depth ? ({ '--depth': depth } as CSSProperties) : undefined}
        title={title}
        onClick={() => onView(to)}
      >
        <Icon size={15} />
        <span className="name">{label}</span>
        {count > 0 && <span className="count">{count}</span>}
      </button>
    )
  }

  return (
    <nav className="sidebar" aria-label="Accounts">
      <div className="sidebar-top">
        <button className="icon" title="Hide sidebar  ⌃⌘S" aria-label="Hide sidebar" onClick={onHide}>
          <PanelLeftClose size={16} />
        </button>
      </div>
      <div className="sidebar-list">
        {accounts.length > 1 && item({}, 'All inboxes', Inbox, total)}
        {accounts.map((a) => {
          const open = !collapsed.includes(a.id)
          const name = accountName(a)
          return (
            <section key={a.id} className={marked({ account: a.id }, 'sidebar-account')} {...target({ account: a.id })}>
              <div className="account-head" draggable onDragStart={(e) => start(e, { account: a.id })} onDragEnd={end}>
                <button className="toggle" aria-expanded={open} title={a.label ? a.email : undefined} onClick={() => onCollapse(a.id)}>
                  <ChevronRight size={13} className="chevron" />
                  <AccountBadge account={a} />
                  <span className="name">{name}</span>
                  {!open && unread[a.id] > 0 && <span className="count">{unread[a.id]}</span>}
                </button>
                <button className="icon small" title="Account settings" aria-label={`Settings for ${name}`} onClick={() => onSettings(a.id)}>
                  <Settings2 size={13} />
                </button>
              </div>
              {open &&
                listed(a).map(({ folder: f, depth, parent }) => {
                  const dragged = { account: a.id, folder: f.path, parent }
                  return f.role === 'inbox'
                    ? item({ account: a.id }, 'Inbox', Inbox, unread[a.id], 0, undefined, dragged)
                    : item({ account: a.id, folder: f.path }, folderName(f), (f.role && ICONS[f.role]) || FolderIcon, 0, depth, f.role ? undefined : f.path, dragged)
                })}
            </section>
          )
        })}
      </div>
      <button className="sidebar-add" onClick={onAdd}>
        <Plus size={15} /> Add account
      </button>
    </nav>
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
