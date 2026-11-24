import type { LucideIcon } from 'lucide-react'
import { useState, type DragEvent, type MouseEvent } from 'react'
import { t } from '../i18n'
import { commandHeld, titled } from '../keys'
import { useRising } from '../useRising'
import { useReorder, type Spot } from '../order'
import { useContextMenu } from './ContextMenu'
import type { Command } from './Palette'

/** Rail badge: `count` of items needing attention, red with `alert`; `trouble`, an icon for what is wrong (an account offline), with `fix` in the section's right-click menu; `label` is the tooltip and VoiceOver text. */
export type Badge = { count?: number; alert?: boolean; trouble?: LucideIcon; fix?: { label: string; run: () => void }; label: string }

type RailItem<Id extends string = string> = {
  id: Id
  label: string
  icon: LucideIcon
  keys?: string
  badge?: Badge
  current: boolean
  open: () => void
  /** Opens the section in a new window (⌘-click and context menu); absent when it can't be. */
  inWindow?: () => void
  /** Drop target, e.g. a conversation dropped on Tasks makes a task. */
  takes?: { fits: () => boolean; onDrop: () => void }
  /** Takes the section off the rail, as its switch in Settings does; absent for one that is always there. */
  hide?: () => void
}

/**
 * The section rail along the window's left edge, with Settings at the bottom. Sections are dragged into another order
 * (`onMove`).
 */
export function Rail<Id extends string>({
  items,
  settings,
  onMove,
}: {
  items: RailItem<Id>[]
  settings: Omit<RailItem, 'id' | 'icon' | 'label'> & { icon: LucideIcon }
  /** Moves section `from` to just before, or with `after` just after, section `to`. */
  onMove: (from: Id, to: Id, after: boolean) => void
}) {
  const { open: openMenu, menu } = useContextMenu()
  const [over, setOver] = useState<string | null>(null)
  const reorder = useReorder<Spot & { id: Id }>((from, to, after) => onMove(from.id, to.id, after))
  /** What a section's button does with something else dragged over it, such as a conversation over Tasks. */
  const take = (id: string, takes: NonNullable<RailItem['takes']>) => ({
    onDragOver: (e: DragEvent) => takes.fits() && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'), setOver(id)),
    onDragLeave: () => setOver(null),
    onDrop: (e: DragEvent) => takes.fits() && (e.preventDefault(), setOver(null), takes.onDrop()),
  })

  const button = (item: RailItem, section?: Id) => {
    const { id, label, icon: Icon, keys, badge, current, open, inWindow, takes, hide } = item
    const click = (e: MouseEvent) => (commandHeld(e) && inWindow ? inWindow() : open())
    const menuItems: Command[] = [
      ...(badge?.fix ? [{ id: 'menu:fix', group: '', ...badge.fix }] : []),
      ...(inWindow ? [{ id: 'menu:window', label: t('Open in a new window'), group: '', run: inWindow }] : []),
      ...(hide ? [{ id: 'menu:hide', label: t('Hide'), group: '', run: hide }] : []),
    ]
    const taking = takes ? take(id, takes) : undefined
    const base = ['section-rail-item', over === id && 'drop-into'].filter(Boolean).join(' ')
    const moving = section && reorder.row({ group: 'sections', key: section, id: section }, base)
    const drop = reorder.dragging.current ? moving : taking
    return (
      <button
        key={id}
        {...moving}
        className={moving?.className ?? base}
        aria-current={current || undefined}
        aria-label={badge ? `${label}, ${badge.label}` : undefined}
        title={badge ? `${titled(label, keys)}\n${badge.label}` : titled(label, keys)}
        onClick={click}
        onContextMenu={(e) => openMenu(e, menuItems)}
        onDragOver={drop?.onDragOver}
        onDragLeave={taking?.onDragLeave}
        onDrop={drop?.onDrop}
      >
        <span className="section-rail-icon">
          <Icon size={19} />
        </span>
        <span className="section-rail-label">{label}</span>
        <RailBadge count={badge?.count ?? 0} alert={badge?.alert} />
        {badge?.trouble && <badge.trouble className="section-rail-trouble" size={14} aria-hidden />}
      </button>
    )
  }
  return (
    <nav className="section-rail" aria-label={t('Sections')}>
      {items.map((item) => button(item, item.id))}
      <span className="spacer" />
      {button({ ...settings, id: 'settings', label: t('Settings') })}
      {menu}
    </nav>
  )
}

/** A section's count, which bumps as it goes up. */
function RailBadge({ count, alert }: { count: number; alert?: boolean }) {
  const { rising, settled } = useRising(count)
  if (!count) return null
  return (
    <span className={['section-rail-badge', alert && 'alert', rising && 'bumping'].filter(Boolean).join(' ')} onAnimationEnd={settled} aria-hidden>
      {count}
    </span>
  )
}
