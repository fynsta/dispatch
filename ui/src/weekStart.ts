import { useSyncExternalStore } from 'react'

let first = 1
const listeners = new Set<() => void>()

/** Sets the day weeks start on (0 for Sunday, 1 for Monday, …) from Settings → Calendars; Monday unless set. */
export function setWeekStart(day = 1) {
  if (day === first) return
  first = day
  for (const listener of listeners) listener()
}

/** The day weeks start on. */
export const weekStart = () => first

/** The day weeks start on; re-renders the component when it changes. */
export const useWeekStart = () => useSyncExternalStore((listener) => (listeners.add(listener), () => listeners.delete(listener)), weekStart)
