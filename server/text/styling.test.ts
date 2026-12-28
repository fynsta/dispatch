import { describe, expect, it } from 'vitest'
import { firstLineOf, withoutEscapes, withoutTags } from './markdown.ts'
import { isFormatted, markdownToHtml } from './markdownToHtml.ts'
import { TEXT_COLORS, textColorIn } from './textcolors.ts'
import { writtenToText } from './html.ts'
import { htmlToMarkdown } from './htmlToMarkdown.ts'

const RED = TEXT_COLORS.find((c) => c.id === 'red')!.shown

describe('underline and color', () => {
  it('go out as HTML', () => {
    expect(markdownToHtml('so <u>very *red*</u>')).toBe('<p>so <u>very <em>red</em></u></p>')
    expect(markdownToHtml('a <font color="red">b</font>')).toBe(`<p>a <span style="color:${RED}">b</span></p>`)
    expect(markdownToHtml('[<u>b</u>](https://example.com)')).toBe('<p><a href="https://example.com"><u>b</u></a></p>')
  })

  it('leave other tags and escaped ones as text', () => {
    expect(markdownToHtml('<font color="puce">a</font> <b>b</b>')).not.toMatch(/<(?!\/?p>)/)
    expect(markdownToHtml('\\<u>a\\</u>')).toBe('<p>&lt;u&gt;a&lt;/u&gt;</p>')
    expect(withoutEscapes('\\<u>a\\</u>')).toBe('<u>a</u>')
  })

  it('leave no tags in plain text', () => {
    expect(writtenToText(markdownToHtml('<div align="right"><u>a</u> <font color="red">b</font></div>'))).toBe('a b')
    expect(firstLineOf('# <div align="center"><u>Plan</u></div>')).toBe('Plan')
    expect(withoutTags('<div align="center"><font color="blue">a</font> \\<u></div>')).toBe('a \\<u>')
  })

  it('knows its own colors only', () => {
    expect(textColorIn(RED)).toBe('red')
    expect(textColorIn('rgb(224, 48, 35)')).toBe('red')
    expect(textColorIn('#123456')).toBeNull()
  })
})

describe('alignment', () => {
  it('goes out on the lines that have it', () => {
    expect(markdownToHtml('<div align="center">a</div>\n<div align="center">b</div>')).toBe('<p style="text-align:center">a<br>\nb</p>')
    expect(markdownToHtml('a\n<div align="right">b</div>')).toBe('<p style="margin-bottom:0">a</p>\n<p style="text-align:right;margin-top:0">b</p>')
    expect(markdownToHtml('# <div align="center">a</div>')).toMatch(/^<h1 style="[^"]*;text-align:center">a<\/h1>$/)
    expect(markdownToHtml('- <div align="right">a</div>')).toBe('<ul><li><div style="text-align:right">a</div></li></ul>')
  })

  it('goes out on the cells that have it', () => {
    const cells = (markdown: string) => [...markdownToHtml(markdown).matchAll(/<td style="[^"]*text-align:(\w+)[^"]*">(.*?)<\/td>/g)].map(([, align, inside]) => [align, inside])
    expect(cells('| --- | --- |\n| a | <div align="right">1</div> <br><div align="right">2</div> |')).toEqual([['left', 'a'], ['right', '1<br>2']])
    expect(cells('| --- |\n| a <br><div align="right">2</div> |')).toEqual([['left', '<div>a</div><div style="text-align:right">2</div>']])
  })

  it('counts as formatting', () => {
    expect(isFormatted('<div align="center">a</div>')).toBe(true)
    expect(isFormatted('a\n\nb')).toBe(false)
  })

  it('leaves an empty line blank and a half-cut one whole', () => {
    expect(markdownToHtml('a\n<div align="center"></div>\nb')).toBe('<p>a</p>\n<p>b</p>')
    expect(markdownToHtml('<div align="center">a\nb</div>')).toBe('<p style="text-align:center;margin-bottom:0">a</p>\n<p style="margin-top:0">b</p>')
  })
})

describe('a draft written elsewhere', () => {
  it('keeps underline, own colors and alignment', () => {
    expect(htmlToMarkdown('<p>a <u>b</u> <span style="text-decoration: underline">c</span></p>')).toBe('a <u>b</u> <u>c</u>')
    expect(htmlToMarkdown(`<p>a <span style="color:${RED}">b</span> <span style="color:#123456">c</span></p>`)).toBe('a <font color="red">b</font> c')
    expect(htmlToMarkdown('<p style="text-align:center">a<br><b>b</b></p>')).toBe('<div align="center">a</div>\n<div align="center">**b**</div>')
    expect(htmlToMarkdown('<h2 align="right">a</h2>')).toBe('## <div align="right">a</div>')
  })

  it('gets back what was sent', () => {
    for (const text of ['# <div align="center">a</div>', '<div align="right"><u>a</u> <font color="blue">**b** c</font></div>', '| --- | --- |\n| a | <div align="right">1</div> |']) expect(htmlToMarkdown(markdownToHtml(text))).toBe(text)
  })
})
