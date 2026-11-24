import { watched } from './watched'

const first = watched(1)

export const setWeekStart = (day = 1) => first.set(day)

export const weekStart = first.get

export const useWeekStart = first.use
