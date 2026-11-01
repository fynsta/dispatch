import { useCallback, useRef, useState } from 'react'
import type { Settings, Sizes } from '../api'
import { clamp, READER_BELOW_LIST, READER_BESIDE_LIST, READER_WIDTH, SIZES } from './sizes'

/**
 * The room under the toolbar, as the window is sized, and the sizes of the list and panels in it, as kept or being dragged:
 * what fits beside what. Unmeasured, as in tests, everything fits.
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
  // The sizes kept, and one being dragged, which is kept once let go.
  const [dragged, setDragged] = useState<Sizes>({})
  const sizeOf = (name: keyof Sizes) => ({ ...settings.sizes, ...dragged })[name] ?? SIZES[name][0]
  // Where mail opens beside the list, the list's size, as dragged but leaving the reader its least; where they don't both
  // fit, mail opens in the list's place.
  const measured = room.width > 0
  const listWidth = clamp(sizeOf('list'), SIZES.list[1], measured ? room.width - READER_BESIDE_LIST : Infinity)
  const listHeight = clamp(sizeOf('listHeight'), SIZES.listHeight[1], measured ? room.height - READER_BELOW_LIST : Infinity)
  const paneFits = !measured || (pane === 'right' ? room.width - READER_BESIDE_LIST >= SIZES.list[1] : room.height - READER_BELOW_LIST >= SIZES.listHeight[1])
  /** What a sash between panels needs: how far it drags, and to show and keep the size it is dragged to. */
  const sash = (name: keyof Sizes, max = SIZES[name][2]) => ({
    min: SIZES[name][1],
    max: Math.max(SIZES[name][1], Math.min(SIZES[name][2], max)),
    onSize: (size: number | null) => setDragged({ [name]: size ?? undefined }),
    onDone: (size: number | null) => (setDragged({}), saveSettings({ sizes: { ...settings.sizes, [name]: size ?? undefined } })),
  })

  /**
   * The room for a panel on the right, the person panel or the day: whether one fits beside the conversation, and the
   * list where it is on the conversation's left; in People, the panel gives way where the list would have less than
   * 312 px left.
   */
  function panels({ besideList, inContacts, dayShown }: { besideList: boolean; inContacts: boolean; dayShown: boolean }) {
    const panelRoom = room.width - (besideList && pane === 'right' ? listWidth : 0)
    const panelFits = (width: number) => panelRoom - width >= READER_WIDTH
    return {
      // A panel drags no wider than leaves the conversation its least (in People, the list), so it never gives way under the pointer.
      panelMax: measured ? (inContacts ? room.width - 312 : panelRoom - READER_WIDTH) : undefined,
      roomForPerson: () => !measured || panelFits(sizeOf('person')),
      // Where the conversation would get too narrow beside the person panel or the day, they show over it instead.
      cramped: !panelFits(dayShown ? sizeOf('day') : sizeOf('person')),
      squeezed: room.width - sizeOf('person') < 312,
    }
  }

  return { room, measureRoom, measured, sizeOf, setDragged, listWidth, listHeight, paneFits, sash, panels }
}
