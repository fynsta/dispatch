import * as v from 'valibot'
import { DEFAULT_SETTINGS, Settings } from './api/settings.ts'
import { readData, writeData } from './files.ts'
import { hookable } from './hookable.ts'
import { sectionOn, type SectionId } from './sections.ts'

const FILE = 'settings.json'
const NONE = {}

const changing = hookable({ changed: (_changes: Record<string, unknown>) => {} })
export const onSettingsChanged = changing.onWrite

const stored = (): Readonly<Record<string, unknown>> => readData(FILE, NONE)

let read: { from: object; settings: Settings } | undefined
export function settings(): Settings {
  const from = stored()
  if (read?.from !== from) read = { from, settings: v.parse(Settings, from) }
  return read.settings
}

export const storedSetting = <T>(key: string) => stored()[key] as T | undefined

export function updateSettings(changes: Record<string, unknown>) {
  writeData(FILE, apartFrom({ ...stored(), ...changes }, DEFAULT_SETTINGS) ?? {})
  changing.hooks.changed(changes)
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function apartFrom(value: unknown, standard: unknown): unknown {
  if (!isRecord(value) || !isRecord(standard)) return JSON.stringify(value) === JSON.stringify(standard) ? undefined : value
  const kept = Object.entries(value).flatMap(([key, field]) => {
    const apart = apartFrom(field, standard[key])
    return apart === undefined ? [] : [[key, apart]]
  })
  return kept.length ? Object.fromEntries(kept) : undefined
}

export const isOn = (id: SectionId) => sectionOn(settings(), id)
