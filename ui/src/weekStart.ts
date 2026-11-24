import { watched } from './watched'

const first = watched(1)

/** Sets the day weeks start on (0 for Sunday, 1 for Monday, …) from Settings → Calendars; Monday unless set. */
export const setWeekStart = (day = 1) => first.set(day)

/** The day weeks start on. */
export const weekStart = first.get

/** The day weeks start on; re-renders the component when it changes. */
export const useWeekStart = first.use
