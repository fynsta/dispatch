import type { Sizes } from '../../../server/api/settings.js'

export type PanelSize = { standard: number; min: number; max: number; hidesBelow?: number }

export const SIZES: Record<keyof Sizes, PanelSize> = {
  sidebar: { standard: 232, min: 180, max: 400, hidesBelow: 120 },
  list: { standard: 380, min: 280, max: 640, hidesBelow: 160 },
  listHeight: { standard: 320, min: 140, max: 900, hidesBelow: 70 },
  person: { standard: 288, min: 240, max: 480, hidesBelow: 160 },
  day: { standard: 288, min: 240, max: 480, hidesBelow: 160 },
  tasks: { standard: 420, min: 280, max: 640 },
}
export const TASK_DETAIL_WIDTH = 320
export const READER_WIDTH = 640
export const READER_BESIDE_LIST = 520
export const READER_BELOW_LIST = 300
export const PEOPLE_LIST_WIDTH = 312
