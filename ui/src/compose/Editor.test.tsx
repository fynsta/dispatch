import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { EditorState, Selection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { Editor, rules, type RichText } from './Editor'
import { linkTarget } from '../../../server/mail/markdown.ts'
import { parseMarkdown, serialize } from './rich'

function Host({ start = '' }: { start?: string }) {
  const [value, setValue] = useState(start)
  return <Editor value={value} onChange={setValue} placeholder="Write" />
}

const text = () => screen.getByPlaceholderText('Write') as RichText

/**
 * An editor with the rules for Markdown typed, which `typed` types into a character at a time, as ProseMirror hands
 * what is typed to them; its Markdown is `written()`.
 */
function typing(start = '') {
  const view = new EditorView(document.createElement('div'), { state: EditorState.create({ doc: parseMarkdown(start), plugins: [rules] }) })
  view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)))
  const typed = (chars: string) => {
    for (const c of chars) {
      const { from, to } = view.state.selection
      const plain = () => view.state.tr.insertText(c, from, to)
      if (!view.someProp('handleTextInput', (f) => f(view, from, to, c, plain))) view.dispatch(plain())
    }
  }
  return { view, typed, written: () => serialize(view.state.doc).markdown, html: () => view.dom.innerHTML }
}

describe('Editor', () => {
  it('formats Markdown as it is typed', () => {
    const { typed, written, html } = typing()
    typed('the *new* plan')
    expect(written()).toBe('the *new* plan')
    expect(html()).toContain('<em>new</em>')
    typed(', **bold** and ~~gone~~ `code` _so_')
    expect(written()).toBe('the *new* plan, **bold** and ~~gone~~ `code` *so*')
    // A star in a sum is not italic.
    typed(' 2*3*4')
    expect(written()).toBe('the *new* plan, **bold** and ~~gone~~ `code` *so* 2\\*3\\*4')
  })

  it('starts lists, quotes and headings as they are typed', () => {
    expect(((t) => (t.typed('- one'), t.written()))(typing())).toBe('- one')
    expect(((t) => (t.typed('3. three'), t.written()))(typing())).toBe('3. three')
    expect(((t) => (t.typed('> so'), t.written()))(typing())).toBe('> so')
    expect(((t) => (t.typed('## Plan'), t.written()))(typing())).toBe('## Plan')
  })

  it('links an address typed and then a space', () => {
    const { typed, html, written } = typing()
    typed('see https://example.com/a. ')
    expect(html()).toContain('<a href="https://example.com/a"')
    expect(written()).toBe('see https://example.com/a. ')
  })

  it('takes an address as typed in the link field', () => {
    expect(linkTarget('example.com/a')).toBe('https://example.com/a')
    expect(linkTarget('example.com:8080/a')).toBe('https://example.com:8080/a')
    expect(linkTarget('anna@example.com')).toBe('mailto:anna@example.com')
    expect(linkTarget(' https://example.com ')).toBe('https://example.com')
    expect(linkTarget('  ')).toBeNull()
  })

  it('opens the link field with ⌘K on a Cyrillic layout', () => {
    render(<Host start="Hi" />)
    // A Russian layout reports the letter typed (л) as the key, and K as the physical key.
    fireEvent.keyDown(text(), { key: 'л', code: 'KeyK', keyCode: 75, metaKey: true })
    expect(screen.getByRole('form', { name: 'Link' })).toBeInTheDocument()
  })

  it('marks an empty editor with a class of its own', () => {
    render(<Host />)
    expect(text()).toHaveClass('rich-blank')
    // `empty` is the app's empty state, which would center the line and leave the caret nowhere to be seen.
    expect(text()).not.toHaveClass('empty')
    text().value = 'Hi'
    fireEvent.input(text())
    expect(text()).not.toHaveClass('rich-blank')
  })

  it('answers as a text area, in positions in its Markdown', () => {
    render(<Host start={'Hi **Anna**'} />)
    text().setSelectionRange(5, 9)
    expect([text().selectionStart, text().selectionEnd]).toEqual([5, 9])
    expect(text().textSelection).toEqual([3, 7])
    expect(text().text).toBe('Hi Anna')
    text().value = 'Changed'
    fireEvent.input(text())
    expect(text().value).toBe('Changed')
  })

  it('keeps a selection made before focus came', () => {
    vi.useFakeTimers()
    render(<Host start="Hello Anna. See you on Thursday." />)
    text().setSelectionRange(12, 31)
    fireEvent.focus(text())
    // Write with AI's text arrives while the selection waits to be put back.
    text().value = 'Dear Anna. See you on Thursday.'
    fireEvent.input(text())
    expect(() => vi.advanceTimersByTime(30)).not.toThrow()
    expect(text().value).toBe('Dear Anna. See you on Thursday.')
    expect([text().selectionStart, text().selectionEnd]).toEqual([11, 30])
    vi.useRealTimers()
  })
})
