import { fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Dialog } from './components/Dialog'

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

it('leaves nothing behind with reduced motion', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  render(<Typed />).unmount()
  expect(document.querySelector('.fading-out')).toBeNull()
})
