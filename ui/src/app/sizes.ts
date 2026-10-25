import type { Sizes } from '../api'

// The panels' sizes, which App measures the window by and lays it out with.

/** Each panel's standard size, and the least and most it can be dragged to, in pixels. */
export const SIZES: Record<keyof Sizes, [standard: number, min: number, max: number]> = {
  sidebar: [232, 180, 400],
  list: [380, 280, 640],
  listHeight: [320, 140, 900],
  person: [288, 240, 480],
  day: [288, 240, 480],
  event: [340, 280, 560],
  tasks: [420, 280, 640],
}
// The least the calendar keeps beside an event opened in it.
export const CALENDAR_WIDTH = 480
// The least a task's detail keeps beside the list in Tasks.
export const TASK_DETAIL_WIDTH = 320
// The narrowest a conversation gets with the person panel or the day beside it, and with the list on its left; the
// lowest it gets under the list. With less room, the panel shows over it, and mail opens in the list's place.
export const READER_WIDTH = 640
export const READER_BESIDE_LIST = 520
export const READER_BELOW_LIST = 300
// The sidebar as icons only, which it snaps to when dragged narrower than SIDEBAR_SNAP; between the two, no size reads well.
export const SIDEBAR_RAIL = 60
export const SIDEBAR_SNAP = 130
// The person panel dragged this much narrower than it goes hides, as with I; dragged back before letting go, it stays.
export const PERSON_HIDE = 160
// The sidebar dragged this close to the window's edge hides, past its icons; the day this narrow closes.
export const SIDEBAR_HIDE = 40
export const DAY_HIDE = 160
// The list beside an open conversation dragged this narrow (or low) gives it its place, as with the reading pane off.
export const LIST_HIDE = 160
export const LIST_HEIGHT_HIDE = 70
/** At least `min`, at most `max`. */
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
