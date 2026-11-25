import { fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Dialog } from './components/Dialog'
import { fadesOut } from './fadesOut'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: no-preference)' }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const Typed = () => (
  <Dialog label="Find" className="palette" onClose={() => {}}>
    <input aria-label="Query" />
  </Dialog>
)

it('leaves a closed dialog fading where it was, as it was typed in', () => {
  const { getByLabelText, unmount } = render(<Typed />)
  fireEvent.change(getByLabelText('Query'), { target: { value: 'invoices' } })
  unmount()
  const ghost = document.querySelector<HTMLElement>('.scrim.fading-out')!
  expect(ghost.inert).toBe(true)
  expect(ghost.querySelector('input')!.value).toBe('invoices')
  expect(ghost.hasAttribute('role')).toBe(false)
  vi.advanceTimersByTime(250)
  expect(document.querySelector('.fading-out')).toBeNull()
})

it('fades a popover out where it was, without its ids and names', () => {
  function Field({ open }: { open: boolean }) {
    return (
      <form className="field">
        {open && (
          <ul ref={fadesOut} id="choices">
            <li id="choice-0">
              <input name="pick" />
            </li>
          </ul>
        )}
      </form>
    )
  }
  const { container, rerender } = render(<Field open />)
  rerender(<Field open={false} />)
  const ghost = container.querySelector('.field > .fading-out')!
  expect(ghost).not.toBeNull()
  expect(ghost.querySelectorAll('[id], [name]')).toHaveLength(0)
  expect(ghost.id).toBe('')
})

it('leaves nothing behind with reduced motion', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  render(<Typed />).unmount()
  expect(document.querySelector('.fading-out')).toBeNull()
})
