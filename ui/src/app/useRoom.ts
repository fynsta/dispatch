import { useCallback, useRef, useState } from 'react'
import { PEOPLE_LIST_WIDTH, READER_BELOW_LIST, READER_BESIDE_LIST, READER_WIDTH, SIZES, TASK_DETAIL_WIDTH } from './sizes'
import { clamp } from '../../../server/numbers.ts'
import type { Settings, SettingsChange, Sizes } from '../../../server/api/settings.ts'

export function useRoom({ pane, settings, saveSettings }: { pane: 'below' | 'off' | 'right'; settings: Settings; saveSettings: (changes: SettingsChange) => void }) {
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const roomWatch = useRef<ResizeObserver | null>(null)
  const measureRoom = useCallback((el: HTMLDivElement | null) => {
    roomWatch.current?.disconnect()
    if (!el) return
    setRoom({ width: el.clientWidth, height: el.clientHeight })
    if (typeof ResizeObserver === 'undefined') return
    roomWatch.current = new ResizeObserver(([entry]) => setRoom({ width: entry.contentRect.width, height: entry.contentRect.height }))
    roomWatch.current.observe(el)
  }, [])
  const [dragged, setDragged] = useState<Sizes>({})
  const sizeOf = (name: keyof Sizes) => ({ ...settings.sizes, ...dragged })[name] ?? SIZES[name].standard
  const measured = room.width > 0
  const listRoom = room.width - READER_BESIDE_LIST
  const listHeightRoom = room.height - READER_BELOW_LIST
  const listWidth = clamp(sizeOf('list'), SIZES.list.min, measured ? listRoom : Infinity)
  const listHeight = clamp(sizeOf('listHeight'), SIZES.listHeight.min, measured ? listHeightRoom : Infinity)
  const paneFits = !measured || (pane === 'right' ? listRoom >= SIZES.list.min : listHeightRoom >= SIZES.listHeight.min)
  const sash = (name: keyof Sizes, max = SIZES[name].max) => ({
    min: SIZES[name].min,
    max: clamp(max, SIZES[name].min, SIZES[name].max),
    onSize: (size: number | null) => setDragged({ [name]: size ?? undefined }),
    onDone: (size: number | null) => (setDragged({}), saveSettings({ sizes: { ...settings.sizes, [name]: size ?? undefined } })),
  })
  const hidingSash = (name: keyof Sizes, onHide: () => void, max?: number) => ({
    ...sash(name, max),
    snap: [{ below: SIZES[name].hidesBelow ?? 0, to: 0 }],
    onDone: (size: number | null) => (size === 0 ? (setDragged({}), onHide()) : sash(name).onDone(size)),
  })
  const sidebar = sizeOf('sidebar')
  const sidebarWidth = sidebar > 0 && sidebar < SIZES.sidebar.min ? SIZES.sidebar.standard : sidebar
  const listMax = pane === 'below' ? listHeightRoom : listRoom
  const tasksMax = measured ? Math.max(room.width - TASK_DETAIL_WIDTH, room.width / 2) : undefined
  const tasksWidth = Math.min(sizeOf('tasks'), tasksMax ?? Infinity)

  function panels({ besideList, inContacts, dayShown }: { besideList: boolean; inContacts: boolean; dayShown: boolean }) {
    const panelRoom = room.width - (besideList && pane === 'right' ? listWidth : 0)
    const panelFits = (width: number) => panelRoom - width >= READER_WIDTH
    return {
      panelMax: measured ? (inContacts ? room.width - PEOPLE_LIST_WIDTH : panelRoom - READER_WIDTH) : undefined,
      roomForPerson: () => !measured || panelFits(sizeOf('person')),
      cramped: !panelFits(dayShown ? sizeOf('day') : sizeOf('person')),
      squeezed: room.width - sizeOf('person') < PEOPLE_LIST_WIDTH,
    }
  }

  return { room, measureRoom, measured, sizeOf, setDragged, sidebarWidth, listWidth, listHeight, listMax, tasksWidth, tasksMax, paneFits, sash, hidingSash, panels }
}
