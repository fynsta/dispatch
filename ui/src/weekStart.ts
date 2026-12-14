import { watched } from './watched'
import { DEFAULT_SETTINGS } from '../../server/api/settings.ts'

const first = watched(DEFAULT_SETTINGS.weekStart)

export const setWeekStart = first.set

export const weekStart = first.get

export const useWeekStart = first.use
