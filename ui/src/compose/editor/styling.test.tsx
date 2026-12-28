import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Editor } from './Editor'
import type { RichText } from './richText'
import { parseMarkdown } from './parseMarkdown'
import { serialize } from './serialize'
import { toOffset, toPosition } from './anchors'

function Host({ start }: { start: string }) {
  const [value, setValue] = useState(start)
  return <Editor value={value} onChange={setValue} placeholder="Write" />
}

const area = () => screen.getByPlaceholderText('Write') as RichText
const TABLE = '| Item | Price |\n| --- | --- |\n| Chairs | 12 |'
const written = () => area().value.trim()

function open(start: string, selected: string) {
  render(<Host start={start} />)
  area().focus()
  const at = area().value.indexOf(selected)
  act(() => area().setSelectionRange(at, at + selected.length))
}

function choose(tool: string, item: string) {
  fireEvent.click(screen.getByRole('button', { name: tool }))
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: item }))
}

const paste = (html: string) => fireEvent.paste(area(), { clipboardData: { files: [], types: ['text/html'], getData: (type: string) => (type === 'text/html' ? html : '') } })

describe('underline, color and alignment in Markdown', () => {
  it.each([
    'a <u>b</u> <font color="red">c <u>**d**</u></font>',
    '[<font color="blue">a</font>](https://example.com) <u>`b`</u>',
    '<div align="center">a</div>\n<div align="right"></div>\nb',
    '# <div align="center">a</div>\n- <div align="right">b</div>\n> <div align="right">c</div>',
    '\n| --- | --- |\n| a | <div align="right">1</div> <br><div align="right">2</div> |\n',
    '\\<u>a\\</u> \\<div align="center">b\\</div> 1 < 2 <b>c</b>',
    '\n| --- |\n| \\<u>a \\<br> b |\n',
  ])('%j is read and written back', (text) => {
    expect(serialize(parseMarkdown(text)).markdown).toBe(text)
  })

  it('places the caret inside an aligned line', () => {
    const { anchors, markdown } = serialize(parseMarkdown('<div align="center">ab</div>\nc'))
    expect(markdown.slice(0, toOffset(anchors, 1))).toBe('<div align="center">')
    expect(markdown.slice(0, toOffset(anchors, 3))).toBe('<div align="center">ab')
    expect(toPosition(anchors, markdown.indexOf('b</div>'))).toBe(2)
  })
})

describe('the editor', () => {
  it('underlines with ⌘U', () => {
    open('so very good', 'very')
    fireEvent.keyDown(area(), { key: 'u', metaKey: true })
    expect(written()).toBe('so <u>very</u> good')
    fireEvent.keyDown(area(), { key: 'u', metaKey: true })
    expect(written()).toBe('so very good')
  })

  it('colors what is selected', () => {
    open('so very good', 'very')
    choose('Text color', 'Red')
    expect(written()).toBe('so <font color="red">very</font> good')
    choose('Text color', 'Blue')
    expect(written()).toBe('so <font color="blue">very</font> good')
    choose('Text color', 'No color')
    expect(written()).toBe('so very good')
  })

  it('aligns the selected lines', () => {
    open('one\ntwo\nthree', 'one\ntwo')
    choose('Alignment', 'Align center')
    expect(written()).toBe('<div align="center">one</div>\n<div align="center">two</div>\nthree')
    choose('Alignment', 'Align left')
    expect(written()).toBe('one\ntwo\nthree')
  })

  it('aligns the whole cell', () => {
    open(TABLE.replace('12', '12 <br>13'), '13')
    choose('Alignment', 'Align right')
    expect(written()).toBe(TABLE.replace('12', '<div align="right">12</div> <br><div align="right">13</div>'))
  })

  it('goes on aligned after Enter', () => {
    open('<div align="center">one</div>', '')
    const end = area().value.indexOf('</div>')
    act(() => area().setSelectionRange(end, end))
    fireEvent.keyDown(area(), { key: 'Enter' })
    fireEvent.keyDown(area(), { key: 'Enter' })
    expect(area().value.split('\n')).toEqual(['<div align="center">one</div>', '<div align="center"></div>', '<div align="center"></div>'])
  })

  it('keeps alignment when a line becomes a heading and back', () => {
    open('<div align="center">one</div>', 'one')
    fireEvent.click(screen.getByRole('button', { name: 'Heading' }))
    expect(written()).toBe('# <div align="center">one</div>')
    fireEvent.click(screen.getByRole('button', { name: 'Heading' }))
    expect(written()).toBe('<div align="center">one</div>')
  })

  it('pastes underline and alignment, not other colors', () => {
    open('', '')
    paste('<p style="text-align:center"><span style="text-decoration:underline">a</span> <span style="color:#123456">b</span></p><p align="right">c</p>')
    expect(area().value).toBe('<div align="center"><u>a</u> b</div>\n\n<div align="right">c</div>')
  })

  it('pastes a link without its underline', () => {
    open('', '')
    paste('<p>x <a href="https://example.com/a"><u>a</u></a></p>')
    expect(written()).toBe('x [a](https://example.com/a)')
  })

  it('pastes a column of numbers as it was aligned', () => {
    open('', '')
    paste('<table><tr><td>a</td><td align="right">1</td></tr><tr><td>b</td><td align="right">2</td></tr></table>')
    expect(written()).toBe('| --- | --- |\n| a | <div align="right">1</div> |\n| b | <div align="right">2</div> |')
  })

  it('copies plain text without the tags', () => {
    open('so <u>very</u> good', '')
    act(() => area().setSelectionRange(0, area().value.length))
    const copied: Record<string, string> = {}
    fireEvent.copy(area(), { clipboardData: { clearData: () => {}, setData: (type: string, value: string) => (copied[type] = value) } })
    expect(copied['text/plain']).toBe('so very good')
  })
})
