import { describe, expect, it } from 'vitest'
import { continueList, link, toggleLines, wrap, type Edit } from './markdown'

/** The text after an edit, with the selection shown as [ and ], or | for the caret. */
function after(text: string, { from, to, insert, select: [start, end] }: Edit) {
  const changed = text.slice(0, from) + insert + text.slice(to)
  return start === end ? `${changed.slice(0, start)}|${changed.slice(start)}` : `${changed.slice(0, start)}[${changed.slice(start, end)}]${changed.slice(end)}`
}

describe('wrap', () => {
  it('marks the selection, keeping it selected', () => {
    expect(after('Say hello', wrap('Say hello', 4, 9, '**'))).toBe('Say **[hello]**')
  })

  it('puts the caret between the marks when nothing is selected', () => {
    expect(after('Say ', wrap('Say ', 4, 4, '*'))).toBe('Say *|*')
  })

  it('takes the marks away again, around the selection or in it', () => {
    expect(after('Say **hello**', wrap('Say **hello**', 6, 11, '**'))).toBe('Say [hello]')
    expect(after('Say **hello**', wrap('Say **hello**', 4, 13, '**'))).toBe('Say [hello]')
  })

  it('makes bold text italic too, rather than taking its marks for italic ones', () => {
    expect(after('**hi**', wrap('**hi**', 2, 4, '*'))).toBe('***[hi]***')
    expect(after('***hi***', wrap('***hi***', 3, 5, '*'))).toBe('**[hi]**')
  })
})

describe('link', () => {
  it('links the selected words, the caret where the address goes', () => {
    expect(after('the plan', link('the plan', 0, 8))).toBe('[the plan](|)')
  })

  it('takes a selected address for the link, the caret where the words go', () => {
    expect(after('https://example.com', link('https://example.com', 0, 19))).toBe('[|](https://example.com)')
  })
})

describe('toggleLines', () => {
  it('makes the selected lines a list, and plain lines again', () => {
    const text = 'Bring:\nbread\nwine'
    expect(after(text, toggleLines(text, 8, 15, 'bullets'))).toBe('Bring:\n[- bread\n- wine]')
    expect(after('- bread\n- wine', toggleLines('- bread\n- wine', 0, 14, 'bullets'))).toBe('[bread\nwine]')
  })

  it('numbers the lines, also those in a list already', () => {
    expect(after('- bread\n- wine', toggleLines('- bread\n- wine', 0, 14, 'numbers'))).toBe('[1. bread\n2. wine]')
  })

  it('quotes the line the caret is in, the caret staying in its text', () => {
    expect(after('one\ntwo', toggleLines('one\ntwo', 5, 5, 'quote'))).toBe('one\n> t|wo')
    expect(after('one\n> two', toggleLines('one\n> two', 7, 7, 'quote'))).toBe('one\nt|wo')
  })
})

describe('continueList', () => {
  it('starts the next item, numbered on', () => {
    expect(after('- bread', continueList('- bread', 7)!)).toBe('- bread\n- |')
    expect(after('  9. nine', continueList('  9. nine', 9)!)).toBe('  9. nine\n  10. |')
  })

  it('ends the list in an empty item', () => {
    expect(after('- bread\n- ', continueList('- bread\n- ', 10)!)).toBe('- bread\n|')
  })

  it('does nothing outside a list', () => {
    expect(continueList('Hello', 5)).toBeUndefined()
    expect(continueList('-- \nFynn', 3)).toBeUndefined()
  })
})
