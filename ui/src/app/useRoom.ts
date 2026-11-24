import { useCallback, useRef, useState } from 'react'
import { PEOPLE_LIST_WIDTH, READER_BELOW_LIST, READER_BESIDE_LIST, READER_WIDTH, SIZES } from './sizes'
import { clamp } from '../../../server/numbers.ts'
import type { Settings, Sizes } from '../../../server/api/settings.js'

export function useRoom({ pane, settings, saveSettings }: { pane: 'below' | 'off' | 'right'; settings: Settings; saveSettings: (changes: Partial<Settings>) => void }) {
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
  const sizeOf = (name: keyof Sizes) => ({ ...settings.sizes, ...dragged })[name] ?? SIZES[name][0]
  const measured = room.width > 0
  const listWidth = clamp(sizeOf('list'), SIZES.list[1], measured ? room.width - READER_BESIDE_LIST : Infinity)
  const listHeight = clamp(sizeOf('listHeight'), SIZES.listHeight[1], measured ? room.height - READER_BELOW_LIST : Infinity)
  const paneFits = !measured || (pane === 'right' ? room.width - READER_BESIDE_LIST >= SIZES.list[1] : room.height - READER_BELOW_LIST >= SIZES.listHeight[1])
  const sash = (name: keyof Sizes, max = SIZES[name][2]) => ({
    min: SIZES[name][1],
    max: clamp(max, SIZES[name][1], SIZES[name][2]),
    onSize: (size: number | null) => setDragged({ [name]: size ?? undefined }),
    onDone: (size: number | null) => (setDragged({}), saveSettings({ sizes: { ...settings.sizes, [name]: size ?? undefined } })),
  })
  const hidingSash = (name: keyof Sizes, below: number, onHide: () => void, max?: number) => ({
    ...sash(name, max),
    snap: [{ below, to: 0 }],
    onDone: (size: number | null) => (size === 0 ? (setDragged({}), onHide()) : sash(name).onDone(size)),
  })
  const sidebar = sizeOf('sidebar')
  const sidebarWidth = sidebar > 0 && sidebar < SIZES.sidebar[1] ? SIZES.sidebar[0] : sidebar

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

  return { room, measureRoom, measured, sizeOf, setDragged, sidebarWidth, listWidth, listHeight, paneFits, sash, hidingSash, panels }
}
