import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Tooltip } from '../components/Tooltip'
import { useKeyHints } from './keyHints'
import { ToastLine, ToastProvider, useToasting } from './toast'

function Done() {
  const { notify } = useToasting()
  return (
    // As the list's row buttons do, it keeps its click from the row.
    <button title="Done  E" onClick={(e) => (e.stopPropagation(), notify('Marked done', true))}>
      Done
    </button>
  )
}

function Window() {
  return (
    <>
      <Done />
      <Tooltip onClicked={useKeyHints()} />
      <ToastLine undo={() => {}} undoKey="Z" />
    </>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  render(
    <ToastProvider>
      <Window />
    </ToastProvider>,
  )
})
afterEach(() => vi.useRealTimers())

const button = () => screen.getByRole('button', { name: 'Done' })
// A click with the pointer counts its clicks in `detail`; one from the keyboard has none.
const click = (detail = 1) => {
  fireEvent.pointerOver(button())
  fireEvent.click(button(), { detail })
  act(() => vi.advanceTimersByTime(0))
}
const toast = () => screen.queryByRole('status')?.textContent

it('says a control’s key once, the third time it is clicked, after the click’s own toast', () => {
  click()
  click()
  click(0)
  act(() => vi.advanceTimersByTime(5000))
  expect(toast()).toBeUndefined()
  click()
  expect(toast()).toContain('Marked done')
  act(() => vi.advanceTimersByTime(3500 + 180))
  expect(toast()).toBe('Done: press E next time.')
  act(() => vi.advanceTimersByTime(5180))
  click()
  act(() => vi.advanceTimersByTime(3680))
  expect(toast()).toBeUndefined()
})
