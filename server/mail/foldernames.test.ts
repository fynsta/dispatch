import { describe, expect, it } from 'vitest'
import { filtersMoveInto, holdsFolders, roleByName } from './foldernames.ts'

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

describe('filtersMoveInto', () => {
  it('offers only folders of your own that take mail', () => {
    expect(filtersMoveInto({ role: null })).toBe(true)
    for (const role of ['inbox', 'archive', 'trash', 'spam', 'sent', 'drafts', 'snoozed', 'starred', 'all', 'important']) expect(filtersMoveInto({ role })).toBe(false)
    expect(filtersMoveInto({ role: null, shared: { role: 'trash' }, rights: 'lrsi' })).toBe(false)
    expect(filtersMoveInto({ role: null, shared: {}, rights: 'lr' })).toBe(false)
    expect(filtersMoveInto({ role: null, shared: {}, rights: 'lrsi' })).toBe(true)
  })
})

describe('roleByName', () => {
  it('reads a role from an English or German name, Exchange’s or another host’s', () => {
    expect(['Sent', 'gesendete elemente', 'Papierkorb', 'Junk-E-Mail', 'Archiv', 'Entwürfe'].map(roleByName)).toEqual(['sent', 'sent', 'trash', 'spam', 'archive', 'drafts'])
    expect(roleByName('Projects')).toBeNull()
  })
})
