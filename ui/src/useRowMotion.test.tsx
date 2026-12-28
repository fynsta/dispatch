import { render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useRowMotion } from './useRowMotion'

function Rows({ ids }: { ids: string[] }) {
  const rows = useRef<HTMLDivElement>(null)
  const ghosts = useRef<HTMLDivElement>(null)
  useRowMotion(rows, ghosts, ids)
  return (
    <div ref={rows}>
      <div className="ghosts" ref={ghosts} />
      {ids.map((id) => (
        <div key={id} data-id={id}>
          {id}
        </div>
      ))}
    </div>
  )
}

const animate = vi.fn(() => ({ onfinish: null }) as unknown as Animation)
beforeEach(() => {
  Element.prototype.animate = animate
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: no-preference)' }))
})
afterEach(() => {
  delete (Element.prototype as Partial<Element>).animate
  vi.unstubAllGlobals()
  animate.mockClear()
})

it('slides a row that leaves away from where it was', () => {
  const { container, rerender } = render(<Rows ids={['a', 'b', 'c']} />)
  rerender(<Rows ids={['a', 'c']} />)
  const ghosts = container.querySelector('.ghosts')!
  expect(ghosts.textContent).toBe('b')
  expect(ghosts.firstElementChild?.hasAttribute('data-id')).toBe(false)
  expect(animate).toHaveBeenCalledOnce()
})

it('does not glide a row again when the list changes mid-glide', () => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const at = this.dataset.id ? [...this.parentElement!.querySelectorAll('[data-id]')].indexOf(this) * 60 + parseFloat(this.style.translate.split(' ')[1] ?? '0') : 0
    return { top: at, left: 0, width: 100 } as DOMRect
  })
  const { container, rerender } = render(<Rows ids={['a', 'b']} />)
  container.querySelector<HTMLElement>('[data-id="b"]')!.style.translate = '0px 4px'
  rerender(<Rows ids={['a', 'b']} />)
  expect(animate).not.toHaveBeenCalled()
})

it('measures no row while the list stays the same', () => {
  const ids = ['a', 'b', 'c']
  const { rerender } = render(<Rows ids={ids} />)
  const measured = vi.spyOn(Element.prototype, 'getBoundingClientRect')
  rerender(<Rows ids={ids} />)
  expect(measured).not.toHaveBeenCalled()
})

it('moves nothing when most of the list is new', () => {
  const { container, rerender } = render(<Rows ids={['a', 'b', 'c']} />)
  rerender(<Rows ids={['a', 'x', 'y', 'z']} />)
  expect(container.querySelector('.ghosts')!.childElementCount).toBe(0)
  expect(animate).not.toHaveBeenCalled()
})
