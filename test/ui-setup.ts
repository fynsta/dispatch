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
// The light scheme, as on a Mac set to it; a test of the dark one stubs matchMedia.
window.matchMedia ??= (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList

// A Mac, whichever system the tests run on: keys show as ⌘K, and words say "this Mac". keys.test.ts tries the others.
Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })

// Real timers first, so a test that failed with fake ones cannot leave them to the next.
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})
