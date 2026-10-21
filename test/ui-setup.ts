import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// The whole app renders in some tests; on a busy machine that can take longer than the default second to settle.
configure({ asyncUtilTimeout: 5000 })

// What jsdom leaves out and the UI uses.
Element.prototype.scrollIntoView = function () {}
class NoIntersections {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
}
// Set for good rather than stubbed, so tests that unstub their own globals keep it.
globalThis.IntersectionObserver ??= NoIntersections as unknown as typeof IntersectionObserver

// Real timers first, so a test that failed with fake ones cannot leave them to the next.
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})
