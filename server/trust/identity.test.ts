import { describe, expect, it } from 'vitest'
import { current, identityOf, scopeOf } from '../../scripts/identity-import.mjs'
import { catalogue, catalogueCurrent, matchesHost, represents, sameIdentity } from './identity.ts'
import { identitySource } from './data/identity-data.js'

const now = Date.parse('2026-10-25')
const claim = (value, rest = {}) => ({ id: 'Q1$test', rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value } }, ...rest })
describe('sourced identities', () => {
  it('keeps exact domains, revision and statement evidence without trusting siblings', () => {
    const e = identityOf({ id: 'Q1', lastrevid: 42, labels: { en: { value: 'Example Inc.' } }, claims: {
      P856: [claim('https://www.example.com/about')], P13337: [claim('example.de')],
    } }, '2026-10-25')
    expect(e.names).toContain('Example')
    expect(e.revision).toBe(42)
    expect(e.assertions.map((a) => a.host)).toEqual(['example.com', 'example.de'])
    expect(e.assertions[0]).toMatchObject({ property: 'P856', statement: 'Q1$test', rank: 'normal' })
  })
  it('rejects deprecated, ended, future and unknown-value assertions', () => {
    expect(current(claim('x', { rank: 'deprecated' }), '2026-10-25')).toBe(false)
    const times = (p, time) => ({ [p]: [{ datavalue: { value: { time: `+${time}T00:00:00Z` } } }] })
    expect(current(claim('x', { qualifiers: times('P582', '2020-01-01') }), '2026-10-25')).toBe(false)
    expect(current(claim('x', { qualifiers: times('P580', '2030-01-01') }), '2026-10-25')).toBe(false)
    expect(current({ mainsnak: { snaktype: 'somevalue' } }, '2026-10-25')).toBe(false)
  })
  it('does not turn public profiles into ownership of shared roots', () => {
    for (const url of ['https://www.gov.uk/government/organisations/hm-revenue-customs', 'https://github.io/', 'https://co.uk/', 'https://admin.ch/']) expect(scopeOf(url, true)).toBe(null)
    expect(scopeOf('https://one.github.io/profile', true)).toEqual({ host: 'one.github.io', subdomains: true })
    expect(scopeOf('https://estv.admin.ch/', true)).toEqual({ host: 'estv.admin.ch', subdomains: true })
    expect(scopeOf('https://example.com@evil.test/', true)).toBe(null)
  })
  it('replaces suffix and local-bank-prefix guesses with exact current assertions', () => {
    const ms = catalogue.find((e) => e.id === 'Q2283')
    expect(represents(ms, 'accountprotection.microsoft.com', now)).toBe(true)
    expect(represents(ms, 'office.co.uk', now)).toBe(false)
    expect(represents(ms, 'microsoft.test', now)).toBe(false)
    expect(sameIdentity('db.com', 'bahn.de', now)).toBe(false)
    expect(sameIdentity('google.com', 'youtube.com', now)).toBe(false)
    expect(sameIdentity('google.com', 'google.de', now)).toBe(true)
    expect(catalogueCurrent(Date.parse('2027-10-25'))).toBe(false)
    expect(matchesHost({ host: 'microsoft.com', subdomains: true, observed: '2026-10-25' }, 'mail.microsoft.com.evil.com', now)).toBe(false)
    expect(matchesHost({ host: 'microsoft.com', subdomains: true, observed: '2020-01-01' }, 'microsoft.com', now)).toBe(false)
  })
  it('carries source revisions, references and independent license metadata', () => {
    expect(catalogue.length).toBeGreaterThan(100)
    expect(catalogue.every((e) => e.revision > 0)).toBe(true)
    expect(catalogue.some((e) => e.assertions.some((a) => a.references?.length))).toBe(true)
    expect(identitySource.license).toBe('CC0-1.0')
    for (const s of identitySource.sources) expect(s.sha256).toMatch(/^[a-f0-9]{64}$/)
  })
})
