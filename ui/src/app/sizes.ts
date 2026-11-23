
import type { Sizes } from '../../../server/api/settings.js'

/** Per panel: default, minimum and maximum width (height for listHeight) in pixels. */
export const SIZES: Record<keyof Sizes, [standard: number, min: number, max: number]> = {
  sidebar: [232, 180, 400],
  list: [380, 280, 640],
  listHeight: [320, 140, 900],
  person: [288, 240, 480],
  day: [288, 240, 480],
  event: [340, 280, 560],
  tasks: [420, 280, 640],
}
// Minimum width the calendar keeps beside an open event.
export const CALENDAR_WIDTH = 480
// Minimum width a task's detail keeps beside the Tasks list.
export const TASK_DETAIL_WIDTH = 320
// Minimum conversation width next to the person panel or day, next to the list, and minimum height below the list.
// With less room the panel overlays the conversation and mail opens in the list's place.
export const READER_WIDTH = 640
export const READER_BESIDE_LIST = 520
export const READER_BELOW_LIST = 300
// Minimum width People's list keeps beside the person panel.
export const PEOPLE_LIST_WIDTH = 312
// Dragging the person panel to this width or narrower hides it (like I); dragging back before release keeps it.
export const PERSON_HIDE = 160
// Dragging the sidebar this narrow hides it (like ⌃⌘S), leaving the rail; the day closes at DAY_HIDE.
export const SIDEBAR_HIDE = 120
export const DAY_HIDE = 160
// Dragging the list beside an open conversation this narrow (or low) hides it, like turning the reading pane off.
export const LIST_HIDE = 160
export const LIST_HEIGHT_HIDE = 70
