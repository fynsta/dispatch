import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Editor } from './Editor'
import type { RichText } from './richText'
import { parseMarkdown } from './parseMarkdown'
import { serialize, textOf } from './serialize'
import { toOffset, toPosition } from './anchors'

function Host({ start }: { start: string }) {
  const [value, setValue] = useState(start)
  return <Editor value={value} onChange={setValue} placeholder="Write" />
}

const area = () => screen.getByPlaceholderText('Write') as RichText
const TABLE = '| Item | Price |\n| --- | --- |\n| Chairs | 12 |'

function open(start = '') {
  render(<Host start={start} />)
  area().focus()
}

function caretIn(words: string) {
  const at = area().value.indexOf(words) + words.length
  act(() => area().setSelectionRange(at, at))
}

const caret = () => area().value.slice(0, area().selectionStart)
const key = (name: string, held: object = {}) => fireEvent.keyDown(area(), { key: name, ...held })
const paste = (data: Record<string, string>) => fireEvent.paste(area(), { clipboardData: { files: [], types: Object.keys(data), getData: (type: string) => data[type] ?? '' } })
function copy() {
  const copied: Record<string, string> = {}
  fireEvent.copy(area(), { clipboardData: { clearData: () => {}, setData: (type: string, value: string) => (copied[type] = value) } })
  return copied
}
const cells = () => [...area().querySelectorAll('tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => [...cell.querySelectorAll('p')].map((line) => line.textContent).join('\n')))
const written = () => area().value.trim()

describe('a table in Markdown', () => {
  it.each([
    `Hi\n${TABLE}\nBye`,
    '\n| --- | --- |\n| a | b |\n',
    '\n| **a** *b* | [c](https://example.com) and `d` |\n| --- | --- |\n| one <br>two |  |\n',
    '\n| --- |\n| a \\| b \\<br> `c \\| d` \\\\\\| e \\\\ <br>f |\n',
    '\n| --- |\n| https://example.com/a\\|b |\n',
    '> quoted\n> | a |\n> | --- |\n> | b |\n>',
    '- item\n  | a |\n  | --- |\n  | b |\n',
  ])('%j is read and written back', (text) => {
    const doc = parseMarkdown(text)
    expect(serialize(doc).markdown).toBe(text)
    expect(textOf(text)).toBe(serialize(doc).text)
  })

  it('leaves room to write before, between and after tables', () => {
    expect(serialize(parseMarkdown(TABLE)).markdown).toBe(`\n${TABLE}\n`)
  })

  it('keeps text that looks like a table as text', () => {
    const doc = parseMarkdown('\\| a |\n\\| --- |')
    expect(doc.firstChild!.textContent).toBe('| a |')
    expect(serialize(doc).markdown).toBe('\\| a |\n\\| --- |')
  })

  it('maps every place in its text to the Markdown and back', () => {
    const doc = parseMarkdown(`Hi\n| It\\|em | **Price** |\n| --- | --- |\n| Chairs <br>red |  |\nBye`)
    const { anchors, textAnchors } = serialize(doc)
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return
      for (let at = pos + 1; at <= pos + 1 + node.content.size; at++)
        for (const kept of [anchors, textAnchors]) expect(toPosition(kept, toOffset(kept, at))).toBe(at)
    })
  })
})

describe('making a table', () => {
  it('turns a typed row into one on ↵', () => {
    open('| **Item** | Price |')
    area().setSelectionRange(area().value.length, area().value.length)
    key('Enter')
    expect(written()).toBe('| **Item** | Price |\n| --- | --- |\n|  |  |')
    expect(caret()).toMatch(/\n\| $/)
  })

  it('leaves other lines with pipes alone', () => {
    for (const line of ['| only |', 'a | b |', '| | |']) {
      const { unmount } = render(<Host start={line} />)
      area().setSelectionRange(area().value.length, area().value.length)
      key('Enter')
      expect(area().querySelector('table')).toBeNull()
      unmount()
    }
  })

  it('puts one in with the button, after the line written', () => {
    open('Prices:')
    caretIn('Prices:')
    fireEvent.click(screen.getByRole('button', { name: 'Table' }))
    expect(written()).toBe('Prices:\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |')
    expect(caret()).toBe('Prices:\n| ')
  })
})

describe('keys in a table', () => {
  it('goes from cell to cell with Tab and ⇧Tab', () => {
    open(TABLE)
    caretIn('Item')
    key('Tab')
    expect(area().value.slice(area().selectionStart, area().selectionEnd)).toBe('Price')
    key('Tab')
    key('Tab', { shiftKey: true })
    expect(area().value.slice(area().selectionStart, area().selectionEnd)).toBe('Price')
  })

  it('adds a row with Tab in the last cell', () => {
    open(TABLE)
    caretIn('12')
    key('Tab')
    expect(cells()).toEqual([['Item', 'Price'], ['Chairs', '12'], ['', '']])
    expect(caret()).toMatch(/\n\| $/)
  })

  it('stays put with ⇧Tab in the first cell', () => {
    open(TABLE)
    caretIn('Item')
    expect(key('Tab', { shiftKey: true })).toBe(false)
    expect(caret()).toMatch(/Item$/)
  })

  it('starts a line within the cell on ↵', () => {
    open(TABLE)
    caretIn('Chairs')
    key('Enter')
    expect(written()).toBe('| Item | Price |\n| --- | --- |\n| Chairs <br> | 12 |')
  })

  it('adds rows and columns on the side of the arrow', () => {
    open(TABLE)
    const held = { metaKey: true, altKey: true }
    caretIn('Chairs')
    key('ArrowUp', held)
    key('ArrowDown', held)
    expect(cells()).toEqual([['Item', 'Price'], ['', ''], ['Chairs', '12'], ['', '']])
    key('ArrowLeft', held)
    key('ArrowRight', held)
    expect(cells()[2]).toEqual(['', 'Chairs', '', '12'])
  })

  it('removes the row or column, and the table with its last one', () => {
    open(TABLE)
    caretIn('12')
    key('Backspace', { metaKey: true, altKey: true, shiftKey: true })
    expect(cells()).toEqual([['Item'], ['Chairs']])
    key('Backspace', { metaKey: true, altKey: true })
    expect(cells()).toEqual([['Item']])
    caretIn('Item')
    key('Backspace', { metaKey: true, altKey: true })
    expect(area().querySelector('table')).toBeNull()
  })

  it('offers the same in the button’s menu', () => {
    open(TABLE)
    caretIn('Chairs')
    fireEvent.click(screen.getByRole('button', { name: 'Table' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.firstChild!.textContent)).toEqual([
      'Add row above', 'Add row below', 'Add column left', 'Add column right', 'Remove row', 'Remove column', 'Remove table',
    ])
    fireEvent.click(screen.getByRole('menuitem', { name: /Remove table/ }))
    expect(area().querySelector('table')).toBeNull()
  })
})

describe('⇧⌘T', () => {
  const press = () => key('t', { code: 'KeyT', keyCode: 84, metaKey: true, shiftKey: true })

  it('adds a table', () => {
    open()
    press()
    expect(cells()).toEqual([['', '', ''], ['', '', '']])
  })

  it('opens the table’s menu in one', () => {
    open(TABLE)
    caretIn('Chairs')
    press()
    fireEvent.click(screen.getByRole('menuitem', { name: /Remove row/ }))
    expect(cells()).toEqual([['Item', 'Price']])
  })
})

describe('pasting a table', () => {
  const EXCEL =
    '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style><!--\n.xl65 {font-weight:700;}\n--></style></head><body><table border=0 cellpadding=0 style="border-collapse:collapse"><!--StartFragment--><colgroup><col width=87></colgroup><tr height=21>\n<td class=xl65>Item</td><td class=xl65>Price</td></tr><tr><td>Chairs</td><td align=right>12</td></tr><!--EndFragment--></table></body></html>'

  it('keeps the rows and columns of a spreadsheet', () => {
    open()
    paste({ 'text/html': EXCEL, 'text/plain': 'Item\tPrice\nChairs\t12\n' })
    expect(cells()).toEqual([['Item', 'Price'], ['Chairs', '12']])
  })

  it('keeps bold cells', () => {
    open()
    paste({ 'text/html': '<google-sheets-html-origin><table><tbody><tr><td style="font-weight:bold;">Item</td><td style="font-weight:bold;">Price</td></tr><tr><td>Chairs</td><td>12</td></tr></tbody></table></google-sheets-html-origin>' })
    expect(written()).toBe('| --- | --- |\n| **Item** | **Price** |\n| Chairs | 12 |')
  })

  it('reads a web page’s header row, lists and merged cells', () => {
    open('Prices: ')
    caretIn('Prices: ')
    paste({ 'text/html': '<table><thead><tr><th>Item</th><th colspan="2">Price</th></tr></thead><tbody><tr><td><ul><li>oak</li><li>pine</li></ul></td><td><p>12</p></td><td>CHF</td></tr></tbody></table>' })
    expect(written()).toBe('Prices: \n| Item | Price |  |\n| --- | --- | --- |\n| oak <br>pine | 12 | CHF |')
  })

  it('reads cells kept apart by tabs, also from HTML that only shows text', () => {
    for (const html of ['', '<div>Item\tPrice</div><div>*Chairs*\t1|2</div>']) {
      const { unmount } = render(<Host start="" />)
      area().focus()
      paste({ 'text/plain': 'Item\tPrice\n*Chairs*\t1|2\n', 'text/html': html })
      expect(cells()).toEqual([['Item', 'Price'], ['*Chairs*', '1|2']])
      unmount()
    }
  })

  it('fills the cells with Markdown from HTML that only shows text', () => {
    open(TABLE)
    caretIn('Chairs')
    paste({ 'text/plain': '| a | b |\n| --- | --- |\n| c | d |', 'text/html': '<pre>| a | b |\n| --- | --- |\n| c | d |</pre>' })
    expect(cells()).toEqual([['Item', 'Price'], ['a', 'b'], ['c', 'd']])
  })

  it('pastes indented text as text', () => {
    open()
    paste({ 'text/plain': '\tone\n\ttwo' })
    expect(area().querySelector('table')).toBeNull()
  })

  it('reads one written in Markdown', () => {
    open()
    paste({ 'text/plain': `See:\n\n${TABLE}` })
    expect(written()).toBe(`See:\n\n${TABLE}`)
  })

  it('pastes a table that lays out a page as lines', () => {
    open()
    paste({ 'text/html': '<table><tr><td>one</td></tr><tr><td><table><tr><td>two</td><td>three</td></tr></table></td></tr></table>' })
    expect(area().value).toContain('one\n')
    expect(cells()).toEqual([['two', 'three']])
  })

  it('fills the cells from the caret on, growing the table', () => {
    open(TABLE)
    caretIn('Chairs')
    paste({ 'text/html': '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>' })
    expect(cells()).toEqual([['Item', 'Price'], ['a', 'b'], ['c', 'd']])
  })

  it('keeps pasted lines and text in the cell', () => {
    open(TABLE)
    caretIn('Chairs')
    paste({ 'text/plain': ' red\nblue' })
    expect(cells()).toEqual([['Item', 'Price'], ['Chairs red\nblue', '12']])
  })

  it('gives back what was copied from the composer', () => {
    open(`Hi\n${TABLE}\nBye`)
    area().setSelectionRange(0, area().value.length)
    const copied = copy()
    expect(copied['text/plain']).toBe(`Hi\n${TABLE}\nBye`)
    area().value = ''
    fireEvent.input(area())
    paste(copied)
    expect(area().value).toBe(`Hi\n${TABLE}\nBye`)
  })

  it('copies cells as a spreadsheet does', () => {
    open(TABLE)
    caretIn('Chairs')
    key('ArrowRight', { shiftKey: true })
    expect(copy()['text/plain']).toBe('Chairs\t12')
  })

  it('pastes lists and headings into a cell as lines', () => {
    open(TABLE)
    caretIn('Chairs')
    paste({ 'text/html': '<h1>Wood</h1><ul><li>oak</li><li><b>pine</b></li></ul>' })
    expect(written()).toBe('| Item | Price |\n| --- | --- |\n| ChairsWood <br>oak <br>**pine** | 12 |')
  })
})

describe('text put into a cell', () => {
  it('stays in the cell, with the caret after it', () => {
    open(TABLE)
    caretIn('Chairs')
    const at = area().selectionStart
    const insert = area().apply({ from: at, to: at, insert: '\nred | blue' })
    expect(insert).toBe(' <br>red \\| blue')
    expect(cells()).toEqual([['Item', 'Price'], ['Chairs\nred | blue', '12']])
    expect(caret()).toMatch(/blue$/)
  })

  it('is replaced where it is found', () => {
    open(TABLE)
    const at = area().text.indexOf('Chairs')
    area().replaceText([{ from: at, to: at + 6, insert: 'Tables' }])
    expect(written()).toBe(TABLE.replace('Chairs', 'Tables'))
  })

  it('can turn into another table', () => {
    open(`Hi\n${TABLE}\nBye`)
    for (const text of ['| a |\n| --- |\n| b |\n| c |', '> | a | b | c |\n> | --- | --- | --- |', TABLE, 'No table', `${TABLE}\n\n${TABLE}`]) {
      area().value = `Hi\n${text}\nBye`
      fireEvent.input(area())
      expect(area().value).toBe(serialize(parseMarkdown(`Hi\n${text}\nBye`)).markdown)
    }
  })
})
