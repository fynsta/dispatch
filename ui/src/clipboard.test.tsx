import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ToastLine, ToastProvider } from './app/toast'
import { toClipboard } from './clipboard'

afterEach(() => vi.unstubAllGlobals())

it('says so when the copy fails', async () => {
  // Chromium refuses to write while the window lacks focus.
  const writeText = vi.fn(() => Promise.reject(new DOMException('Document is not focused.', 'NotAllowedError')))
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  render(
    <ToastProvider>
      <ToastLine />
    </ToastProvider>,
  )
  expect(await toClipboard('724403')).toBe(false)
  expect(await screen.findByText(/^Couldn’t copy/)).toHaveAttribute('role', 'status')
})
