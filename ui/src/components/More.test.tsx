import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { titled } from '../keys'
import { More, spilled } from './More'

it('holds what its row left out, with their keys and a tick on what is on, and presses the one picked', () => {
  const attach = vi.fn()
  render(
    <div>
      <button aria-label="Later" title={titled('Send later', '⇧⌘↵')} />
      <button aria-label="Attach" title="Attach files" data-spilled="" onClick={attach} />
      <button aria-label="Receipt" title={titled('Ask for a read receipt', '⇧⌘R')} aria-pressed="true" data-spilled="" />
      <More className="action" size={15} of={spilled} />
    </div>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  expect([...screen.getByRole('menu').querySelectorAll('button')].map((item) => [item.textContent, item.getAttribute('aria-checked')])).toEqual([
    ['Attach', null],
    ['Receipt⇧⌘R', 'true'],
  ])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Attach' }))
  expect(attach).toHaveBeenCalledOnce()
})
