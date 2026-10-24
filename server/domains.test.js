import { describe, expect, it } from 'vitest'
import { labelOf, related, siteOf } from './domains.js'
import { popularDomains, relatedSites, sources, topCount } from './domain-data.js'

describe('sites and declared relationships', () => {
  it('normalizes case, trailing dots and Unicode, respecting private suffixes', () => {
    expect(siteOf('MAIL.Example.CO.UK.')).toBe('example.co.uk')
    expect(siteOf('mail.bücher.de')).toBe('xn--bcher-kva.de')
    expect(siteOf('mail.alice.blogspot.com')).toBe('alice.blogspot.com')
    expect(labelOf('mail.alice.blogspot.com')).toBe('alice')
    expect(siteOf('')).toBe('')
  })

  it('recognizes declared country variants and service sites, including their subdomains', () => {
    expect(related('mail.mercadolibre.com', 'alerts.mercadolivre.com.br')).toBe(true)
    expect(related('zoom.us', 'zoom.com')).toBe(true)
    expect(related('example.org', 'mail.example.org')).toBe(true)
  })

  it('does not extend a relationship to unrelated suffixes, tenants or unlisted namesakes', () => {
    expect(related('mercadolibre.com', 'mercadopago.example')).toBe(false)
    expect(related('mercadolibre.com', 'mercadopago.com.attacker.net')).toBe(false)
    expect(related('alice.blogspot.com', 'bob.blogspot.com')).toBe(false)
    expect(related('', '')).toBe(false)
  })

  it('ships a substantial, normalized snapshot with reproducible source provenance', () => {
    expect(popularDomains.length).toBeGreaterThan(8000)
    expect(topCount).toBeGreaterThan(500)
    expect(topCount).toBeLessThan(popularDomains.length)
    expect(relatedSites.length).toBeGreaterThan(50)
    expect(new Set(popularDomains).size).toBe(popularDomains.length)
    expect(popularDomains.every((d) => siteOf(d) === d)).toBe(true)
    expect(popularDomains).not.toContain('github.io')
    expect(popularDomains).not.toContain('co.com')
    const members = relatedSites.flat()
    expect(members.every((d) => siteOf(d) === d)).toBe(true)
    expect(new Set(members).size).toBe(members.length)
    for (const source of Object.values(sources)) {
      expect(source.url).toMatch(/githubusercontent\.com\/[^/]+\/[^/]+\/[a-f0-9]{40}\//)
      expect(source.sha256).toMatch(/^[a-f0-9]{64}$/)
    }
  })
})
