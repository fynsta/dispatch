import { useCallback, useRef, useState } from 'react'
import { PEOPLE_LIST_WIDTH, READER_BELOW_LIST, READER_BESIDE_LIST, READER_WIDTH, SIZES } from './sizes'
import { clamp } from '../../../server/numbers.ts'
import type { Settings, Sizes } from '../../../server/api/settings.js'

/**
 * Measures the area under the toolbar and works out panel and list sizes (saved or being dragged) and what fits beside
 * what. Until measured (as in tests), everything fits.
 */
export function useRoom({ pane, settings, saveSettings }: { pane: 'below' | 'off' | 'right'; settings: Settings; saveSettings: (changes: Partial<Settings>) => void }) {
  // 0 until measured.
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
  // Sizes being dragged; saved to settings on release.
  const [dragged, setDragged] = useState<Sizes>({})
  const sizeOf = (name: keyof Sizes) => ({ ...settings.sizes, ...dragged })[name] ?? SIZES[name][0]
  // List size when mail opens beside it: the dragged size, capped to leave the reader its minimum. When both don't
  // fit, mail opens in the list's place.
  const measured = room.width > 0
  const listWidth = clamp(sizeOf('list'), SIZES.list[1], measured ? room.width - READER_BESIDE_LIST : Infinity)
  const listHeight = clamp(sizeOf('listHeight'), SIZES.listHeight[1], measured ? room.height - READER_BELOW_LIST : Infinity)
  const paneFits = !measured || (pane === 'right' ? room.width - READER_BESIDE_LIST >= SIZES.list[1] : room.height - READER_BELOW_LIST >= SIZES.listHeight[1])
  /** Props for a Sash: drag limits, and callbacks that show the size while dragging and save it on release. */
  const sash = (name: keyof Sizes, max = SIZES[name][2]) => ({
    min: SIZES[name][1],
    max: clamp(max, SIZES[name][1], SIZES[name][2]),
    onSize: (size: number | null) => setDragged({ [name]: size ?? undefined }),
    onDone: (size: number | null) => (setDragged({}), saveSettings({ sizes: { ...settings.sizes, [name]: size ?? undefined } })),
  })

  /**
   * Room for a right-hand panel (person panel or day): whether it fits beside the conversation (and the list, when that
   * is on its left). In People the panel gives way once the list would be narrower than its minimum.
   */
  function panels({ besideList, inContacts, dayShown }: { besideList: boolean; inContacts: boolean; dayShown: boolean }) {
    const panelRoom = room.width - (besideList && pane === 'right' ? listWidth : 0)
    const panelFits = (width: number) => panelRoom - width >= READER_WIDTH
    return {
      // Widest a panel can be dragged while leaving the conversation (in People, the list) its minimum, so it never hides under the pointer.
      panelMax: measured ? (inContacts ? room.width - PEOPLE_LIST_WIDTH : panelRoom - READER_WIDTH) : undefined,
      roomForPerson: () => !measured || panelFits(sizeOf('person')),
      // When the conversation would get too narrow, the person panel or day overlays it instead.
      cramped: !panelFits(dayShown ? sizeOf('day') : sizeOf('person')),
      squeezed: room.width - sizeOf('person') < PEOPLE_LIST_WIDTH,
    }
  }

  return { room, measureRoom, measured, sizeOf, setDragged, listWidth, listHeight, paneFits, sash, panels }
}
