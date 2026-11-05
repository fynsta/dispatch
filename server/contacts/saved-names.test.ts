import { afterEach, describe, expect, it } from 'vitest'
import { fromMail, keepSavedNames } from './saved-names.ts'

afterEach(() => keepSavedNames(new Map()))

describe('someone a mail header names', () => {
  it('goes by the name the user saved them under, whatever the header calls them', () => {
    keepSavedNames(new Map([['tom@example.org', { name: 'Tom Berger' }], ['ben@example.org', { name: '' }]]))
    expect(fromMail({ name: "'tom@example.org'", address: 'Tom@Example.org' })).toEqual({ name: 'Tom Berger', address: 'Tom@Example.org' })
    expect(fromMail({ address: 'tom@example.org' })).toEqual({ name: 'Tom Berger', address: 'tom@example.org' })
  })

  it('goes by the header’s name, tidied, when they are not saved or saved without a name', () => {
    keepSavedNames(new Map([['ben@example.org', { name: '' }]]))
    expect(fromMail({ name: 'Kim, Ben', address: 'ben@example.org' })).toEqual({ name: 'Ben Kim', address: 'ben@example.org' })
    expect(fromMail({ name: "An: 'Mila Krause'", address: 'mila@example.org' })).toEqual({ name: 'Mila Krause', address: 'mila@example.org' })
  })
})
