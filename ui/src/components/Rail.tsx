import type { LucideIcon } from 'lucide-react'
import { useState, type DragEvent, type MouseEvent } from 'react'
import { t } from '../i18n'
import { titled } from '../keys'
import type { Badge } from '../app/sections'
import { mac } from '../platform'
import { isAfter } from '../order'
import { ContextMenu } from './ContextMenu'
import type { Command } from './Palette'

export type RailItem<Id extends string = string> = {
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
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [dragged, setDragged] = useState<Id | null>(null)
  const [dropAt, setDropAt] = useState<{ id: Id; after: boolean } | null>(null)
  const endDrag = () => (setDragged(null), setDropAt(null))

  /** What a section's button does with a section dragged over it: shows where it would go, and moves it there. */
  const reorder = (id: Id) => ({
    onDragStart: (e: DragEvent) => (e.dataTransfer.setData('text/plain', id), (e.dataTransfer.effectAllowed = 'move'), setDragged(id)),
    onDragEnd: endDrag,
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!dragged || dragged === id) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      setDropAt({ id, after: isAfter(e) })
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      if (!dragged || dragged === id) return
      e.preventDefault()
      onMove(dragged, id, isAfter(e))
      endDrag()
    },
  })
  /** What a section's button does with something else dragged over it, such as a conversation over Tasks. */
  const take = (id: string, takes: NonNullable<RailItem['takes']>) => ({
    onDragOver: (e: DragEvent) => takes.fits() && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'), setOver(id)),
    onDragLeave: () => setOver(null),
    onDrop: (e: DragEvent) => takes.fits() && (e.preventDefault(), setOver(null), takes.onDrop()),
  })

  const button = (item: RailItem, moving?: ReturnType<typeof reorder>) => {
    const { id, label, icon: Icon, keys, badge, current, open, inWindow, takes, hide } = item
    const click = (e: MouseEvent) => ((mac ? e.metaKey : e.ctrlKey) && inWindow ? inWindow() : open())
    const menuItems: Command[] = [
      ...(inWindow ? [{ id: 'menu:window', label: t('Open in a new window'), group: '', run: inWindow }] : []),
      ...(hide ? [{ id: 'menu:hide', label: t('Hide'), group: '', run: hide }] : []),
    ]
    const menuOf = (e: MouseEvent) => {
      if (!menuItems.length) return
      e.preventDefault()
      setMenu({ x: e.clientX, y: e.clientY, items: menuItems })
    }
    const taking = takes ? take(id, takes) : undefined
    const drop = dragged ? moving : taking
    const line = dropAt?.id === id && (dropAt.after ? 'drop-after' : 'drop-before')
    return (
      <button
        key={id}
        className={['section-rail-item', over === id && 'drop-into', dragged === id && 'dragged', line].filter(Boolean).join(' ')}
        aria-current={current || undefined}
        aria-label={badge ? `${label}, ${badge.label}` : undefined}
        title={badge ? `${titled(label, keys)}\n${badge.label}` : titled(label, keys)}
        onClick={click}
        onContextMenu={menuOf}
        draggable={Boolean(moving)}
        onDragStart={moving?.onDragStart}
        onDragEnd={moving?.onDragEnd}
        onDragOver={drop?.onDragOver}
        onDragLeave={taking?.onDragLeave}
        onDrop={drop?.onDrop}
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
      {items.map((item) => button(item, reorder(item.id)))}
      <span className="spacer" />
      {button({ ...settings, id: 'settings', label: t('Settings') })}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </nav>
  )
}
