import { DAY_MS } from '../text/dates.ts'

/* The span of events kept in the copy (copy.ts) and fetched from Microsoft (mscal.ts), which lists occurrences only within one. */

export const MONTH = 30 * DAY_MS

/** How far back events are kept. */
export const BEHIND = 6 * MONTH

/** How far ahead events are kept. */
export const AHEAD = 18 * MONTH
