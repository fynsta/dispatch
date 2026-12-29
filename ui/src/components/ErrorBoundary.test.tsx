import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

afterEach(() => vi.restoreAllMocks())

it('offers to try again in place of what broke, and reports the error', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const reported = vi.fn()
  vi.stubGlobal('reportError', reported)
  const error = new TypeError('cannot read trim')
  let breaks = true
  const Page = () => {
    if (breaks) throw error
    return <p>Inbox</p>
  }
  render(
    <ErrorBoundary>
      <Page />
    </ErrorBoundary>,
  )
  expect(screen.getByRole('alert')).toHaveTextContent('Dispatch couldn’t show this window.')
  expect(reported).toHaveBeenCalledWith(error)
  breaks = false
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(screen.getByText('Inbox')).toBeVisible()
  vi.unstubAllGlobals()
})
