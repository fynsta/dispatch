import { describe, expect, it } from 'vitest'
import { skeleton, nameKey } from './confusables.ts'
import { confusables, unicodeSource } from './data/confusable-data.js'

describe('Unicode confusables', () => {
  it('uses the standard NFD mapping sequence, preserving accents and punctuation', () => {
    expect(skeleton('paypal')).toBe(skeleton('pаypal')) // Cyrillic а, not Latin a.
    expect(skeleton('microsoft')).toBe(skeleton('rnicrosoft'))
    expect(skeleton('bücher')).toBe(skeleton('bu\u0308cher'))
    expect(skeleton('bücher')).not.toBe(skeleton('bucher'))
    expect(skeleton('pay-pal')).not.toBe(skeleton('paypal'))
  })

  it('handles names without changing the underlying identity comparison', () => {
    expect(nameKey('PayPaI')).toBe(nameKey('PayPal')) // A capital I in a displayed name.
    expect(nameKey('Р\u0430yPal')).toBe(nameKey('PayPal'))
    expect(nameKey('Microsoft')).toBe(nameKey('microsoft'))
    expect(nameKey('Ápple')).toBe(nameKey('Apple'))
    expect(nameKey('Pay\u200bPal')).toBe(nameKey('PayPal'))
  })

  it('ships versioned official data with the original license and source checksum', () => {
    expect(Object.keys(confusables).length).toBeGreaterThan(5000)
    expect(unicodeSource.version).toBe('18.0.0')
    expect(unicodeSource.license).toBe('Unicode-3.0')
    expect(unicodeSource.sha256).toMatch(/^[0-9a-f]{64}$/)
    for (const text of ['paypal', 'pаypal', 'microsoft', 'bücher']) expect(skeleton(skeleton(text))).toBe(skeleton(text))
  })
})
