import type { LucideIcon } from 'lucide-react'
import { classes } from '../classes'
import { t } from '../i18n'
import { titled } from '../keys'
import { useRising } from '../useRising'
import { useDropInto, useReorder, type Spot } from '../order'
import { openHereOrInWindow, windowItem } from './inWindow'
import { useContextMenu } from './ContextMenu'
import type { Command } from './Palette'

export type Badge = { count?: number; alert?: boolean; trouble?: LucideIcon; fix?: { label: string; run: () => void }; label: string }

type RailItem<Id extends string = string> = {
  id: Id
  label: string
  icon: LucideIcon
  keys?: string
  badge?: Badge
  current: boolean
  open: () => void
  inWindow?: () => void
  takes?: { fits: () => boolean; onDrop: () => void }
  hide?: () => void
}

export function Rail<Id extends string>({
  items,
  settings,
  onMove,
}: {
  items: RailItem<Id>[]
  settings: Omit<RailItem, 'id' | 'icon' | 'label'> & { icon: LucideIcon }
  onMove: (from: Id, to: Id, after: boolean) => void
}) {
  const { open: openMenu, menu } = useContextMenu()
  const dropInto = useDropInto(() => 'copy')
  const reorder = useReorder<Spot & { id: Id }>((from, to, after) => onMove(from.id, to.id, after))

  const button = (item: RailItem, section?: Id) => {
    const { id, label, icon: Icon, keys, badge, current, open, inWindow, takes, hide } = item
    const menuItems: Command[] = [
      ...(badge?.fix ? [{ id: 'menu:fix', group: '', ...badge.fix }] : []),
      ...windowItem(inWindow),
      ...(hide ? [{ id: 'menu:hide', label: t('Hide'), group: '', run: hide }] : []),
    ]
    const taking = takes && dropInto(id, () => !reorder.dragging.current && takes.fits(), takes.onDrop)
    const base = classes('section-rail-item', taking?.className)
    const moving = section && reorder.row({ group: 'sections', key: section, id: section }, base)
    return (
      <button
        key={id}
        {...moving}
        className={moving?.className ?? base}
        aria-current={current || undefined}
        aria-label={badge ? `${label}, ${badge.label}` : undefined}
        title={badge ? `${titled(label, keys)}\n${badge.label}` : titled(label, keys)}
        onClick={(e) => openHereOrInWindow(e, open, inWindow)}
        onContextMenu={(e) => openMenu(e, menuItems)}
        onDragOver={(e) => (moving?.onDragOver(e), taking?.onDragOver(e))}
        onDragLeave={taking?.onDragLeave}
        onDrop={(e) => (moving?.onDrop(e), taking?.onDrop(e))}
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

function RailBadge({ count, alert }: { count: number; alert?: boolean }) {
  const { rising, settled } = useRising(count)
  if (!count) return null
  return (
    <span className={classes('section-rail-badge', alert && 'alert', rising && 'bumping')} onAnimationEnd={settled} aria-hidden>
      {count}
    </span>
  )
}
