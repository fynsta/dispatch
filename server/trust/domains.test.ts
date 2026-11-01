import { describe, expect, it } from 'vitest'
import { labelOf, related, siteOf } from './domains.ts'
import { popularDomains, sources, topCount } from './data/domain-data.js'

describe('sites and declared relationships', () => {
  it('normalizes case, trailing dots and Unicode, respecting private suffixes', () => {
    expect(siteOf('MAIL.Example.CO.UK.')).toBe('example.co.uk')
    expect(siteOf('mail.bücher.de')).toBe('xn--bcher-kva.de')
    expect(siteOf('mail.alice.blogspot.com')).toBe('alice.blogspot.com')
    expect(labelOf('mail.alice.blogspot.com')).toBe('alice')
    expect(siteOf('')).toBe('')
  })

  it('recognizes declared country variants and service sites, including their subdomains', () => {
    expect(related('mail.google.com', 'alerts.google.de')).toBe(true)
    expect(related('mercadolibre.com', 'mercadopago.com')).toBe(false)
    expect(related('zoom.us', 'zoom.com')).toBe(false)
    expect(related('example.org', 'mail.example.org')).toBe(true)
  })

  it('does not extend a relationship to unrelated suffixes, tenants or unlisted namesakes', () => {
    expect(related('mercadolibre.com', 'mercadopago.example')).toBe(false)
    expect(related('mercadolibre.com', 'mercadopago.com.attacker.net')).toBe(false)
    expect(related('alice.blogspot.com', 'bob.blogspot.com')).toBe(false)
    expect(related('', '')).toBe(false)
    expect(related('estv.admin.ch', 'bag.admin.ch')).toBe(false)
    expect(related('estv.admin.ch', 'mail.estv.admin.ch')).toBe(true)
    expect(related('admin.ch', 'bag.admin.ch')).toBe(false)
  })

  it('ships a substantial, normalized snapshot with reproducible source provenance', () => {
    expect(popularDomains.length).toBeGreaterThan(8000)
    expect(topCount).toBeGreaterThan(500)
    expect(topCount).toBeLessThan(popularDomains.length)
    expect(new Set(popularDomains).size).toBe(popularDomains.length)
    expect(popularDomains.every((d) => siteOf(d) === d)).toBe(true)
    expect(popularDomains).not.toContain('github.io')
    expect(popularDomains).not.toContain('co.com')
    for (const source of Object.values(sources)) {
      expect(source.url).toBe('https://downloads.majestic.com/majestic_million.csv')
      expect(source.license).toBe('CC-BY-3.0')
      expect(source.sha256).toMatch(/^[a-f0-9]{64}$/)
    }
  })
})
