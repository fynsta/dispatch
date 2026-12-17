import { describe, expect, it } from 'vitest'
import { foundPreview, preheaderOf, previewOf } from './preview.ts'

describe('previewOf', () => {
  it('takes the HTML’s hidden line over the text', () => {
    expect(previewOf('The Economist', '<div style="display:none">Also: Germany’s chancellor goes East</div>')).toBe('Also: Germany’s chancellor goes East')
    expect(previewOf('Plain words.', '<p>Plain words.</p>')).toBe('Plain words.')
  })

  it('reads what the HTML shows rather than the plain text beside it', () => {
    const html = '<html><head><title>Title</title></head><body><div><span><a href="https://example.com/x">New reasons preventing your pages from being indexed</a></span></div><p>Search&nbsp;Console   has found <b>pages</b></p></body></html>'
    expect(previewOf('From: Google Search Console\r\n\r\nSubject:\r\nNew reasons', html)).toBe('New reasons preventing your pages from being indexed Search Console has found pages')
  })

  it('skips the styles and invisible marks of HTML-only mail', () => {
    const html = `<html><body><style>${'.a { color: red; } '.repeat(500)}</style><p>Buchungsnr. 1‌688‌902</p><img src="x.gif"><p>Bitte antworten Sie nicht.</p></body></html>`
    expect(previewOf('', html)).toBe('Buchungsnr. 1688902 Bitte antworten Sie nicht.')
  })

  it('reads mail nested very deep', () => {
    const deep = `${'<blockquote>'.repeat(5000)}<p>Hello &amp; welcome</p>${'</blockquote>'.repeat(5000)}`
    expect(previewOf('', deep)).toBe('Hello & welcome')
    expect(previewOf('', `<div style="display:none">${deep}</div>`)).toBe('Hello & welcome')
  })

  it('leaves out the links, comments and heading marks of plain text', () => {
    expect(previewOf(' <https://example.com>= Welcome aboard! =\r\n\r\nGet started <https://app.example.com/>now.')).toBe('Welcome aboard! Get started now.')
    expect(previewOf('Your data\r\n\r\n<!--[if !mso]><!-->\r\n\r\nYou signed in. Write to <help@example.com>.')).toBe('Your data You signed in. Write to <help@example.com>.')
  })

  it('reads long text of marks never closed at once', () => {
    expect(previewOf(`= a${' \t'.repeat(100_000)}x`)).toBe('= a x')
    expect(previewOf('<!--'.repeat(50_000))).toHaveLength(240)
  })

  it('keeps the plain text for HTML without any', () => {
    expect(previewOf('Plain words.', '<img src="x.gif">')).toBe('Plain words.')
  })
})

describe('preheaderOf', () => {
  it('reads the hidden line that opens a newsletter', () => {
    const html = `<body><style>div.preheader { display: none !important; }</style>
      <div class="preheader" style="font-size: 1px; display: none !important;">Also: Germany&rsquo;s chancellor goes East</div>
      <div style="display:none;"><img src="https://example.com/open.gif" width="1" height="1" alt=""></div>
      <p>The World in Brief</p></body>`
    expect(preheaderOf(html)).toBe('Also: Germany’s chancellor goes East')
  })

  it('skips hidden pixels and the padding after the line', () => {
    const html = '<div style="display:none"><img src="x.gif"></div><span style="display: none;">Your receipt&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</span><p>Hi</p>'
    expect(preheaderOf(html)).toBe('Your receipt')
  })

  it('reads only the start of the HTML, where the line is', () => {
    const open = `<p style="display:none">${'x'.repeat(200)}`.repeat(5000)
    expect(preheaderOf(`${open}<div style="display:none">Too far</div>`)).toBe('')
  })

  it('is empty for mail without one', () => {
    expect(preheaderOf('<p>Hello</p><div style="display:block">Shown</div>')).toBe('')
    expect(preheaderOf('')).toBe('')
  })
})

describe('the preview of a forward', () => {
  it('leaves out the header, from its text or its HTML', () => {
    const text = '---------- Forwarded message ---------\nFrom: Anna <anna@example.org>\nDate: Tue, 28 Oct 2026\nTo: Lea <lea@example.org>\n\nThe hotel needs the count.'
    expect(previewOf(text, '', 'Fwd: Rooms')).toBe('The hotel needs the count.')
    expect(previewOf(`Can you take this one?\n\n${text}`)).toBe('Can you take this one?')
    const html = '<div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: <strong>Anna</strong> &lt;anna@example.org&gt;<br>Date: Tue, 28 Oct 2026<br>To: Lea<br></div><br><div>The hotel needs the count.</div></div>'
    expect(previewOf('', html, 'Fwd: Rooms')).toBe('The hotel needs the count.')
  })
})

describe('foundPreview', () => {
  const text = 'Guten Tag\n\nDanke für die Nachricht. Wir haben mit der Brandtner AG telefoniert. Wie besprochen sollte ab Dienstag alles wieder funktionieren.'

  const found = (snippet: string, subject = 'AW: Neuer Auftrag') => ({ from: { name: 'Kundendienst', address: 'service@example.com' }, subject, snippet })

  it('shows the passage where the words searched for are', () => {
    expect(foundPreview(found('Guten Tag Danke für die Nachricht.'), text, 'brandt')).toBe('…Danke für die Nachricht. Wir haben mit der Brandtner AG telefoniert. Wie besprochen sollte ab Dienstag alles wieder funktionieren.')
    expect(foundPreview(found('Guten Tag Danke für die Nachricht. Wir haben mit der Brandtner AG telefoniert.'), null, 'brandt')).toBe('…Danke für die Nachricht. Wir haben mit der Brandtner AG telefoniert.')
  })

  it('keeps the preview when the sender, subject or its start shows them, or nothing is searched for', () => {
    expect(foundPreview(found('Wir haben mit der Brandtner AG telefoniert.'), text, 'brandtner')).toBe('Wir haben mit der Brandtner AG telefoniert.')
    expect(foundPreview(found('Guten Tag', 'Brandtner AG'), text, 'brandtner')).toBe('Guten Tag')
    expect(foundPreview(found('Guten Tag'), text, 'kundendienst brandtner')).toBe('Guten Tag')
    expect(foundPreview(found('Guten Tag'), text, 'from:brandt')).toBe('Guten Tag')
  })
})
