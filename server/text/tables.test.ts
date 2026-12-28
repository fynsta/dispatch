import { describe, expect, it } from 'vitest'
import { htmlToText, parseHtmlFragment, writtenToText } from './html.ts'
import { htmlToMarkdown } from './htmlToMarkdown.ts'
import { gridOf, hasHeader } from './tables.ts'
import { fittingAt, firstLineOf, markdownBlocks } from './markdown.ts'
import { isFormatted, markdownToHtml } from './markdownToHtml.ts'
import { messageHtml } from '../mail/messageHtml.ts'

const tableOf = (html: string) => parseHtmlFragment(html).querySelector('table')!
const wordsOf = (html: string) => gridOf(tableOf(html))?.map((row) => row.map((cell) => cell.textContent))

describe('gridOf', () => {
  it('leaves the cells a merged one covered empty', () => {
    expect(wordsOf('<table><tr><td colspan="2">Q3</td><td>Sum</td></tr><tr><td rowspan="2">Zurich</td><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>')).toEqual([
      ['Q3', '', 'Sum'],
      ['Zurich', '1', '2'],
      ['', '3', '4'],
    ])
  })

  it('makes every row as wide as the widest', () => {
    expect(wordsOf('<table><tr><td>a</td></tr><tr><td>b</td><td>c</td></tr></table>')).toEqual([['a', ''], ['b', 'c']])
  })

  it('adds no columns for a cell that spans more than there are', () => {
    expect(wordsOf('<table><tr><td colspan="1000">Title</td></tr><tr><td>a</td><td>b</td></tr></table>')).toEqual([['Title', ''], ['a', 'b']])
  })

  it('finds none in a table of far more empty places than cells', () => {
    const wide = `<tr>${'<td colspan="1000" rowspan="1000">a</td>'.repeat(50)}</tr>`
    expect(wordsOf(`<table>${wide.repeat(50)}</table>`)).toBeUndefined()
    expect(wordsOf(`<table><tr>${'<td>a</td>'.repeat(1000)}</tr>${'<tr></tr>'.repeat(1000)}</table>`)).toBeUndefined()
    expect(wordsOf('<table><tr><td colspan="99999999999">Title</td></tr><tr><td>a</td><td>b</td></tr></table>')).toEqual([['Title', ''], ['a', 'b']])
  })

  it('finds none in a table that lays out a page', () => {
    expect(wordsOf('<table><tr><td><table><tr><td>a</td><td>b</td></tr></table></td><td>c</td></tr></table>')).toBeUndefined()
    expect(wordsOf('<table role="presentation"><tr><td>a</td><td>b</td></tr></table>')).toBeUndefined()
    expect(wordsOf('<table><tr><td>a</td></tr><tr><td>b</td></tr></table>')).toBeUndefined()
  })
})

describe('hasHeader', () => {
  const header = (html: string) => hasHeader(gridOf(tableOf(html))!)

  it('needs a first row of header cells', () => {
    expect(header('<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>')).toBe(true)
    expect(header('<table><tr><td></td><th>b</th></tr><tr><th>a</th><td>2</td></tr></table>')).toBe(true)
    expect(header('<table><tr><th>a</th><td>1</td></tr><tr><th>b</th><td>2</td></tr></table>')).toBe(false)
    expect(header('<table><tr><td></td><td></td></tr></table>')).toBe(false)
  })
})

describe('tables in Markdown', () => {
  const line = (text: string) => ({ text, align: null })
  const rows = (...written: string[][][]) => written.map((row) => row.map((cell) => cell.map(line)))

  it('reads one with a header', () => {
    expect(markdownBlocks('Hi\n| Item | Price |\n| :--- | ---: |\n| Chairs | 12 |\nBye')).toEqual([
      { kind: 'line', ...line('Hi') },
      { kind: 'table', header: true, rows: rows([['Item'], ['Price']], [['Chairs'], ['12']]) },
      { kind: 'line', ...line('Bye') },
    ])
  })

  it('reads one without a header, starting with its rule', () => {
    expect(markdownBlocks('| --- | --- |\n| a | b |')).toEqual([{ kind: 'table', header: false, rows: rows([['a'], ['b']]) }])
  })

  it('reads lines in a cell, and what is escaped as text', () => {
    expect(markdownBlocks('| --- |\n| a <br>b \\| c \\<br> d |')).toEqual([{ kind: 'table', header: false, rows: rows([['a', 'b | c <br> d']]) }])
  })

  it('evens out rows without dropping a cell', () => {
    expect(markdownBlocks('| a |\n| --- |\n| b | c |')).toEqual([{ kind: 'table', header: true, rows: rows([['a'], ['']], [['b'], ['c']]) }])
  })

  it('leaves lines with pipes but no rule as text', () => {
    expect(markdownBlocks('| a | b |\n| --- |').map((b) => b.kind)).toEqual(['table'])
    expect(markdownBlocks('| a | b |\nc').map((b) => b.kind)).toEqual(['line', 'line'])
    expect(markdownBlocks('| --- |').map((b) => b.kind)).toEqual(['line'])
  })
})

describe('tables sent', () => {
  const markdown = '| Item | Price |\n| --- | --- |\n| **Chairs** <br>red | 12 |\n|  | 3 |'

  it('carry their borders inline', () => {
    const table = tableOf(markdownToHtml(markdown))
    expect(table.getAttribute('style')).toContain('border-collapse:collapse')
    expect([...table.querySelectorAll('th')].map((cell) => cell.textContent)).toEqual(['Item', 'Price'])
    for (const cell of table.querySelectorAll('th, td')) expect(cell.getAttribute('style')).toMatch(/border:1px solid.*padding:.*text-align:left/)
    expect(table.querySelector('td')!.innerHTML).toBe('<strong>Chairs</strong><br>red')
    expect(isFormatted(markdown)).toBe(true)
  })

  it('line up in the plain text', () => {
    expect(writtenToText(markdownToHtml(`Hi\n\n${markdown}\n\nBye`))).toBe('Hi\n\nItem     Price\nChairs   12\nred\n         3\n\nBye')
  })

  it('come back from their HTML as they were', () => {
    for (const text of [markdown, '| --- | --- |\n| a \\| b | [c](https://example.com) |', `Hi\n\n${markdown}\n\nBye`])
      expect(markdownBlocks(htmlToMarkdown(markdownToHtml(text)))).toEqual(markdownBlocks(text))
  })
})

describe('htmlToMarkdown', () => {
  it('reads a table that shows as one', () => {
    for (const table of ['<table border="1">', '<table style="border: 0.5pt solid">'])
      expect(htmlToMarkdown(`${table}<tr><td>a</td><td>b</td></tr></table>`)).toBe('| --- | --- |\n| a | b |')
    expect(htmlToMarkdown('<table><tr><th>a</th><th>b</th></tr><tr><td><p>1</p><p>2</p></td><td></td></tr></table>')).toBe('| a | b |\n| --- | --- |\n| 1 <br>2 |  |')
  })

  it('reads a signature laid out in a table as text', () => {
    expect(htmlToMarkdown('<table><tr><td>Mila Krause</td></tr><tr><td>Northwind</td></tr></table>')).not.toContain('|')
    for (const none of ['border: none', 'border: 0', 'border:0px solid'])
      expect(htmlToMarkdown(`<table style="${none}"><tr><td style="${none}">Mila</td><td>Northwind</td></tr></table>`)).not.toContain('|')
    expect(htmlToMarkdown('<table border="0"><tr><td>Mila</td><td style="border-left:1px solid red">Northwind</td></tr></table>')).not.toContain('|')
  })

  it('keeps a line that only looks like a table a line of text', () => {
    expect(markdownBlocks(htmlToMarkdown('<div>| a |</div><div>| --- |</div>')).map((b) => b.kind)).toEqual(['line', 'line'])
  })
})

describe('firstLineOf', () => {
  it('gives the words of a table’s first row', () => {
    expect(firstLineOf('| --- | --- |\n| **a** | b |')).toBe('a b')
  })
})

describe('htmlToText', () => {
  it('lays out no columns for a table in someone else’s mail', () => {
    const row = '<tr><td colspan="3000" rowspan="3000">code</td></tr>'
    expect(htmlToText(`<table role="table">${row.repeat(3)}</table>`)).toBe('codecodecode')
  })
})

describe('fittingAt', () => {
  it('is quick after a line of many markers', () => {
    for (const markers of ['> '.repeat(5000), '- '.repeat(5000), ' '.repeat(5000)]) expect(fittingAt(`${markers}x`, 'one\ntwo')).toBe('one\ntwo')
  })

  it('keeps what goes into a cell inside it', () => {
    expect(fittingAt('| a | b', 'one\n\ntwo | three')).toBe('one <br> <br>two \\| three')
    expect(fittingAt('> - | a', 'one\ntwo')).toBe('one <br>two')
  })

  it('leaves it as it is anywhere else', () => {
    expect(fittingAt('| a |\n| --- |\nHi ', 'one\ntwo | three')).toBe('one\ntwo | three')
    expect(fittingAt('\\| a ', 'one\ntwo')).toBe('one\ntwo')
  })
})
