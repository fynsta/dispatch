import type { Settings } from './api/settings.js'

export type SectionId = 'mail' | 'calendar' | 'tasks' | 'people' | 'feeds'

/** Whether each section is on before Settings → Sections switches it. Feeds fetch from sites on the web, so they wait to be asked for. */
const STARTS_ON = { calendar: true, tasks: true, people: true, feeds: false }

/** The sections Settings → Sections switches on and off; Mail is always on. */
export type Switched = keyof typeof STARTS_ON
export const SWITCHED = Object.keys(STARTS_ON) as Switched[]

/** Whether a section is on. A section's switch is the setting of its name. */
export const sectionOn = (settings: Settings, id: SectionId): boolean => id === 'mail' || (settings[id] ?? STARTS_ON[id])
