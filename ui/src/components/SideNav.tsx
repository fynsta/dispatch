import { Check, ChevronRight, type LucideIcon } from 'lucide-react'
import { isValidElement, type ButtonHTMLAttributes, type CSSProperties, type DragEvent, type HTMLAttributes, type ReactElement, type ReactNode, useId } from 'react'
import { t } from '../i18n'
import { classes } from '../classes'

const EDGE = 48

function scrollNearEdge(e: DragEvent<HTMLElement>) {
  const box = e.currentTarget.getBoundingClientRect()
  const by = Math.min(e.clientY - (box.top + EDGE), 0) || Math.max(e.clientY - (box.bottom - EDGE), 0)
  // Chromium repeats dragover while the pointer rests, so it keeps scrolling there
  e.currentTarget.scrollTop += by / 2
}

export function SideNav({ label, foot, className, children, ...rest }: { label: string; foot?: ReactNode; children: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <nav className={classes('sidebar', className)} aria-label={label} {...rest}>
      <div className="sidebar-list" onDragOverCapture={scrollNearEdge}>
        {children}
      </div>
      {foot && <div className="sidebar-foot">{foot}</div>}
    </nav>
  )
}

type ItemProps = {
  icon: LucideIcon | ReactElement
  label: string
  count?: number
  current?: boolean
  depth?: number
  color?: string
  after?: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>
export function NavItem({ icon: Icon, label, count = 0, current, depth, color, after, className, style, ...rest }: ItemProps) {
  return (
    <button
      className={classes('item', current && 'on', className)}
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

export function NavFolder({ name, open, onToggle, depth, row, className, children, ...rest }: { name: string; open: boolean; onToggle: () => void; depth?: number; row: ReactNode; children?: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={classes('nav-folder', className)} style={depth ? ({ '--depth': depth } as CSSProperties) : undefined} {...rest}>
      <button className="fold" aria-expanded={open} aria-label={open ? t('Fold {folder}', { folder: name }) : t('Unfold {folder}', { folder: name })} onClick={onToggle}>
        <ChevronRight size={12} className="chevron" />
      </button>
      {row}
      {open && children}
    </div>
  )
}

export const ColorDot = ({ color }: { color: string }) => <span className="sidebar-dot" style={{ background: color }} aria-hidden />

export const CheckDot = ({ color, on, className }: { color: string; on: boolean; className?: string }) => (
  <span className={classes('sidebar-check', className)} style={{ '--check': color } as CSSProperties} data-on={on || undefined} aria-hidden>
    {on && <Check size={10} strokeWidth={3} />}
  </span>
)

export const folding = (collapsed: string[], onCollapse: (id: string) => void) => (id: string) => ({ open: !collapsed.includes(id), onToggle: () => onCollapse(id) })

export const NavRows = ({ className, children, ...rest }: HTMLAttributes<HTMLElement>) => (
  <section className={classes('nav-group', 'sidebar-flat', className)} {...rest}>
    {children}
  </section>
)

type GroupProps = {
  name: string
  mark?: LucideIcon | ReactElement
  open: boolean
  onToggle: () => void
  count?: number
  title?: string
  actions?: ReactNode
  head?: HTMLAttributes<HTMLDivElement>
  children?: ReactNode
} & Omit<HTMLAttributes<HTMLElement>, 'title'>

export function NavGroup({ name, mark: Mark, open, onToggle, count = 0, title, actions, head, className, children, ...rest }: GroupProps) {
  const countId = useId()
  const shownCount = !open && count > 0
  return (
    <section className={classes('nav-group', className)} {...rest}>
      <div className="nav-group-head" {...head}>
        <button className="toggle" aria-expanded={open} aria-describedby={shownCount ? countId : undefined} title={title} onClick={onToggle}>
          <ChevronRight size={13} className="chevron" />
          {Mark &&
            (isValidElement(Mark) ? (
              Mark
            ) : (
              <span className="sidebar-group-mark" aria-hidden>
                <Mark size={15} strokeWidth={2.25} />
              </span>
            ))}
          <span className="name">{name}</span>
        </button>
        {actions}
        {shownCount && <span className="count" id={countId}>{count}</span>}
      </div>
      {open && children}
    </section>
  )
}

export function NavGroupUnlessFlat({ flat, name, mark, open, onToggle, count, title, actions, head, ...section }: GroupProps & { flat: boolean }) {
  if (flat) return <NavRows {...section} />
  return <NavGroup {...section} name={name} mark={mark} open={open} onToggle={onToggle} count={count} title={title} actions={actions} head={head} />
}
