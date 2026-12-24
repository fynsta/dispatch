import { watched } from './watched'
import { DEFAULT_SETTINGS } from '../../server/api/settings.ts'

const hour = watched(DEFAULT_SETTINGS.morning)

export const setMorning = hour.set

export const morning = hour.get
