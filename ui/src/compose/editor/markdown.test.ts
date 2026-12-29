import { describe, expect, it } from 'vitest'
import { markdownToHtml } from '../../../../server/text/markdownToHtml.ts'
import { withLinesAsParagraphs } from './pasting'
import { parseMarkdown, sliceOfMarkdown } from './parseMarkdown'
import { parser, schema } from './schema'
import { plainAsMarkdown, serialize } from './serialize'
import { toOffset, toPosition } from './anchors'

const { doc, paragraph: p, bullet_list, ordered_list, list_item, blockquote, heading, image } = schema.nodes
const { strong, em, link, code, strike } = schema.marks
const t = (text: string, ...marks: ReturnType<typeof strong.create>[]) => schema.text(text, marks)
const md = (d: ReturnType<typeof doc.create>) => serialize(d).markdown

describe('Markdown read and written back', () => {
  it.each([
    'Hi Anna,\n\nthanks for the files.\n\n-- \nFynn',
    '**bold**, *italic* and _italic_, ~~struck~~, `code`',
    'A [link](https://example.com/a) and https://example.com/bare.',
    '- one\n- two\n  more of two\n  - nested\n- three',
    '3. third\n4. fourth',
    '> quoted\n>\n> > deeper',
    '# Heading\n## Smaller\nText',
    '![logo.png](cid:abc@dispatch)',
    'un*believ*able',
    '\\- not a list, \\> not a quote, 1\\. not a number',
    'snake_case and a\\*b',
    '',
    '\n\n',
  ])('%j', (text) => {
    const written = md(parseMarkdown(text))
    expect(parseMarkdown(written).eq(parseMarkdown(text))).toBe(true)
    expect(md(parseMarkdown(written))).toBe(written)
  })

  it('keeps Markdown as it was typed where it can', () => {
    for (const text of ['Hi Anna,\n\nthanks.\n\n-- \nFynn', '**bold** and *italic*', '- one\n- two', '> quoted', 'https://example.com'])
      expect(md(parseMarkdown(text))).toBe(text)
  })

  const lines = (...texts: string[]) => texts.map((text) => p.create(null, text ? t(text) : null))
  const bullets = (...items: ReturnType<typeof p.create>[][]) => bullet_list.create(null, items.map((item) => list_item.create(null, item)))
  const numbered = (order: number, ...items: ReturnType<typeof p.create>[][]) => ordered_list.create({ order }, items.map((item) => list_item.create(null, item)))

  it.each([
    ['in a bulleted item', bullets(lines('a', '', 'b'), lines('c'))],
    ['in a numbered item', numbered(9, lines('a', '', 'b'), lines('c', '', '', 'd'))],
    ['in a nested item', bullets([...lines('a'), numbered(1, lines('x', '', 'y'), lines('z')), ...lines('', 'b')], lines('c'))],
    ['in a quoted item', blockquote.create(null, bullets(lines('a', '', 'b'), lines('c')))],
    ['at the end of an item', bullets(lines('a', ''), lines('c', ''))],
  ])('keeps an empty line %s', (_, list) => {
    const d = doc.create(null, [list, p.create(null, t('after'))])
    expect(parseMarkdown(md(d)).eq(d)).toBe(true)
  })

  it('reads lines as paragraphs', () => {
    expect(parseMarkdown('a\nb\n\nc').eq(doc.create(null, [p.create(null, t('a')), p.create(null, t('b')), p.create(), p.create(null, t('c'))]))).toBe(true)
  })
})

describe('formatting written as Markdown', () => {
  const written = (...content: ReturnType<typeof t>[]) => md(doc.create(null, p.create(null, content)))

  it('marks what is formatted, with spaces outside the marks', () => {
    expect(written(t('so '), t('bold ', strong.create()), t('here'))).toBe('so **bold** here')
    expect(written(t('so', em.create()), t(' it'))).toBe('*so* it')
    expect(written(t('un'), t('believ', em.create()), t('able'))).toBe('un*believ*able')
    expect(written(t('a '), t('b', strong.create()), t('c', strong.create(), em.create()), t(' d'))).toBe('a __b*c*__ d')
    expect(written(t('a '), t('b', strong.create(), em.create()), t(' d'))).toBe('a ***b*** d')
    expect(written(t('a '), t('b', em.create()), t('c', em.create(), strong.create()), t(' d'))).toBe('a *b**c*** d')
    expect(written(t('gone', strike.create()))).toBe('~~gone~~')
    expect(written(t('npm *test*', code.create()))).toBe('`npm *test*`')
  })

  it('writes links, a self-linking address as itself', () => {
    const to = (href: string) => link.create({ href })
    expect(written(t('the '), t('site', to('https://example.com')))).toBe('the [site](https://example.com)')
    expect(written(t('https://example.com', to('https://example.com')), t(' now'))).toBe('https://example.com now')
    expect(written(t('https://example.com', to('https://example.com')), t('.'))).toBe('https://example.com.')
    expect(written(t('a [1]', to('https://example.com/a b)')))).toBe('[a \\[1\\]](https://example.com/a%20b%29)')
  })

  it('escapes nothing in a web address typed in plain text', () => {
    expect(written(t('see https://example.com/a*b*c/_d_/e~~f~~g now, 5*3'))).toBe('see https://example.com/a*b*c/_d_/e~~f~~g now, 5\\*3')
    expect(written(t('https://example.com/a*b*c', link.create({ href: 'https://other.example' })))).toBe('[https://example.com/a\\*b\\*c](https://other.example)')
  })

  const address = 'https://example.com/x'
  const toAddress = link.create({ href: address })

  it.each([
    ['bold', [strong.create()]],
    ['italic', [em.create()]],
    ['struck', [strike.create()]],
    ['bold and italic', [strong.create(), em.create()]],
    ['bold and struck', [strong.create(), strike.create()]],
    ['italic and struck', [em.create(), strike.create()]],
  ])('keeps a web address that is %s', (_, marks) => {
    const linked = doc.create(null, p.create(null, t(address, toAddress, ...marks)))
    const amongWords = doc.create(null, p.create(null, [t('see ', ...marks), t(address, toAddress, ...marks), t(', please')]))
    for (const d of [linked, amongWords]) {
      expect(parseMarkdown(md(d)).eq(d)).toBe(true)
      expect(markdownToHtml(md(d))).toContain(`<a href="${address}">`)
      expect(markdownToHtml(md(d))).not.toMatch(/[*~]/)
    }
    expect(parseMarkdown(written(t(address, ...marks))).eq(linked)).toBe(true)
  })

  it('keeps a web address that ends in nested formatting', () => {
    const d = doc.create(null, p.create(null, [t('a '), t('b ', strong.create()), t('see ', strong.create(), em.create()), t(address, strong.create(), em.create(), toAddress)]))
    expect(parseMarkdown(md(d)).eq(d)).toBe(true)
  })

  it.each([`${address}*`, `${address}**`, `${address}~~`, `${address}~`, `${address}_`, `${address}/a*b~~c`])('keeps the words of %s', (text) => {
    expect(parseMarkdown(plainAsMarkdown(text)).textContent).toBe(text)
    const named = doc.create(null, p.create(null, t(text, link.create({ href: 'https://other.example' }))))
    expect(parseMarkdown(md(named)).eq(named)).toBe(true)
  })

  it('escapes what would format, and nothing else', () => {
    expect(written(t('2*3 = 6, a_b, _c_, ~~d~~, [e](f)'))).toBe('2\\*3 = 6, a_b, \\_c\\_, \\~\\~d\\~\\~, [e\\](f)')
    expect(written(t('- not a list'))).toBe('\\- not a list')
    expect(written(t('# not a heading'))).toBe('\\# not a heading')
    expect(written(t('C:\\Users and \\*'))).toBe('C:\\Users and \\\\\\*')
    expect(written(t('__init__ and a__b'))).toBe('\\_\\_init\\_\\_ and a\\_\\_b')
  })

  it('writes plain text as Markdown that shows it as written', () => {
    expect(plainAsMarkdown('2. Mai passt\n\n*wichtig*, see https://example.com/_a_.')).toBe('2\\. Mai passt\n\n\\*wichtig\\*, see https://example.com/_a_.')
  })

  it.each(['![x](https://example.com/p.png)', '![https://example.com/x](https://example.com/p.png)'])('makes no picture of the text %s', (text) => {
    expect(JSON.stringify(parseMarkdown(plainAsMarkdown(text)))).not.toContain('"image"')
  })

  it.each(['[https://example.com/a](https://example.org/b)', '[see https://example.com/a](https://example.org/b)'])('links no address in the text %s to another', (text) => {
    parseMarkdown(plainAsMarkdown(text)).descendants(({ marks, text }) => {
      for (const { type, attrs } of marks) if (type === link) expect(attrs.href).toBe(text)
    })
    expect(parseMarkdown(plainAsMarkdown(text)).textContent).toBe(text)
  })

  it('shows text that looks like a picture as written', () => {
    const text = '![x](https://example.com/p.png)'
    expect(parseMarkdown(plainAsMarkdown(text)).textContent).toBe(text)
  })

  it.each(['Look!', 'an open [ and ', 'an open ![ and ', 'C:\\'])('keeps a link as it is after %j', (before) => {
    const d = doc.create(null, p.create(null, [t(before), t('here', link.create({ href: 'https://example.com/a' }))]))
    expect(parseMarkdown(md(d)).eq(d)).toBe(true)
  })

  it('keeps an indented line from being a list, quote or heading', () => {
    expect(plainAsMarkdown('  - item\n  # comment\n 1) one\n  > said')).toBe('  \\- item\n  \\# comment\n 1\\) one\n  \\> said')
    for (const line of ['  - item', '  # comment', '  1) one']) expect(parseMarkdown(plainAsMarkdown(line)).firstChild!.type).toBe(p)
  })

  it('keeps the parentheses of an address that has them', () => {
    const address = 'https://en.wikipedia.org/wiki/Rust_(programming_language)'
    expect(plainAsMarkdown(`see ${address} now (or ${address})`)).toBe(`see ${address} now (or ${address})`)
    expect(md(doc.create(null, p.create(null, t(address, link.create({ href: address })))))).toBe(address)
  })

  it('fences code that holds backticks with more of them', () => {
    for (const text of ['a``b', 'a`b``c', '`*é``-']) {
      const d = doc.create(null, p.create(null, t(text, code.create())))
      expect(parseMarkdown(md(d)).eq(d)).toBe(true)
    }
  })

  it('writes images', () => {
    expect(md(doc.create(null, p.create(null, image.create({ src: 'cid:x@dispatch', alt: 'a [b]' }))))).toBe('![a b](cid:x@dispatch)')
  })
})

describe('positions', () => {
  it('stays on a blank quoted line', () => {
    const { markdown, anchors } = serialize(parseMarkdown('> a\n>\n> b'))
    expect(markdown.slice(0, toOffset(anchors, 5))).toBe('> a\n>')
  })

  it('maps the document to the Markdown and back', () => {
    const d = parseMarkdown('Hi **Anna**,\n- one')
    const { anchors, text } = serialize(d)
    expect(text).toBe('Hi Anna,\none')
    expect(toOffset(anchors, 1 + 3)).toBe(3)
    expect(toOffset(anchors, 1 + 4)).toBe(6)
    expect(toOffset(anchors, 1 + 7)).toBe(9)
    expect(toPosition(anchors, 9)).toBe(8)
    const item = d.child(1).firstChild!.firstChild!
    const at = d.content.size - 2 - item.nodeSize
    expect(toOffset(anchors, at + 1)).toBe('Hi **Anna**,\n- '.length)
    expect(toPosition(anchors, 'Hi **Anna**,\n- o'.length)).toBe(at + 2)
  })
})

describe('pasting', () => {
  const pasted = (html: string) => {
    const div = document.createElement('div')
    div.innerHTML = html
    const { content } = withLinesAsParagraphs(parser.parseSlice(div))
    return md(content.firstChild!.isInline ? doc.create(null, p.create(null, content)) : doc.create(null, content))
  }

  it('reads formatted HTML', () => {
    expect(pasted('<p>One <b>two</b></p><p>Three<br>four</p>')).toBe('One **two**\n\nThree\nfour')
    expect(pasted('<ul><li>a</li><li>b</li></ul><h4>Deep</h4>')).toBe('- a\n- b\n### Deep')
    expect(pasted('<b style="font-weight:normal"><span style="font-weight:700">Bold</span> <span style="font-style:italic">it</span></b>')).toBe('**Bold** *it*')
    expect(pasted('<div>line</div><div><br></div><div>after</div>')).toBe('line\n\nafter')
  })

  it('keeps the lines of preformatted text', () => {
    expect(pasted('<pre>one\n  two\n\nthree\n</pre><p>after</p>')).toBe('one\n  two\n\nthree\nafter')
    expect(pasted('<pre><code><span>const a = 1</span>\n<span>return a</span></code></pre>')).toBe('`const a = 1`\n`return a`')
  })

  it('reads Markdown as what it formats', () => {
    const slice = sliceOfMarkdown('**Hi** there\n- a\n')
    expect(md(doc.create(null, slice.content))).toBe('**Hi** there\n- a')
    expect(slice.openStart).toBe(1)
    expect(slice.openEnd).toBe(0)
  })

  it('keeps quotes, lists and headings apart from the text', () => {
    expect(md(doc.create(null, [blockquote.create(null, p.create(null, t('q'))), bullet_list.create(null, list_item.create(null, p.create(null, t('x')))), ordered_list.create({ order: 2 }, list_item.create(null, p.create(null, t('y')))), heading.create({ level: 2 }, t('h'))]))).toBe('> q\n- x\n2. y\n## h')
  })
})
