import { describe, expect, it } from 'vitest'
import { mail } from '../../../test/fake-backend'
import { FEEDS } from '../api'
import { pdfName, printDocument, type Printed } from './print'
import type { Message, Summary } from '../../../server/api/mail.js'

const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
const me = { name: 'Me', address: 'me@example.com' }

function body(fields: Partial<Message> = {}): Message {
  return { subject: 'Lunch?', from: anna, replyTo: [], to: [me], cc: [], date: '2026-10-01T09:00:00Z', references: [], html: null, text: '', attachments: [], unsubscribe: false, ...fields }
}
const printed = (message: Partial<Message>, summary: Partial<Summary> = {}, images = false): Printed => ({ summary: mail(summary), message: body(message), images })
/** The page as a document, to look at as the window that prints it would. */
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
/** The text of each message's mail, from inside its shadow root's template as written. */
const mailOf = (html: string) => [...html.matchAll(/<template shadowrootmode="open">([\s\S]*?)<\/template><\/div>/g)].map((m) => m[1])
const policyOf = (html: string) => parse(html).querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute('content')!

describe('the page to print', () => {
  it('has the subject, then each message with whom it is from and to, its date and its text', () => {
    const { html } = printDocument('Lunch?', [
      printed({ from: anna, to: [me, ben], cc: [{ address: 'carla@example.com' }], text: 'Do you have time?\nAt noon?' }),
      printed({ from: ben, to: [anna], date: '2026-10-02T12:30:00Z', text: 'Count me in' }),
    ])
    const doc = parse(html)
    expect(doc.querySelector('h1')!.textContent).toBe('Lunch?')
    expect(doc.title).toBe('Lunch?')
    const [first, second] = doc.querySelectorAll('.message')
    const lines = (m: Element) => [...m.querySelectorAll('header .line')].map((l) => l.textContent!.replace(/\s+/g, ' ').trim())
    const date = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    expect(lines(first)).toEqual([
      `From Anna Schmidt <anna@example.com>${date('2026-10-01T09:00:00Z')}`,
      'To Me <me@example.com>, Ben Okafor <ben@example.com>',
      'Cc carla@example.com',
    ])
    expect(first.querySelector('.plain')!.textContent).toBe('Do you have time?\nAt noon?')
    expect(lines(second)).toEqual([`From Ben Okafor <ben@example.com>${date('2026-10-02T12:30:00Z')}`, 'To Anna Schmidt <anna@example.com>'])
  })

  it('names a conversation without a subject', () => {
    expect(parse(printDocument('', [printed({ text: 'Hi' })]).html).querySelector('h1')!.textContent).toBe('(no subject)')
  })

  it('prints every message given, folded in the reader or not, and just one when given one', () => {
    const three = ['One', 'Two', 'Three'].map((text) => printed({ text }))
    const texts = (list: Printed[]) => [...parse(printDocument('Lunch?', list).html).querySelectorAll('.plain')].map((p) => p.textContent)
    expect(texts(three)).toEqual(['One', 'Two', 'Three'])
    expect(texts(three.slice(1, 2))).toEqual(['Two'])
  })

  it('escapes what people wrote, in names, subjects and plain text', () => {
    const { html } = printDocument('<b>Deal</b>', [printed({ from: { name: '<script>x</script>', address: 'a@x' }, text: '<img src=x onerror=alert(1)>' })])
    const doc = parse(html)
    expect(doc.querySelector('h1')!.textContent).toBe('<b>Deal</b>')
    expect(doc.querySelector('script, img')).toBeNull()
    expect(doc.querySelector('.plain')!.textContent).toBe('<img src=x onerror=alert(1)>')
  })

  it('lists attachments by name', () => {
    const attachments = [
      { index: 0, filename: 'q3 report.pdf', contentType: 'application/pdf', size: 120_000 },
      { index: 1, filename: 'photo.jpg', contentType: 'image/jpeg', size: 3_000_000 },
    ]
    const doc = parse(printDocument('Q3', [printed({ text: 'Here', attachments })]).html)
    expect(doc.querySelector('.files')!.textContent).toBe('Attachments q3 report.pdf, photo.jpg')
    expect(parse(printDocument('Q3', [printed({ text: 'Hi' })]).html).querySelector('.files')).toBeNull()
  })

  it('leaves out To and Cc for a feed’s item, and gives its link', () => {
    const item = printed({ from: { name: 'Blog', address: 'https://blog.example/feed' }, to: [], text: 'Post', link: 'https://blog.example/post' }, { accountId: FEEDS })
    const lines = [...parse(printDocument('Post', [item]).html).querySelectorAll('header .line')].map((l) => l.textContent!.split(' ')[0])
    expect(lines).toEqual(['From', 'Link'])
  })

  it('is light whatever the scheme, and runs no scripts', () => {
    const { html } = printDocument('Sale', [printed({ html: '<h1>Sale</h1><script>alert(1)</script>' })])
    expect(html).toContain('color-scheme: light')
    expect(html).not.toContain('color-scheme: dark')
    expect(policyOf(html)).toMatch(/^default-src 'none';/)
    expect(policyOf(html)).not.toMatch(/script-src/)
  })
})

describe('HTML mail on the page', () => {
  it('goes as it was sent into a shadow root of its own, where its styles stay', () => {
    const sent = '<html><head><style>p { color: red }</style></head><body><p>Sale</p></body></html>'
    const { html } = printDocument('Sale', [printed({ html: sent, text: 'Sale' })])
    const [own] = mailOf(html)
    expect(own).toContain('<style>p { color: red }</style>')
    expect(own).toContain('<p>Sale</p>')
    expect(parse(html).querySelector('.plain')).toBeNull()
  })

  it('cannot end its shadow root early', () => {
    const { html } = printDocument('Sale', [printed({ html: '<p>a</p></template><style>h1 { display: none }</style><template><p>b</p></template>' })])
    expect(html.match(/<\/template>/g)).toHaveLength(1)
    expect(mailOf(html)[0]).toContain('</x-template><style>h1 { display: none }</style><x-template><p>b</p></x-template>')
  })

  it('loads nothing from the web for mail whose images are off', () => {
    const sent = [
      '<img src="https://track.example/pixel.gif">',
      "<img srcset='//images.example/a.png 2x'>",
      '<td background="http://images.example/bg.png">',
      '<link rel="stylesheet" href="https://fonts.example/a.css">',
      '<img src="data:image/png;base64,AAAA">',
    ].join('')
    const { html, allowed } = printDocument('Sale', [printed({ html: sent })])
    expect(allowed).toEqual([])
    expect(policyOf(html)).toBe("default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:")
    const [own] = mailOf(html)
    expect(own).not.toMatch(/\s(src|srcset|background)=["']?(https?:)?\/\//)
    expect(own).not.toContain('<link')
    // What it carries itself still shows.
    expect(own).toContain('<img src="data:image/png;base64,AAAA">')
  })

  it('loads the images of mail whose images are shown, and only those', () => {
    const shown = printed({ html: '<img src="https://images.example/a.png?w=600&amp;h=400"><a href="https://shop.example/sale">Shop</a>' }, {}, true)
    const off = printed({ html: '<img src="https://images.example/b.png">' })
    const { html, allowed } = printDocument('Sale', [shown, off])
    expect(allowed).toEqual(['https://images.example/a.png?w=600&h=400', 'https://shop.example/sale'])
    expect(policyOf(html)).toContain('img-src data: blob: http: https:')
    const [first, second] = mailOf(html)
    expect(first).toContain('<img src="https://images.example/a.png?w=600&amp;h=400">')
    expect(second).toContain('data-blocked-src="https://images.example/b.png"')
  })

  it('never loads trackers, even of mail whose images are shown', () => {
    const shown = printed({ html: '<img src="https://images.example/a.png"><img src="https://u1.ct.sendgrid.net/wf/open?upn=a" width="1" height="1">' }, {}, true)
    const { html, allowed } = printDocument('Sale', [shown])
    expect(allowed).toEqual(['https://images.example/a.png'])
    expect(html).not.toContain('sendgrid')
  })
})

describe('the PDF’s name', () => {
  it('is the subject, without what file names cannot have', () => {
    expect(pdfName('Lunch?')).toBe('Lunch.pdf')
    expect(pdfName('Re: Q3 / Q4 numbers')).toBe('Re Q3 Q4 numbers.pdf')
    expect(pdfName('  ')).toBe('Message.pdf')
    expect(pdfName('x'.repeat(300))).toHaveLength(124)
  })
})
