import type { LucideIcon } from 'lucide-react'
import { useState, type DragEvent, type MouseEvent } from 'react'
import { t } from '../i18n'
import { titled } from '../keys'
import type { Badge } from '../app/sections'
import { mac } from '../platform'
import { ContextMenu } from './ContextMenu'
import type { Command } from './Palette'

export type RailItem = {
  id: string
  label: string
  icon: LucideIcon
  keys?: string
  badge?: Badge
  current: boolean
  open: () => void
  /** Opens it in a new window, where it can be: on a ⌘-click, and from a right-click. */
  inWindow?: () => void
  /** What may be dropped on it, as a conversation on Tasks to make a task of it. */
  takes?: { fits: () => boolean; onDrop: () => void }
}

/** The window's sections down its left, each in the same place and the same size, with Settings at the foot. */
export function Rail({ items, settings }: { items: RailItem[]; settings: Omit<RailItem, 'id' | 'icon' | 'label'> & { icon: LucideIcon } }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const button = (item: RailItem) => {
    const { id, label, icon: Icon, keys, badge, current, open, inWindow, takes } = item
    const click = (e: MouseEvent) => ((mac ? e.metaKey : e.ctrlKey) && inWindow ? inWindow() : open())
    const menuOf = (e: MouseEvent) => {
      if (!inWindow) return
      e.preventDefault()
      setMenu({ x: e.clientX, y: e.clientY, items: [{ id: 'menu:window', label: t('Open in a new window'), group: '', run: inWindow }] })
    }
    const drop = takes && {
      onDragOver: (e: DragEvent) => takes.fits() && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'), setOver(id)),
      onDragLeave: () => setOver(null),
      onDrop: (e: DragEvent) => takes.fits() && (e.preventDefault(), setOver(null), takes.onDrop()),
    }
    return (
      <button
        key={id}
        className={['section-rail-item', over === id && 'drop-into'].filter(Boolean).join(' ')}
        aria-current={current || undefined}
        aria-label={badge ? `${label}, ${badge.label}` : undefined}
        title={badge ? `${titled(label, keys)}\n${badge.label}` : titled(label, keys)}
        onClick={click}
        onContextMenu={menuOf}
        {...drop}
      >
        <span className="section-rail-icon">
          <Icon size={19} />
        </span>
        <span className="section-rail-label">{label}</span>
        {badge && (badge.count || badge.dot) && (
          <span className={['section-rail-badge', badge.alert && 'alert', !badge.count && 'dot'].filter(Boolean).join(' ')} aria-hidden>
            {badge.count || ''}
          </span>
        )}
      </button>
    )
  }
  return (
    <nav className="section-rail" aria-label={t('Sections')}>
      {items.map(button)}
      <span className="spacer" />
      {button({ ...settings, id: 'settings', label: t('Settings') })}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </nav>
  )
}
