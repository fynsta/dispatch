import type { Sizes } from '../../../server/api/settings.js'

export const SIZES: Record<keyof Sizes, [standard: number, min: number, max: number]> = {
  sidebar: [232, 180, 400],
  list: [380, 280, 640],
  listHeight: [320, 140, 900],
  person: [288, 240, 480],
  day: [288, 240, 480],
  event: [340, 280, 560],
  tasks: [420, 280, 640],
}
export const CALENDAR_WIDTH = 480
export const TASK_DETAIL_WIDTH = 320
export const READER_WIDTH = 640
export const READER_BESIDE_LIST = 520
export const READER_BELOW_LIST = 300
export const PEOPLE_LIST_WIDTH = 312
export const PERSON_HIDE = 160
export const SIDEBAR_HIDE = 120
export const DAY_HIDE = 160
export const LIST_HIDE = 160
export const LIST_HEIGHT_HIDE = 70
