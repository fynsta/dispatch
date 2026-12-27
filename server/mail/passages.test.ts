import { describe, expect, it } from 'vitest'
import { passageInMessage } from './passages.ts'

describe('passageInMessage', () => {
  const text = 'Guten Tag\n\nDanke für die Nachricht. Wir haben mit der Brandtner AG telefoniert. Wie besprochen sollte ab Dienstag alles wieder funktionieren.'

  const found = (snippet: string, subject = 'AW: Neuer Auftrag') => ({ from: { name: 'Kundendienst', address: 'service@example.com' }, subject, snippet })

  it('shows the passage where the words searched for are', () => {
    expect(passageInMessage(found('Guten Tag Danke für die Nachricht.'), text, 'brandt')).toBe('…Danke für die Nachricht. Wir haben mit der Brandtner AG telefoniert. Wie besprochen sollte ab Dienstag alles wieder funktionieren.')
    expect(passageInMessage(found('Guten Tag Danke für die Nachricht. Wir haben mit der Brandtner AG telefoniert.'), null, 'brandt')).toBe('…Danke für die Nachricht. Wir haben mit der Brandtner AG telefoniert.')
  })

  it('keeps the preview when the sender, subject or its start shows them, or nothing is searched for', () => {
    expect(passageInMessage(found('Wir haben mit der Brandtner AG telefoniert.'), text, 'brandtner')).toBe('Wir haben mit der Brandtner AG telefoniert.')
    expect(passageInMessage(found('Guten Tag', 'Brandtner AG'), text, 'brandtner')).toBe('Guten Tag')
    expect(passageInMessage(found('Guten Tag'), text, 'kundendienst brandtner')).toBe('Guten Tag')
    expect(passageInMessage(found('Guten Tag'), text, 'from:brandt')).toBe('Guten Tag')
  })
})
