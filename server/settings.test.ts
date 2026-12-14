import { afterEach, describe, expect, it } from 'vitest'
import { resetData } from '../test/platform.ts'
import { DEFAULT_SETTINGS } from './api/settings.ts'
import { readData } from './files.ts'
import { settings, storedSetting, updateSettings } from './settings.ts'

afterEach(() => resetData())

const stored = () => readData('settings.json', {})

describe('settings', () => {
  it('read as their defaults until set', () => {
    expect(settings()).toEqual(DEFAULT_SETTINGS)
    updateSettings({ undoSend: 10 })
    expect(settings()).toEqual({ ...DEFAULT_SETTINGS, undoSend: 10 })
  })

  it('keep only what differs from the defaults', () => {
    updateSettings({ undoSend: 10, appearance: { ...DEFAULT_SETTINGS.appearance, theme: 'dark' }, notifications: { ...DEFAULT_SETTINGS.notifications, tasksAt: null }, snippets: [] })
    expect(stored()).toEqual({ undoSend: 10, appearance: { theme: 'dark' }, notifications: { tasksAt: null } })
    updateSettings({ undoSend: 5, appearance: DEFAULT_SETTINGS.appearance })
    expect(stored()).toEqual({ notifications: { tasksAt: null } })
  })

  it('keep what lies outside them', () => {
    updateSettings({ server: { url: 'https://dispatch.example' }, notDuplicates: [] })
    expect(storedSetting('server')).toEqual({ url: 'https://dispatch.example' })
    expect(storedSetting('notDuplicates')).toEqual([])
    expect(settings()).toEqual(DEFAULT_SETTINGS)
  })
})
