import { describe, expect, it } from 'vitest'
import { htmlToText, wordsOfHtml } from './html.ts'
import { htmlToMarkdown, notesToMarkdown } from './htmlToMarkdown.ts'
import { quoteOf } from '../mail/drafts.ts'
import { firstLineOf, linkMarkdown, pictureMarkdown, withoutEscapes } from './markdown.ts'
import { inlineToHtml, isFormatted, markdownToHtml } from './markdownToHtml.ts'
import { htmlIfFormatted, messageHtml } from '../mail/messageHtml.ts'

describe('wordsOfHtml', () => {
  it('keeps the words of table cells apart', () => {
    expect(wordsOfHtml('<table><tr><td>AZ 641</td><td>Gate</td></tr></table>').split(/\s+/)).toEqual(['AZ', '641', 'Gate'])
  })
})

describe('inline', () => {
  it('writes bold, italic, struck-out text and code', () => {
    expect(inlineToHtml('**bold**, __bold__, *italic*, _italic_, ~~gone~~ and `a*b*c`')).toBe(
      '<strong>bold</strong>, <strong>bold</strong>, <em>italic</em>, <em>italic</em>, <s>gone</s> and <code>a*b*c</code>',
    )
    expect(inlineToHtml('***both***')).toBe('<em><strong>both</strong></em>')
  })

  it('leaves marks alone that are not around words', () => {
    expect(inlineToHtml('snake_case_name, 2 * 3 * 4, a ** b')).toBe('snake_case_name, 2 * 3 * 4, a ** b')
    expect(inlineToHtml('\\*not italic\\*')).toBe('*not italic*')
  })

  it('links, with the words given or the address itself', () => {
    expect(inlineToHtml('[the plan](https://example.com/plan?a=1&b=2), **[bold](example.com)**')).toBe(
      '<a href="https://example.com/plan?a=1&amp;b=2">the plan</a>, <strong><a href="https://example.com">bold</a></strong>',
    )
    expect(inlineToHtml('See https://example.com/a_b_c.')).toBe('See <a href="https://example.com/a_b_c">https://example.com/a_b_c</a>.')
    expect(inlineToHtml('[write](anna@example.com)')).toBe('<a href="mailto:anna@example.com">write</a>')
    expect(inlineToHtml('[docs](example.com:8080/x) [dev](localhost:3000)')).toBe('<a href="https://example.com:8080/x">docs</a> <a href="https://localhost:3000">dev</a>')
  })

  it('refuses links that would run code', () => {
    expect(inlineToHtml('[click](javascript:alert(1))')).not.toContain('href')
    expect(inlineToHtml('![x](javascript:alert(1))')).not.toContain('<img')
  })

  it('shows HTML as written, never as markup', () => {
    expect(inlineToHtml('<script>alert("x")</script> & <b>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;')
    expect(inlineToHtml('[a](https://x.com/"onmouseover="alert(1))')).not.toMatch(/"onmouseover/)
  })

  it('shows images by their cid:', () => {
    expect(inlineToHtml('![photo.png](cid:abc@dispatch)')).toBe('<img src="cid:abc@dispatch" alt="photo.png" style="max-width:100%">')
  })
})

describe('firstLineOf', () => {
  it('gives the first line as it shows, without its marks', () => {
    expect(firstLineOf('\n## **Ask** [Anna](https://anna.example) `first`\nthen go')).toBe('Ask Anna first')
    expect(firstLineOf('- ~~call~~ the *bank*')).toBe('call the bank')
    expect(firstLineOf('> 2\\*3 is snake_case_name')).toBe('2*3 is snake_case_name')
  })
})

describe('markdownToHtml', () => {
  it('keeps line breaks and paragraphs', () => {
    expect(markdownToHtml('Hi Anna,\nhow are you?\n\nBest')).toBe('<p>Hi Anna,<br>\nhow are you?</p>\n<p>Best</p>')
  })

  it('writes lists with their numbering', () => {
    expect(markdownToHtml('Bring:\n- bread\n- **wine**\n  - red\n\n3. three\n4. four')).toBe(
      '<p>Bring:</p>\n<ul><li>bread</li><li><strong>wine</strong>\n<ul><li>red</li></ul></li></ul>\n<ol start="3"><li>three</li><li>four</li></ol>',
    )
  })

  it('ends a list at a line not indented under it', () => {
    expect(markdownToHtml('- bread\n- wine\nThanks')).toBe('<ul><li>bread</li><li>wine</li></ul>\n<p>Thanks</p>')
    expect(markdownToHtml('- bread\n  from the baker')).toBe('<ul><li>bread<br>\nfrom the baker</li></ul>')
  })

  it('keeps an empty line inside a list item', () => {
    const item = '<li>a\n<p>b</p></li><li>c</li>'
    for (const blank of ['', '  ']) expect(markdownToHtml(`- a\n${blank}\n  b\n- c`)).toBe(`<ul>${item}</ul>`)
    expect(markdownToHtml('1. a\n   \n   b\n2. c')).toBe(`<ol>${item}</ol>`)
    expect(markdownToHtml('- x\n  - a\n    \n    b\n  - c')).toBe(`<ul><li>x\n<ul>${item}</ul></li></ul>`)
    expect(markdownToHtml('- a\n\nb')).toBe('<ul><li>a</li></ul>\n<p>b</p>')
  })

  it('ends a web address before the marks that close around it', () => {
    const link = '<a href="https://example.com/x">https://example.com/x</a>'
    expect(markdownToHtml('**https://example.com/x**')).toBe(`<p><strong>${link}</strong></p>`)
    expect(markdownToHtml('*https://example.com/x*')).toBe(`<p><em>${link}</em></p>`)
    expect(markdownToHtml('~~https://example.com/x~~')).toBe(`<p><s>${link}</s></p>`)
    expect(markdownToHtml('~~**https://example.com/x**~~')).toBe(`<p><s><strong>${link}</strong></s></p>`)
  })

  it('writes quotes, nested ones too', () => {
    expect(markdownToHtml('> one\n> > two')).toMatch(/^<blockquote style="[^"]+"><p>one<\/p>\n<blockquote style="[^"]+"><p>two<\/p><\/blockquote><\/blockquote>$/)
  })

  it('links a bare address without its parentheses', () => {
    const wiki = 'https://en.wikipedia.org/wiki/Rust_(programming_language)'
    expect(markdownToHtml(`see ${wiki} now`)).toBe(`<p>see <a href="${wiki}">${wiki}</a> now</p>`)
    expect(markdownToHtml('(see https://example.com/a)')).toBe('<p>(see <a href="https://example.com/a">https://example.com/a</a>)</p>')
    expect(markdownToHtml('“https://example.com/a”')).toBe('<p>“<a href="https://example.com/a">https://example.com/a</a>”</p>')
  })

  it('makes one link of a link whose words are an address', () => {
    expect(markdownToHtml('[https://a.example](https://b.example)')).toBe('<p><a href="https://b.example">https://a.example</a></p>')
  })

  it('keeps a signature as written', () => {
    expect(markdownToHtml('Hi\n\n-- \nFynn\nNorthwind Startups e.V.')).toBe('<p>Hi</p>\n<p>-- <br>\nFynn<br>\nNorthwind Startups e.V.</p>')
  })

  it('keeps blank lines between blocks', () => {
    expect(markdownToHtml('\n\nHi\n\n\n\nBye\n\n')).toBe('<p>Hi</p>\n<br><br>\n<p>Bye</p>')
    expect(markdownToHtml('- a\n\n\n> b')).toBe('<ul><li>a</li></ul>\n<br>\n<blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex"><p>b</p></blockquote>')
  })

  it('keeps the spaces that indent a line', () => {
    expect(markdownToHtml('  one\n    two')).toBe('<p>&nbsp;&nbsp;one<br>\n&nbsp;&nbsp;&nbsp;&nbsp;two</p>')
  })
})

describe('linkMarkdown and pictureMarkdown', () => {
  it('keep an address with a space or parenthesis whole', () => {
    expect(markdownToHtml(linkMarkdown('a [b]', 'https://drive.example/a (1)'))).toBe('<p><a href="https://drive.example/a%20%281%29">a [b]</a></p>')
    expect(markdownToHtml(pictureMarkdown('x', 'https://example.com/a b.png'))).toBe('<p><img src="https://example.com/a%20b.png" alt="x" style="max-width:100%"></p>')
  })
})

describe('isFormatted', () => {
  it('finds nothing to format in plain text', () => {
    expect(isFormatted('Hi Anna,\n\nsee https://example.com/a_b.\n\n-- \nMe')).toBe(false)
    expect(isFormatted('Thanks!\n\nOn Monday, Anna wrote:\n> Lunch?\n> > Sure')).toBe(false)
    expect(isFormatted('2 * 3 * 4 & <b>not bold</b>, snake_case')).toBe(false)
    expect(isFormatted('')).toBe(false)
  })

  it('finds bold, italic, links with words, lists, code and images', () => {
    for (const text of ['**bold**', 'an *idea*', '[the plan](https://example.com)', '- one\n- two', '1. one', '`code`', '![x](cid:a@b)', '~~gone~~'])
      expect(isFormatted(text), text).toBe(true)
  })

  it('finds a quoted original but not a mark kept from formatting', () => {
    expect(htmlIfFormatted('Yes', '<p>Anna wrote:</p>')).toContain('Anna wrote:')
    expect(htmlIfFormatted('Yes')).toBeNull()
    expect(isFormatted('\\*not italic\\* and > 2\\. Mai')).toBe(false)
    expect(withoutEscapes('\\*not italic\\*, C:\\\\Users, https://example.com/a\\*b')).toBe('*not italic*, C:\\Users, https://example.com/a*b')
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

describe('notesToMarkdown', () => {
  it('reads notes written as HTML as Markdown', () => {
    expect(notesToMarkdown('Bring the plans.\n<3 Sam')).toBe('Bring the plans.\n<3 Sam')
    expect(notesToMarkdown('Bring your <laptop>')).toBe('Bring your <laptop>')
    expect(notesToMarkdown('See <a href="https://example.com/a(1)">the plan</a><img alt="x > y" src="https://track.example/p.gif">\nBring ![this](too)')).toBe('See [the plan](https://example.com/a%281%29) Bring ![this](too)')
    const meet = '-::~:~::~:~::-\nJoin with Google Meet: https://meet.google.com/abc-defg-hij\nPlease do not edit this section.\n-::~:~::~:~::-'
    expect(notesToMarkdown(`<b>Agenda</b><br><ul><li>Budget</li></ul><img src="https://track.example/p.gif">\n\n${meet}`)).toBe(`**Agenda**\n\n- Budget\n\n${meet}`)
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
  it('writes what the HTML says as text', () => {
    const html = messageHtml('Hi **Anna**, see [the plan](https://example.com) or https://example.com.\n\n- one\n- two\n\n![photo.png](cid:a@b)\n\n> quoted')
    expect(htmlToText(html)).toBe('Hi Anna, see the plan <https://example.com> or https://example.com.\n\n- one\n- two\n\n[photo.png]\n\n> quoted')
  })

  it('keeps the space of the line that starts a signature', () => {
    expect(htmlToText(messageHtml('Hi **Anna**\n\n-- \nFynn'))).toBe('Hi Anna\n\n-- \nFynn')
  })

  it('keeps the blank lines and indentation written', () => {
    expect(htmlToText(messageHtml('Hi\n\n\n\nBye **x**'))).toBe('Hi\n\n\n\nBye x')
    expect(htmlToText(messageHtml('**Hi**\n\n    code line\n      more'))).toBe('Hi\n\n    code line\n      more')
  })

  it('leaves out styles a quoted message carries', () => {
    expect(htmlToText(messageHtml('Thanks', '<p>Anna wrote:</p><blockquote><style>p { color: red }</style><p>Hello</p></blockquote>'))).toBe(
      'Thanks\n\nAnna wrote:\n\n> Hello',
    )
  })

  it('keeps the lines of plain text in a pre-wrap block', () => {
    const quote = '<p>From: Lena</p><div style="white-space:pre-wrap">Hallo Fynn,\n\nanbei der Plan.\n\nLena\n</div><hr><p>From: Jonas</p><div style="white-space:pre-wrap">Danke\n</div>'
    const text = htmlToText(messageHtml('Hi', quote))
    expect(text).toContain('Hallo Fynn,\n\nanbei der Plan.\n\nLena')
    expect(text).toContain('From: Jonas\n\nDanke')
  })
})

describe('htmlToMarkdown', () => {
  it('keeps space inside bold or italics outside the marks', () => {
    expect(htmlToMarkdown('<div><b>Fynn </b>Klein</div>')).toBe('**Fynn** Klein')
    expect(htmlToMarkdown('<div>by<i> Fynn</i></div>')).toBe('by *Fynn*')
    expect(markdownToHtml(htmlToMarkdown('<div><b>Fynn </b>Klein</div>'))).toBe('<p><strong>Fynn</strong> Klein</p>')
  })

  it('keeps the whole address of a link that has parentheses', () => {
    const md = htmlToMarkdown('<div><a href="https://en.wikipedia.org/wiki/Rhein_(Fluss)">Rhein</a></div>')
    expect(markdownToHtml(md)).toContain('href="https://en.wikipedia.org/wiki/Rhein_%28Fluss%29"')
  })

  it('keeps links and pictures whose words have brackets', () => {
    const written = (html: string) => markdownToHtml(htmlToMarkdown(html))
    expect(written('<a href="https://example.com/a">see [1] here</a>')).toBe('<p><a href="https://example.com/a">see [1] here</a></p>')
    expect(written('<img src="https://example.com/a.png" alt="x ] y">')).toContain('<img src="https://example.com/a.png" alt="x y"')
  })

  it('makes no picture of a link after an exclamation mark', () => {
    expect(markdownToHtml(htmlToMarkdown('Look!<a href="https://example.com/a">here</a>'))).toBe('<p>Look!<a href="https://example.com/a">here</a></p>')
  })

  it('keeps a line that only looks like a list a line of text', () => {
    expect(markdownToHtml(htmlToMarkdown('<div>Best</div><div>- Fynn</div><div>1. FC Köln</div><div>&gt; x</div><div># y</div>'))).toBe('<p>Best<br>\n- Fynn<br>\n1. FC Köln<br>\n&gt; x<br>\n# y</p>')
    expect(markdownToHtml(htmlToMarkdown('<ul><li>one</li><li>two</li></ul>'))).toBe('<ul><li>one</li><li>two</li></ul>')
  })

  it('reads bold and italics written as a style, as pasting does', () => {
    expect(htmlToMarkdown('<p><span style="font-weight: 700">big</span> <b style="font-weight:normal">plain</b> <span style="color:red; font-style:italic">it</span></p>')).toBe('**big** plain *it*')
  })

  it('keeps headings, numbered lists, quotes, struck-out text and code, as pasting does', () => {
    expect(htmlToMarkdown('<h2>Agenda</h2><ol start="3"><li>one</li><li>two</li></ol><blockquote>quoted</blockquote><p><s>gone</s> and <code>a*b</code></p>')).toBe(
      '## Agenda\n\n3. one\n4. two\n\n> quoted\n\n~~gone~~ and `a*b`',
    )
  })
})
