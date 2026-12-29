import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { dataOf, listExtensions, saveData, scriptOf } from './extensions.ts'
import { updateSettings } from '../settings.ts'
import { setLanguage } from '../text/words.ts'
import { userData } from '../../test/platform.ts'

const own = join(userData, 'extensions')

function addOwn(id: string, manifest: object, script = true) {
  mkdirSync(join(own, id), { recursive: true })
  writeFileSync(join(own, id, 'manifest.json'), JSON.stringify(manifest))
  if (script) writeFileSync(join(own, id, 'main.js'), 'export default () => {}')
}

afterEach(() => (setLanguage('en'), rmSync(own, { recursive: true, force: true }), updateSettings({ extensions: [] })))

describe('extensions', () => {
  it('lists the ones Dispatch comes with, off until turned on', () => {
    expect(listExtensions()).toContainEqual(expect.objectContaining({ id: 'cleanup', bundled: true, on: false }))
    updateSettings({ extensions: ['cleanup'] })
    expect(listExtensions()).toContainEqual(expect.objectContaining({ id: 'cleanup', on: true }))
  })

  it('names them in the user’s language', () => {
    addOwn('mine', { id: 'mine', name: 'Mine', description: 'Sorts', de: { name: 'Meine' } })
    const mine = () => listExtensions().find((e) => e.id === 'mine')
    expect(mine()).toMatchObject({ name: 'Mine', description: 'Sorts' })
    setLanguage('de')
    expect(mine()).toMatchObject({ name: 'Meine', description: 'Sorts' })
  })

  it('lets one of the user’s take the place of Dispatch’s with the same ID', () => {
    addOwn('cleanup', { id: 'cleanup', name: 'My cleanup' })
    expect(listExtensions().filter((e) => e.id === 'cleanup')).toEqual([expect.objectContaining({ name: 'My cleanup', bundled: false })])
  })

  it('skips folders whose manifest names another ID', () => {
    addOwn('one', { id: 'other', name: 'One' })
    addOwn('two', { id: 'two', name: 'Two' }, false)
    expect(listExtensions().map((e) => e.id)).not.toContain('other')
    expect(listExtensions().map((e) => e.id)).not.toContain('two')
  })

  it('serves a script only while its extension is on', () => {
    addOwn('mine', { id: 'mine', name: 'Mine' })
    expect(scriptOf('mine')).toBeNull()
    updateSettings({ extensions: ['mine'] })
    expect(scriptOf('mine')).toBe(join(own, 'mine', 'main.js'))
    expect(scriptOf('../mine')).toBeNull()
  })

  it('keeps each extension’s data apart', () => {
    saveData('a', { until: '2026-11-01' })
    saveData('b', [1])
    expect(dataOf('a')).toEqual({ until: '2026-11-01' })
    expect(dataOf('b')).toEqual([1])
    expect(dataOf('c')).toBeNull()
  })
})
