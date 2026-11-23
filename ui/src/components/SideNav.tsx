import { Check, ChevronRight, PanelLeftClose, type LucideIcon } from 'lucide-react'
import { isValidElement, type ButtonHTMLAttributes, type CSSProperties, type DragEvent, type HTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { t } from '../i18n'
import { Action } from './Action'

const EDGE = 48

/** Something dragged within `EDGE` of a list's top or bottom scrolls it that way, the faster the closer. */
function scrollNearEdge(e: DragEvent<HTMLElement>) {
  const box = e.currentTarget.getBoundingClientRect()
  const by = Math.min(e.clientY - (box.top + EDGE), 0) || Math.max(e.clientY - (box.bottom - EDGE), 0)
  // Chromium repeats dragover while the pointer rests, so it keeps scrolling there.
  e.currentTarget.scrollTop += by / 2
}

/** A section's sidebar: scrolling groups under a head. Every section builds its sidebar from these parts. */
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
        <Action icon={<PanelLeftClose size={16} />} label={t('Hide sidebar')} keys={hideKey} onClick={onHide} />
      </div>
      <div className="sidebar-list" onDragOverCapture={scrollNearEdge}>
        {children}
      </div>
      {foot && <div className="sidebar-foot">{foot}</div>}
    </nav>
  )
}

type ItemProps = {
  /** A lucide icon, or a custom element such as a feed's favicon or a calendar's color. */
  icon: LucideIcon | ReactElement
  label: string
  count?: number
  current?: boolean
  /** Indent level, for nested folders. */
  depth?: number
  /** Color of a lucide icon. */
  color?: string
  /** Shown last, at the row's end, e.g. a fetch-failed marker. */
  after?: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>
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
      {count > 0 && <span className="count">{count}</span>}
      {after}
    </button>
  )
}

/**
 * A folder's row (`row`, a NavItem) that folds the rows in it: its icon turns into the chevron while the pointer is on
 * it. Rows nested in the folder go in `children`, shown while it is open; a flat list hides them itself.
 */
export function NavFolder({ name, open, onToggle, depth, row, className, children, ...rest }: { name: string; open: boolean; onToggle: () => void; depth?: number; row: ReactNode; children?: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={['nav-folder', className].filter(Boolean).join(' ')} style={depth ? ({ '--depth': depth } as CSSProperties) : undefined} {...rest}>
      <button className="fold" aria-expanded={open} aria-label={open ? t('Fold {folder}', { folder: name }) : t('Unfold {folder}', { folder: name })} onClick={onToggle}>
        <ChevronRight size={12} className="chevron" />
      </button>
      {row}
      {open && children}
    </div>
  )
}

export const ColorDot =({ color }: { color: string }) => <span className="sidebar-dot" style={{ background: color }} aria-hidden />

/** A color swatch that shows a tick while on (calendars); `round` makes it a ring (task lists). */
export const CheckDot = ({ color, on, round }: { color: string; on: boolean; round?: boolean }) => (
  <span className={round ? 'sidebar-check sidebar-check-round' : 'sidebar-check'} style={{ '--check': color } as CSSProperties} data-on={on || undefined} aria-hidden>
    {on && <Check size={10} strokeWidth={3} />}
  </span>
)

type GroupProps = {
  name: string
  /** Shown before the name, e.g. an account's initial on its color. */
  badge?: ReactNode
  open: boolean
  onToggle: () => void
  /** Shown on the head while the group is folded. */
  count?: number
  /** Tooltip of the head. */
  title?: string
  /** Buttons after the name. */
  actions?: ReactNode
  /** Extra props for the head element, e.g. drag and context-menu handlers. */
  head?: HTMLAttributes<HTMLDivElement>
  children?: ReactNode
} & Omit<HTMLAttributes<HTMLElement>, 'title'>

/** Sidebar rows grouped without a head, as a group of one list that its rows name well enough. */
export const NavRows = ({ className, children, ...rest }: HTMLAttributes<HTMLElement>) => (
  <section className={['sidebar-account', 'sidebar-flat', className].filter(Boolean).join(' ')} {...rest}>
    {children}
  </section>
)

/** A foldable group of sidebar rows under a head, e.g. an account's folders. */
export function NavGroup({ name, badge, open, onToggle, count = 0, title, actions, head, className, children, ...rest }: GroupProps) {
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
