import { Check, ChevronRight, PanelLeftClose, type LucideIcon } from 'lucide-react'
import { isValidElement, type ButtonHTMLAttributes, type CSSProperties, type HTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { t } from '../i18n'
import { titled } from '../keys'

/**
 * A section's sidebar: what the section has to choose from, in groups that scroll under a head of their own. Every
 * section's is made of these, so they look and behave the same.
 */
export function SideNav({
  label,
  hideKey,
  onHide,
  foot,
  className,
  children,
  ...rest
}: { label: string; hideKey?: string; onHide: () => void; foot?: ReactNode; children: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <nav className={['sidebar', className].filter(Boolean).join(' ')} aria-label={label} {...rest}>
      <div className="sidebar-top">
        <button className="icon" title={titled(t('Hide sidebar'), hideKey)} aria-label={t('Hide sidebar')} onClick={onHide}>
          <PanelLeftClose size={16} />
        </button>
      </div>
      <div className="sidebar-list">{children}</div>
      {foot && <div className="sidebar-foot">{foot}</div>}
    </nav>
  )
}

type ItemProps = {
  /** One of lucide's icons, or a picture of its own, such as a feed's site's icon or a calendar's color. */
  icon: LucideIcon | ReactElement
  label: string
  count?: number
  /** Whether it is what shows. */
  current?: boolean
  /** How far it is indented, as a folder in a folder. */
  depth?: number
  /** The icon's color, as a folder's own. */
  color?: string
  /** What follows the name, before the count, such as a sign that it could not be fetched. */
  after?: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>

/** A row of a sidebar: an icon, a name and what is unread or due, lit while it shows. */
export function NavItem({ icon: Icon, label, count = 0, current, depth, color, after, className, style, ...rest }: ItemProps) {
  return (
    <button
      className={['item', current && 'on', className].filter(Boolean).join(' ')}
      aria-current={current || undefined}
      style={depth ? ({ ...style, '--depth': depth } as CSSProperties) : style}
      {...rest}
    >
      {isValidElement(Icon) ? Icon : <Icon size={15} style={color ? { color } : undefined} />}
      <span className="name">{label}</span>
      {after}
      {count > 0 && <span className="count">{count}</span>}
    </button>
  )
}

/** A row's icon that is a color, as a task list's. */
export const ColorDot = ({ color }: { color: string }) => <span className="sidebar-dot" style={{ background: color }} aria-hidden />

/** A row's icon that is a color ticked while it shows, as a calendar's; round as a task's ring, for a list's tasks. */
export const CheckDot = ({ color, on, round }: { color: string; on: boolean; round?: boolean }) => (
  <span className={round ? 'sidebar-check sidebar-check-round' : 'sidebar-check'} style={{ '--check': color } as CSSProperties} data-on={on || undefined} aria-hidden>
    {on && <Check size={10} strokeWidth={3} />}
  </span>
)

type GroupProps = {
  name: string
  /** What stands before the name, as an account's initial on its color. */
  badge?: ReactNode
  open: boolean
  onToggle: () => void
  /** What it counts, shown on its head while it is folded away. */
  count?: number
  /** What its head says on hover. */
  title?: string
  /** The buttons after its name, as to add to it or to manage it. */
  actions?: ReactNode
  /** What the head itself does, as being dragged or right-clicked. */
  head?: HTMLAttributes<HTMLDivElement>
  /** Without a head, its rows on their own, as a group of one row that bears the group's name. */
  flat?: boolean
  children?: ReactNode
} & Omit<HTMLAttributes<HTMLElement>, 'title'>

/** A group of a sidebar's rows, under a head that folds it away, as an account's folders or a calendar account's calendars. */
export function NavGroup({ name, badge, open, onToggle, count = 0, title, actions, head, flat, className, children, ...rest }: GroupProps) {
  if (flat)
    return (
      <section className={['sidebar-account', 'sidebar-flat', className].filter(Boolean).join(' ')} {...rest}>
        {children}
      </section>
    )
  return (
    <section className={['sidebar-account', className].filter(Boolean).join(' ')} {...rest}>
      <div className="account-head" {...head}>
        <button className="toggle" aria-expanded={open} title={title} onClick={onToggle}>
          <ChevronRight size={13} className="chevron" />
          {badge}
          <span className="name">{name}</span>
          {!open && count > 0 && <span className="count">{count}</span>}
        </button>
        {actions}
      </div>
      {open && children}
    </section>
  )
}
