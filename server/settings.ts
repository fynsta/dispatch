import { readData, writeData } from './files.ts'
import { hookable } from './hookable.ts'
import { sectionOn, type SectionId } from './sections.ts'

const changing = hookable({ changed: (_changes: Record<string, unknown>) => {} })
export const onSettingsChanged = changing.onWrite

export const settings = () => readData('settings.json', {})
export function updateSettings(changes: Record<string, unknown>) {
  writeData('settings.json', { ...settings(), ...changes })
  changing.hooks.changed(changes)
}

export const isOn = (id: SectionId) => sectionOn(settings(), id)
