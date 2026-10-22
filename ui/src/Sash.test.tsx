import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Sash } from './Sash'

describe('Sash', () => {
  it('lets go when it goes away while dragged, rather than keep the pointer in its shape', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(288)
    const onDone = vi.fn()
    const { rerender } = render(
      <div>
        <Sash label="day" sizes="after" min={240} max={480} onSize={() => {}} onDone={onDone} />
        <aside />
      </div>,
    )
    const edge = screen.getByRole('separator', { name: 'Resize the day' })
    fireEvent.pointerDown(edge, { button: 0, clientX: 500 })
    fireEvent.pointerMove(edge, { clientX: 400 })
    expect(document.documentElement.dataset.dragging).toBe('across')
    rerender(
      <div>
        <aside />
      </div>,
    )
    expect(document.documentElement.dataset.dragging).toBeUndefined()
    expect(onDone).toHaveBeenCalledWith(388)
  })
})
