import { Check, ChevronRight, Clock, FileText, Folder as FolderIcon, Inbox, Mails, PanelLeftClose, Plus, Send, Settings2, ShieldAlert, Star, Trash2, type LucideIcon } from 'lucide-react'
import type { CSSProperties } from 'react'
import { accountName, hueOf, type Account, type Folder } from './api'
import { folderName, sidebarFolders } from './folders'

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

type Props = {
  accounts: Account[]
  folders: Record<string, Folder[]>
  unread: Record<string, number>
  view: View
  /** The accounts whose folders are folded away. */
  collapsed: string[]
  onView: (view: View) => void
  onCollapse: (accountId: string) => void
  onSettings: (accountId: string) => void
  onAdd: () => void
  onHide: () => void
}

/** The accounts on the left, as in Outlook: all inboxes together, then each account with its folders. */
export function Sidebar({ accounts, folders, unread, view, collapsed, onView, onCollapse, onSettings, onAdd, onHide }: Props) {
  const total = Object.values(unread).reduce((sum, n) => sum + n, 0)
  // With one account, the inbox of all of them is its inbox.
  const here = accounts.length === 1 && !view.account ? { account: accounts[0].id, folder: view.folder } : view
  const item = (to: View, label: string, Icon: LucideIcon, count = 0, depth = 0, title?: string) => {
    const on = to.account === here.account && to.folder === here.folder
    return (
      <button
        key={to.folder ?? 'inbox'}
        className={on ? 'item on' : 'item'}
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
            <section key={a.id} className="sidebar-account">
              <div className="account-head">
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
                sidebarFolders(folders[a.id] ?? INBOX_ONLY).map(({ folder: f, depth }) =>
                  f.role === 'inbox'
                    ? item({ account: a.id }, 'Inbox', Inbox, unread[a.id])
                    : item({ account: a.id, folder: f.path }, folderName(f), (f.role && ICONS[f.role]) || FolderIcon, 0, depth, f.role ? undefined : f.path),
                )}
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
