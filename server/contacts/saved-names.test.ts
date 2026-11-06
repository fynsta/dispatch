import { afterEach, describe, expect, it, vi } from 'vitest'
import { fromMail, keepSavedNames, onSavedNamesChanged } from './saved-names.ts'

afterEach(() => (onSavedNamesChanged(() => {}), keepSavedNames(new Map())))

describe('someone a mail header names', () => {
  it('goes by the name the user saved them under, whatever the header calls them', () => {
    keepSavedNames(new Map([['tom@example.org', { name: 'Tom Berger' }], ['ben@example.org', { name: '' }]]))
    expect(fromMail({ name: "'tom@example.org'", address: 'Tom@Example.org' })).toEqual({ name: 'Tom Berger', address: 'Tom@Example.org' })
    expect(fromMail({ address: 'tom@example.org' })).toEqual({ name: 'Tom Berger', address: 'tom@example.org' })
  })

  it('goes by the saved name and the label of the address they write from', () => {
    keepSavedNames(new Map([['buchhaltung@prestige.de', { name: 'Prestige', labels: { 'buchhaltung@prestige.de': 'Buchhaltung' } }], ['info@prestige.de', { name: 'Prestige', labels: { 'buchhaltung@prestige.de': 'Buchhaltung' } }]]))
    expect(fromMail({ name: 'Prestige GmbH', address: 'buchhaltung@prestige.de' }).name).toBe('Prestige - Buchhaltung')
    expect(fromMail({ name: 'Prestige GmbH', address: 'info@prestige.de' }).name).toBe('Prestige')
  })

  it('says when the names change, so mail shown already can be named again, and not when a read finds the same', () => {
    const renamed = vi.fn()
    onSavedNamesChanged(renamed)
    keepSavedNames(new Map([['tom@example.org', { name: 'Tom Berger' }]]))
    keepSavedNames(new Map([['tom@example.org', { name: 'Tom Berger' }]]))
    expect(renamed).toHaveBeenCalledTimes(1)
    keepSavedNames(new Map([['tom@example.org', { name: 'Tom Berger', labels: { 'tom@example.org': 'Büro' } }]]))
    expect(renamed).toHaveBeenCalledTimes(2)
  })

  it('goes by the header’s name, tidied, when they are not saved or saved without a name', () => {
    keepSavedNames(new Map([['ben@example.org', { name: '' }]]))
    expect(fromMail({ name: 'Kim, Ben', address: 'ben@example.org' })).toEqual({ name: 'Ben Kim', address: 'ben@example.org' })
    expect(fromMail({ name: "An: 'Mila Krause'", address: 'mila@example.org' })).toEqual({ name: 'Mila Krause', address: 'mila@example.org' })
  })
})
