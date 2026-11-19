import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToastLine, ToastProvider, useToasting, type Toasting } from './toast'

let toasting: Toasting
function Grab() {
  toasting = useToasting()
  return null
}

beforeEach(() => {
  vi.useFakeTimers()
  render(
    <ToastProvider>
      <Grab />
      <ToastLine undo={() => {}} undoKey="Z" />
    </ToastProvider>,
  )
})
afterEach(() => vi.useRealTimers())

it('fades out before it goes', () => {
  act(() => toasting.notify('Archived', false, 1000))
  expect(screen.getByRole('status')).not.toHaveClass('leaving')
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.getByRole('status')).toHaveClass('leaving')
  act(() => vi.advanceTimersByTime(180))
  expect(screen.queryByRole('status')).toBeNull()
})

it('flies a paper plane in for sent mail', () => {
  act(() => toasting.notifySent('Sent'))
  expect(screen.getByRole('status').querySelector('.toast-plane')).not.toBeNull()
  act(() => toasting.notify('Archived'))
  expect(screen.getByRole('status').querySelector('.toast-plane')).toBeNull()
})
