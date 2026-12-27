import { useRef, useState, type DragEvent, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { classes } from './classes'
import type { SidebarOrder } from '../../server/api/settings.ts'

export type Spot = { group: string; key: string }

const STEPS: Record<string, number> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }

const same = (a: Spot | null, b: Spot) => a?.group === b.group && a.key === b.key

export function useReorder<S extends Spot>(onMove: (from: S, to: S, after: boolean) => void) {
  const dragging = useRef<S | null>(null)
  const [drag, setDrag] = useState<S | null>(null)
  const [drop, setDrop] = useState<(Spot & { after: boolean }) | null>(null)
  const end = () => {
    dragging.current = null
    setDrag(null)
    setDrop(null)
  }
  const shown = new Map<string, S[]>()
  const clicked = useRef<EventTarget | null>(null)
  const handle = (what: S) => {
    shown.set(what.group, [...(shown.get(what.group) ?? []), what])
    return {
      draggable: true,
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        const by = e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && STEPS[e.key]
        if (!by || clicked.current === e.currentTarget) return
        const focused = document.activeElement as HTMLElement | null
        e.preventDefault()
        e.stopPropagation()
        const siblings = shown.get(what.group)!
        const to = siblings[siblings.findIndex((s) => s.key === what.key) + by]
        if (!to) return
        onMove(what, to, by > 0)
        // React may move the focused row's element to reorder it, which takes the focus away.
        requestAnimationFrame(() => focused?.isConnected && focused.focus())
      },
      onPointerDown: (e: PointerEvent<HTMLElement>) => (clicked.current = e.currentTarget),
      onBlur: (e: FocusEvent<HTMLElement>) => !e.currentTarget.contains(e.relatedTarget as Node | null) && (clicked.current = null),
      onDragStart: (e: DragEvent<HTMLElement>) => {
        e.stopPropagation()
        e.dataTransfer?.setData('text/plain', what.key)
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
        dragging.current = what
        setDrag(what)
      },
      onDragEnd: end,
    }
  }
  const target = (to: S, across = false) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (dragging.current?.group !== to.group) return
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      const after = isAfter(e, across)
      if (!same(drop, to) || drop!.after !== after) setDrop({ group: to.group, key: to.key, after })
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      const from = dragging.current
      if (from?.group !== to.group) return
      e.preventDefault()
      e.stopPropagation()
      if (from.key !== to.key) onMove(from, to, isAfter(e, across))
      end()
    },
  })
  const marked = (at: Spot, base?: string) =>
    classes(base, same(drop, at) && (drop!.after ? 'drop-after' : 'drop-before'), same(drag, at) && 'dragged') || undefined
  const nowhere = {
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!dragging.current) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      setDrop(null)
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null)
    },
  }
  return {
    dragging,
    end,
    nowhere,
    row: (at: S, base?: string, across = false) => ({ ...handle(at), ...target(at, across), className: marked(at, base) }),
    headed: (at: S) => ({ ...target(at), className: marked(at), head: handle(at) }),
  }
}

export function useDropInto(effect: (e: DragEvent<HTMLElement>) => 'move' | 'copy' = () => 'move') {
  const [into, setInto] = useState<string | null>(null)
  return (key: string, fits: (e: DragEvent<HTMLElement>) => boolean, onDrop: (e: DragEvent<HTMLElement>) => void) => ({
    className: into === key ? 'drop-into' : undefined,
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!fits(e)) return setInto(null)
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) e.dataTransfer.dropEffect = effect(e)
      if (into !== key) setInto(key)
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setInto((at) => (at === key ? null : at)),
    onDrop: (e: DragEvent<HTMLElement>) => {
      if (!fits(e)) return
      e.preventDefault()
      e.stopPropagation()
      setInto(null)
      onDrop(e)
    },
  })
}

export type OrderName = keyof SidebarOrder | 'accounts'

export type Named<N extends string> = Spot & { name: N }
export const spotIn = <N extends string>(name: N, among: string, key: string): Named<N> => ({ group: `${name} ${among}`, key, name })

export const useOrders = <N extends string>(keysOf: (name: N) => string[], onOrder: (name: N, keys: string[]) => void) =>
  useReorder<Named<N>>((from, to, after) => onOrder(from.name, moved(keysOf(from.name), from.key, to.key, after)))

export function inOrder<T>(items: T[], key: (item: T) => string, order: string[] = []): T[] {
  const at = (item: T) => {
    const i = order.indexOf(key(item))
    return i < 0 ? order.length : i
  }
  return [...items].sort((a, b) => at(a) - at(b))
}

const isAfter = (e: DragEvent<HTMLElement>, across = false) => {
  const box = e.currentTarget.getBoundingClientRect()
  return across ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2
}

export function moved<K extends string>(keys: K[], from: K, to: K, after: boolean): K[] {
  const rest = keys.filter((k) => k !== from)
  const at = rest.indexOf(to)
  if (at < 0) return keys
  return [...rest.slice(0, at + (after ? 1 : 0)), from, ...rest.slice(at + (after ? 1 : 0))]
}
