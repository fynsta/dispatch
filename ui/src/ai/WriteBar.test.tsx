import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { WriteBar } from './WriteBar'

it('leaves the keys of an input method’s composition to it, as ↵ taking a candidate', () => {
  const onAsk = vi.fn()
  const onClose = vi.fn()
  render(<WriteBar mode="new" running={false} error={null} onAsk={onAsk} onClose={onClose} />)
  const field = screen.getByRole('textbox', { name: 'What should it say?' })
  fireEvent.change(field, { target: { value: 'お礼を' } })
  // As Chromium sends them with an input method: isComposing, and keyCode 229 whatever the key (fireEvent sends neither unless told).
  for (const key of ['Enter', 'Escape']) fireEvent.keyDown(field, { key, isComposing: true, keyCode: 229 })
  expect(onAsk).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'Enter', keyCode: 13 })
  expect(onAsk).toHaveBeenCalledWith('お礼を')
})
