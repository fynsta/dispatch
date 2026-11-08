import type { DragEvent } from 'react'

/*
 * Orders the user drags things into, such as accounts and folders in the sidebar and sections in the rail: kept as a
 * list of keys.
 */

/** Sorts `items` by their position in the saved `order`; items not in it keep their relative order at the end. */
export function inOrder<T>(items: T[], key: (item: T) => string, order: string[] = []): T[] {
  const at = (item: T) => {
    const i = order.indexOf(key(item))
    return i < 0 ? order.length : i
  }
  return [...items].sort((a, b) => at(a) - at(b))
}

/** Whether a drag over a row is in its lower half, which puts the dragged item after it. */
export const isAfter = (e: DragEvent<HTMLElement>) => {
  const box = e.currentTarget.getBoundingClientRect()
  return e.clientY > box.top + box.height / 2
}

/** `keys` with `from` moved to just before (or, with `after`, just after) `to`. */
export function moved<K extends string>(keys: K[], from: K, to: K, after: boolean): K[] {
  const rest = keys.filter((k) => k !== from)
  const at = rest.indexOf(to)
  if (at < 0) return keys
  return [...rest.slice(0, at + (after ? 1 : 0)), from, ...rest.slice(at + (after ? 1 : 0))]
}
