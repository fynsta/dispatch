import { useRef, useState, type DragEvent, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react'

/*
 * Orders the user drags things into, such as accounts and folders in the sidebar and sections in the rail: kept as a
 * list of keys.
 */

/** Something dragged into another place among its siblings, those of the same `group`. */
export type Spot = { group: string; key: string }

/** Where ⌥ and an arrow move a spot among its siblings: ← and → for a row of tabs. */
const STEPS: Record<string, number> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }

const same = (a: Spot | null, b: Spot) => a?.group === b.group && a.key === b.key

/**
 * Dragging things among their siblings, or moving the one focused with ⌥↑ and ⌥↓: `row` makes an element do so and lets
 * a sibling be dropped before or after it (`across` for a row of tabs), with the drop line and the dragged look; `headed`
 * does the same for a group dragged by its head; `nowhere`, on what holds them, says a drop anywhere else does nothing.
 * `onMove` is told the spot dropped, where, and whether after it.
 */
export function useReorder<S extends Spot>(onMove: (from: S, to: S, after: boolean) => void) {
  // Rendered from state but read from the ref: drag events can arrive before the next render.
  const dragging = useRef<S | null>(null)
  const [drag, setDrag] = useState<S | null>(null)
  const [drop, setDrop] = useState<(Spot & { after: boolean }) | null>(null)
  const end = () => {
    dragging.current = null
    setDrag(null)
    setDrop(null)
  }
  // The spots this render shows, by group, in order: where ⌥↑ and ⌥↓ find the one beside.
  const shown = new Map<string, S[]>()
  const clicked = useRef<EventTarget | null>(null)
  const handle = (what: S) => {
    shown.set(what.group, [...(shown.get(what.group) ?? []), what])
    return {
      draggable: true,
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        const by = e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && STEPS[e.key]
        // A row clicked keeps the focus, and ⌥↑ there means what it does in the section, such as moving a task.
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
    [base, same(drop, at) && (drop!.after ? 'drop-after' : 'drop-before'), same(drag, at) && 'dragged'].filter(Boolean).join(' ') || undefined
  // Over anything it can't be dropped among, the drop line goes and the pointer shows "not allowed", so a drop there isn't taken for a move.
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

/** A spot kept in the order called `name`, dropped only beside those `among` the same (an account, a folder). */
export type Named<N extends string> = Spot & { name: N }
export const spotIn = <N extends string>(name: N, among: string, key: string): Named<N> => ({ group: `${name} ${among}`, key, name })

/** Dragging spots made with `spotIn`: the keys of the order dropped in, which `keysOf` lists, are saved with `onOrder`. */
export const useOrders = <N extends string>(keysOf: (name: N) => string[], onOrder: (name: N, keys: string[]) => void) =>
  useReorder<Named<N>>((from, to, after) => onOrder(from.name, moved(keysOf(from.name), from.key, to.key, after)))

/** Sorts `items` by their position in the saved `order`; items not in it keep their relative order at the end. */
export function inOrder<T>(items: T[], key: (item: T) => string, order: string[] = []): T[] {
  const at = (item: T) => {
    const i = order.indexOf(key(item))
    return i < 0 ? order.length : i
  }
  return [...items].sort((a, b) => at(a) - at(b))
}

/** Whether a drag over a row is in its lower half (or, `across` a row of tabs, its right half), which puts the dragged item after it. */
const isAfter = (e: DragEvent<HTMLElement>, across = false) => {
  const box = e.currentTarget.getBoundingClientRect()
  return across ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2
}

/** `keys` with `from` moved to just before (or, with `after`, just after) `to`. */
export function moved<K extends string>(keys: K[], from: K, to: K, after: boolean): K[] {
  const rest = keys.filter((k) => k !== from)
  const at = rest.indexOf(to)
  if (at < 0) return keys
  return [...rest.slice(0, at + (after ? 1 : 0)), from, ...rest.slice(at + (after ? 1 : 0))]
}
