import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Empty, EmptyArt, emptyKindOf, type EmptyKind } from './EmptyArt'

const KINDS: EmptyKind[] = ['inbox', 'drafts', 'sent', 'done', 'spam', 'trash', 'snoozed', 'starred', 'folder', 'search', 'people', 'calendar', 'tasks']

describe('the drawings of empty lists', () => {
  it('draws every kind, hidden from a screen reader, which has the line under it', () => {
    for (const kind of KINDS) {
      const { container, unmount } = render(<EmptyArt kind={kind} />)
      const svg = container.querySelector('svg')!
      expect(svg).toHaveAttribute('aria-hidden', 'true')
      expect(svg.querySelectorAll('path, rect, circle').length).toBeGreaterThan(3)
      unmount()
    }
  })

  it('puts the line under the drawing', () => {
    const { container } = render(<Empty kind="sent">Sent is empty.</Empty>)
    expect(screen.getByText('Sent is empty.')).toBeInTheDocument()
    expect(container.querySelector('.empty-art')).toHaveAttribute('data-kind', 'sent')
  })

  it('picks the drawing by the folder’s role, an open folder for any other', () => {
    expect(emptyKindOf('inbox')).toBe('inbox')
    expect(emptyKindOf('archive')).toBe('done')
    expect(emptyKindOf('trash')).toBe('trash')
    expect(emptyKindOf('all')).toBe('folder')
    expect(emptyKindOf(undefined)).toBe('folder')
    expect(emptyKindOf(null)).toBe('folder')
  })
})
