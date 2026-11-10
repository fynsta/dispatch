import { describe, expect, it } from 'vitest'
import { htmlToMarkdown, htmlToText, notesMarkdown } from './html.ts'
import { quoteOf } from '../mail/drafts.ts'
import { inline, isFormatted, markdownToHtml, messageHtml, plainOf } from '../mail/markdown.ts'

describe('inline', () => {
  it('writes bold, italic, struck-out text and code', () => {
    expect(inline('**bold**, __bold__, *italic*, _italic_, ~~gone~~ and `a*b*c`')).toBe(
      '<strong>bold</strong>, <strong>bold</strong>, <em>italic</em>, <em>italic</em>, <s>gone</s> and <code>a*b*c</code>',
    )
    expect(inline('***both***')).toBe('<em><strong>both</strong></em>')
  })

  it('leaves marks alone that are not around words', () => {
    expect(inline('snake_case_name, 2 * 3 * 4, a ** b')).toBe('snake_case_name, 2 * 3 * 4, a ** b')
    expect(inline('\\*not italic\\*')).toBe('*not italic*')
  })

  it('links, with the words given or the address itself', () => {
    expect(inline('[the plan](https://example.com/plan?a=1&b=2), **[bold](example.com)**')).toBe(
      '<a href="https://example.com/plan?a=1&amp;b=2">the plan</a>, <strong><a href="https://example.com">bold</a></strong>',
    )
    expect(inline('See https://example.com/a_b_c.')).toBe('See <a href="https://example.com/a_b_c">https://example.com/a_b_c</a>.')
    expect(inline('[write](anna@example.com)')).toBe('<a href="mailto:anna@example.com">write</a>')
  })

  it('refuses links that would run code', () => {
    expect(inline('[click](javascript:alert(1))')).not.toContain('href')
    expect(inline('![x](javascript:alert(1))')).not.toContain('<img')
  })

  it('shows HTML as written, never as markup', () => {
    expect(inline('<script>alert("x")</script> & <b>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;')
    expect(inline('[a](https://x.com/"onmouseover="alert(1))')).not.toMatch(/"onmouseover/)
  })

  it('shows images by their cid:', () => {
    expect(inline('![photo.png](cid:abc@dispatch)')).toBe('<img src="cid:abc@dispatch" alt="photo.png" style="max-width:100%">')
  })
})

describe('markdownToHtml', () => {
  it('keeps each line break, and makes paragraphs of what blank lines part', () => {
    expect(markdownToHtml('Hi Anna,\nhow are you?\n\nBest')).toBe('<p>Hi Anna,<br>\nhow are you?</p>\n<p>Best</p>')
  })

  it('writes lists, nested ones too, numbered from where they start', () => {
    expect(markdownToHtml('Bring:\n- bread\n- **wine**\n  - red\n\n3. three\n4. four')).toBe(
      '<p>Bring:</p>\n<ul><li>bread</li><li><strong>wine</strong>\n<ul><li>red</li></ul></li></ul>\n<ol start="3"><li>three</li><li>four</li></ol>',
    )
  })

  it('ends a list at a line not indented under it', () => {
    expect(markdownToHtml('- bread\n- wine\nThanks')).toBe('<ul><li>bread</li><li>wine</li></ul>\n<p>Thanks</p>')
    expect(markdownToHtml('- bread\n  from the baker')).toBe('<ul><li>bread<br>\nfrom the baker</li></ul>')
  })

  it('writes quotes, nested ones too', () => {
    expect(markdownToHtml('> one\n> > two')).toMatch(/^<blockquote style="[^"]+"><p>one<\/p>\n<blockquote style="[^"]+"><p>two<\/p><\/blockquote><\/blockquote>$/)
  })

  it('links a bare address with its own parentheses whole, but not one that closes the sentence’s', () => {
    const wiki = 'https://en.wikipedia.org/wiki/Rust_(programming_language)'
    expect(markdownToHtml(`see ${wiki} now`)).toBe(`<p>see <a href="${wiki}">${wiki}</a> now</p>`)
    expect(markdownToHtml('(see https://example.com/a)')).toBe('<p>(see <a href="https://example.com/a">https://example.com/a</a>)</p>')
  })

  it('makes one link of a link whose words are an address', () => {
    expect(markdownToHtml('[https://a.example](https://b.example)')).toBe('<p><a href="https://b.example">https://a.example</a></p>')
  })

  it('keeps a signature as written', () => {
    expect(markdownToHtml('Hi\n\n-- \nFynn\nNorthwind Startups e.V.')).toBe('<p>Hi</p>\n<p>-- <br>\nFynn<br>\nNorthwind Startups e.V.</p>')
  })

  it('keeps each blank line between blocks beyond the first, but none before or after them all', () => {
    expect(markdownToHtml('\n\nHi\n\n\n\nBye\n\n')).toBe('<p>Hi</p>\n<br><br>\n<p>Bye</p>')
    expect(markdownToHtml('- a\n\n\n> b')).toBe('<ul><li>a</li></ul>\n<br>\n<blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex"><p>b</p></blockquote>')
  })

  it('keeps the spaces that indent a line', () => {
    expect(markdownToHtml('  one\n    two')).toBe('<p>&nbsp;&nbsp;one<br>\n&nbsp;&nbsp;&nbsp;&nbsp;two</p>')
  })
})

describe('isFormatted', () => {
  it('finds nothing to format in plain text, quotes with > and bare addresses', () => {
    expect(isFormatted('Hi Anna,\n\nsee https://example.com/a_b.\n\n-- \nMe')).toBe(false)
    expect(isFormatted('Thanks!\n\nOn Monday, Anna wrote:\n> Lunch?\n> > Sure')).toBe(false)
    expect(isFormatted('2 * 3 * 4 & <b>not bold</b>, snake_case')).toBe(false)
    expect(isFormatted('')).toBe(false)
  })

  it('finds bold, italic, links with words, lists, code and images', () => {
    for (const text of ['**bold**', 'an *idea*', '[the plan](https://example.com)', '- one\n- two', '1. one', '`code`', '![x](cid:a@b)', '~~gone~~'])
      expect(isFormatted(text), text).toBe(true)
  })

  it('finds a quoted original, but not a mark kept from formatting, which plain text shows as it is', () => {
    expect(isFormatted('Yes', '<p>Anna wrote:</p>')).toBe(true)
    expect(isFormatted('\\*not italic\\* and > 2\\. Mai')).toBe(false)
    expect(plainOf('\\*not italic\\*, C:\\\\Users, https://example.com/\\_a')).toBe('*not italic*, C:\\Users, https://example.com/\\_a')
  })
})

describe('quoteOf', () => {
  it('gives back the quote a message was written with', () => {
    const quote = '<p>On Monday, Anna wrote:</p><blockquote><div>Hello <b>there</b></div></blockquote>'
    expect(quoteOf(messageHtml('Thanks', quote))).toBe(quote)
  })

  it('finds none without one, or without HTML', () => {
    expect(quoteOf(messageHtml('Thanks'))).toBeUndefined()
    expect(quoteOf(false)).toBeUndefined()
  })
})

describe('notesMarkdown', () => {
  it('reads notes written as HTML as Markdown, without their pictures, and leaves text and Meet’s block as they are', () => {
    expect(notesMarkdown('Bring the plans.\n<3 Sam')).toBe('Bring the plans.\n<3 Sam')
    expect(notesMarkdown('Bring your <laptop>')).toBe('Bring your <laptop>')
    expect(notesMarkdown('See <a href="https://example.com/a(1)">the plan</a><img alt="x > y" src="https://track.example/p.gif">\nBring ![this](too)')).toBe('See [the plan](https://example.com/a%281%29) Bring ![this](too)')
    const meet = '-::~:~::~:~::-\nJoin with Google Meet: https://meet.google.com/abc-defg-hij\nPlease do not edit this section.\n-::~:~::~:~::-'
    expect(notesMarkdown(`<b>Agenda</b><br><ul><li>Budget</li></ul><img src="https://track.example/p.gif">\n\n${meet}`)).toBe(`**Agenda**\n\n- Budget\n\n${meet}`)
  })
})

describe('htmlToText of mail nested very deep', () => {
  it('still gives its text, line by line', () => {
    const deep = `${'<blockquote>'.repeat(5000)}<p>Hello &amp; welcome</p><p>Second&nbsp;line</p>${'</blockquote>'.repeat(5000)}`
    expect(htmlToText(deep)).toBe('Hello & welcome\n\nSecond line')
  })

  it('does so for a reply that quotes it', async () => {
    const quote = '<blockquote>'.repeat(5000) + 'hi' + '</blockquote>'.repeat(5000)
    expect(htmlToText(messageHtml('Thanks', quote))).toContain('Thanks')
  })
})

describe('htmlToText', () => {
  it('writes what the HTML says as text: links with their addresses, lists, quotes and images by name', () => {
    const html = messageHtml('Hi **Anna**, see [the plan](https://example.com) or https://example.com.\n\n- one\n- two\n\n![photo.png](cid:a@b)\n\n> quoted')
    expect(htmlToText(html)).toBe('Hi Anna, see the plan <https://example.com> or https://example.com.\n\n- one\n- two\n\n[photo.png]\n\n> quoted')
  })

  it('keeps the space of the line that starts a signature', () => {
    expect(htmlToText(messageHtml('Hi **Anna**\n\n-- \nFynn'))).toBe('Hi Anna\n\n-- \nFynn')
  })

  it('keeps the blank lines and the indentation written, as the plain text of an unformatted message does', () => {
    expect(htmlToText(messageHtml('Hi\n\n\n\nBye **x**'))).toBe('Hi\n\n\n\nBye x')
    expect(htmlToText(messageHtml('**Hi**\n\n    code line\n      more'))).toBe('Hi\n\n    code line\n      more')
  })

  it('leaves out styles a quoted message carries', () => {
    expect(htmlToText(messageHtml('Thanks', '<p>Anna wrote:</p><blockquote><style>p { color: red }</style><p>Hello</p></blockquote>'))).toBe(
      'Thanks\n\nAnna wrote:\n\n> Hello',
    )
  })

  it('keeps the lines of plain text quoted in a pre-wrap block, as a forwarded conversation or selected text is', () => {
    const quote = '<p>From: Lena</p><div style="white-space:pre-wrap">Hallo Fynn,\n\nanbei der Plan.\n\nLena\n</div><hr><p>From: Jonas</p><div style="white-space:pre-wrap">Danke\n</div>'
    const text = htmlToText(messageHtml('Hi', quote))
    expect(text).toContain('Hallo Fynn,\n\nanbei der Plan.\n\nLena')
    expect(text).toContain('From: Jonas\n\nDanke')
  })
})

describe('htmlToMarkdown', () => {
  it('keeps space just inside bold or italics outside the marks, as Gmail writes <b>Name </b>', () => {
    expect(htmlToMarkdown('<div><b>Fynn </b>Klein</div>')).toBe('**Fynn** Klein')
    expect(htmlToMarkdown('<div>by<i> Fynn</i></div>')).toBe('by *Fynn*')
    expect(markdownToHtml(htmlToMarkdown('<div><b>Fynn </b>Klein</div>'))).toBe('<p><strong>Fynn</strong> Klein</p>')
  })

  it('keeps the whole address of a link that has parentheses', () => {
    const md = htmlToMarkdown('<div><a href="https://en.wikipedia.org/wiki/Rhein_(Fluss)">Rhein</a></div>')
    expect(markdownToHtml(md)).toContain('href="https://en.wikipedia.org/wiki/Rhein_%28Fluss%29"')
  })

  it('keeps a line that starts like a list, quote or heading a line of text, and a real list a list', () => {
    expect(markdownToHtml(htmlToMarkdown('<div>Best</div><div>- Fynn</div><div>1. FC Köln</div><div>&gt; x</div><div># y</div>'))).toBe('<p>Best<br>\n- Fynn<br>\n1. FC Köln<br>\n&gt; x<br>\n# y</p>')
    expect(markdownToHtml(htmlToMarkdown('<ul><li>one</li><li>two</li></ul>'))).toBe('<ul><li>one</li><li>two</li></ul>')
  })
})
