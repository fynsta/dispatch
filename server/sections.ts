import type { Settings } from './api/settings.ts'

export type SectionId = 'mail' | 'calendar' | 'tasks' | 'people' | 'feeds'
export type Switched = Exclude<SectionId, 'mail'>

export const sectionOn = (settings: Pick<Settings, Switched>, id: SectionId): boolean => id === 'mail' || settings[id]
