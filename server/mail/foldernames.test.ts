import { describe, expect, it } from 'vitest'
import { holdsFolders } from './foldernames.ts'

describe('holdsFolders', () => {
  it('lets folders into one without a role, and into the inbox where folders are not labels', () => {
    expect(holdsFolders({ kind: 'password' }, { role: null })).toBe(true)
    expect(holdsFolders({ kind: 'password' }, { role: 'inbox' })).toBe(true)
    expect(holdsFolders({ kind: 'microsoft' }, { role: 'inbox' })).toBe(true)
    expect(holdsFolders({ kind: 'google' }, { role: 'inbox' })).toBe(false)
    expect(holdsFolders({ kind: 'google' }, {})).toBe(true)
    expect(holdsFolders({ kind: 'password' }, { role: 'trash' })).toBe(false)
  })
})
