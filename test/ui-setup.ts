import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import { forgetCached } from '../ui/src/cached'

configure({ asyncUtilTimeout: process.env.CI ? 20_000 : 5000 })

Element.prototype.scrollIntoView = function () {}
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
globalThis.IntersectionObserver ??= NoIntersections as unknown as typeof IntersectionObserver
window.matchMedia ??= (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
document.head.append(Object.assign(document.createElement('style'), { textContent: '.rich-text { white-space: pre-wrap }' }))

Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })

const { holdComposingKeys } = await import('../ui/src/keys')
holdComposingKeys(window)

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  localStorage.clear()
  forgetCached()
})
