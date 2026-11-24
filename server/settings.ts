import { readData, writeData } from './files.ts'
import { sectionOn, type SectionId } from './sections.ts'

export const settings = () => readData('settings.json', {})
export const updateSettings = (changes: Record<string, unknown>) => writeData('settings.json', { ...settings(), ...changes })

export const isOn = (id: SectionId) => sectionOn(settings(), id)
