import { expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { compileOwnership } from '../../scripts/import-ownership.mjs'
import { readOwnership } from './ownership.ts'
import { sameIdentity } from './identity.ts'

it('makes a domain its reported owner’s, either way round', () => {
  const raw = JSON.stringify({ Microsoft: { properties: ['northwind-traders.com'] } })
  const data = compileOwnership(raw, { Q2283: 'Microsoft' }, { permission: 'licensed', revision: 'a'.repeat(40), observed: new Date().toISOString().slice(0, 10) })
  const directory = mkdtempSync(join(tmpdir(), 'dispatch-ownership-')), file = join(directory, 'ownership.json')
  try {
    writeFileSync(file, JSON.stringify(data))
    const now = Date.parse('2026-10-25')
    expect(sameIdentity('microsoft.com', 'northwind-traders.com', now)).toBe(false)
    vi.stubEnv('DISPATCH_OWNERSHIP_FILE', file)
    expect(sameIdentity('microsoft.com', 'mail.northwind-traders.com', now)).toBe(true)
    expect(sameIdentity('northwind-traders.com', 'microsoft.com', now)).toBe(true)
    expect(sameIdentity('northwind-traders.com', 'google.com', now)).toBe(false)
  } finally {
    vi.unstubAllEnvs()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('requires explicit rights and a reviewed entity mapping', () => {
  const raw = JSON.stringify({ 'Example Inc.': { properties: ['example.com', 'example.de', 'github.io', 'co.uk'] } })
  expect(() => compileOwnership(raw, { Q1: 'Example Inc.' }, {})).toThrow(/rights/)
  const data = compileOwnership(raw, { Q1: 'Example Inc.' }, { permission: 'licensed', revision: 'a'.repeat(40), observed: '2026-10-25' })
  expect(data.entities[0].domains).toEqual(['example.com', 'example.de'])
  expect(data.source).toMatchObject({ license: 'CC-BY-NC-SA-4.0', permission: 'licensed', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) })
  const directory = mkdtempSync(join(tmpdir(), 'dispatch-ownership-')), file = join(directory, 'ownership.json')
  try {
    writeFileSync(file, JSON.stringify(data))
    expect(readOwnership(file, Date.parse('2026-10-25')).assertions.get('Q1')).toHaveLength(2)
    expect(readOwnership(file, Date.parse('2027-10-25'))).toBe(null)
    data.entities[0].domains.push('github.io')
    writeFileSync(file, JSON.stringify(data))
    expect(readOwnership(file, Date.parse('2026-10-25'))).toBe(null)
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
