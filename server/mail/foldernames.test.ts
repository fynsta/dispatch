import { describe, expect, it } from 'vitest'
import { holdsFolders, roleByName } from './foldernames.ts'

describe('holdsFolders', () => {
  it('lets folders into one without a role, but not into Gmail’s inbox or a trash', () => {
    expect(holdsFolders({ kind: 'password' }, { role: null })).toBe(true)
    expect(holdsFolders({ kind: 'password' }, { role: 'inbox' })).toBe(true)
    expect(holdsFolders({ kind: 'microsoft' }, { role: 'inbox' })).toBe(true)
    expect(holdsFolders({ kind: 'google' }, { role: 'inbox' })).toBe(false)
    expect(holdsFolders({ kind: 'google' }, {})).toBe(true)
    expect(holdsFolders({ kind: 'password' }, { role: 'trash' })).toBe(false)
  })
})

describe('roleByName', () => {
  it('reads a role from an English or German name, Exchange’s or another host’s', () => {
    expect(['Sent', 'gesendete elemente', 'Papierkorb', 'Junk-E-Mail', 'Archiv', 'Entwürfe'].map(roleByName)).toEqual(['sent', 'sent', 'trash', 'spam', 'archive', 'drafts'])
    expect(roleByName('Projects')).toBeNull()
  })
})
