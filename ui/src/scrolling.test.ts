import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scrollBox } from './scrolling'

function box(at = 1000) {
  const el = document.createElement('div')
  Object.defineProperties(el, { clientHeight: { value: 500 }, scrollHeight: { value: 3000 } })
  el.scrollTop = at
  return el
}

const frames = (n: number) => vi.advanceTimersByTime(16 * n)

describe('scrolling a box', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
    window.matchMedia = vi.fn().mockReturnValue({ matches: true })
  })
  afterEach(() => vi.useRealTimers())

  it('glides to where it is going', () => {
    const el = box()
    scrollBox(el, 'page-down')
    frames(1)
    expect(el.scrollTop).toBeGreaterThan(1000)
    expect(el.scrollTop).toBeLessThan(1425)
    frames(60)
    expect(el.scrollTop).toBe(1425)
  })

  it('goes on from where it is headed as a held key repeats, and stops there', () => {
    const el = box()
    for (let i = 0; i < 30; i++) (scrollBox(el, 'scroll-down'), frames(2))
    expect(el.scrollTop).toBeGreaterThan(1000 + 30 * 40 - 200)
    frames(60)
    expect(el.scrollTop).toBe(1000 + 30 * 40)
  })

  it('aims no further than either end', () => {
    const el = box()
    scrollBox(el, 'scroll-end')
    scrollBox(el, 'scroll-down')
    scrollBox(el, 'scroll-up')
    frames(60)
    expect(el.scrollTop).toBe(2460)
  })

  it('gives way to scrolling by other means', () => {
    const el = box()
    scrollBox(el, 'page-down')
    frames(1)
    el.scrollTop = 400
    frames(60)
    expect(el.scrollTop).toBe(400)
    scrollBox(el, 'scroll-down')
    frames(60)
    expect(el.scrollTop).toBe(440)
  })

  it('jumps with reduced motion', () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false })
    const el = box()
    scrollBox(el, 'page-down')
    expect(el.scrollTop).toBe(1425)
  })
})
