import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// The whole app renders in some tests; on a busy machine that can take longer than the default second to settle, and
// on GitHub's Windows runner, fifteen times as long as on a Mac, longer than five.
configure({ asyncUtilTimeout: process.env.CI ? 20_000 : 5000 })

// What jsdom leaves out and the UI uses.
Element.prototype.scrollIntoView = function () {}
// The composer's editor (ProseMirror) measures the caret to keep it in view; nothing is laid out here.
const nowhere = () => ({ x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON() {} }) as DOMRect
Range.prototype.getBoundingClientRect = nowhere
Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
document.elementFromPoint ??= () => null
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
// No stylesheet is loaded; the editor's white-space, which ProseMirror checks for, is composer.css's.
document.head.append(Object.assign(document.createElement('style'), { textContent: '.rich-text { white-space: pre-wrap }' }))

// A Mac, whichever system the tests run on: keys show as ⌘K, and words say "this Mac". keys.test.ts tries the others.
Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })

// Real timers first, so a test that failed with fake ones cannot leave them to the next.
afterEach(() => {
  vi.useRealTimers()
  cleanup()
  // What the window keeps (stored.ts), such as the place each section was left at, doesn't carry into the next test.
  localStorage.clear()
})
