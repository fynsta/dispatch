import type { Settings } from './api/settings.js'

export type SectionId = 'mail' | 'calendar' | 'tasks' | 'people' | 'feeds'

const STARTS_ON = { calendar: true, tasks: true, people: true, feeds: false }

export type Switched = keyof typeof STARTS_ON
export const SWITCHED = Object.keys(STARTS_ON) as Switched[]

export const sectionOn = (settings: Settings, id: SectionId): boolean => id === 'mail' || (settings[id] ?? STARTS_ON[id])
