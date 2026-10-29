import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Keys, keymapOf } from '../keys'
import { fitting, PickAll } from './Toolbar'

describe('the box that picks every conversation', () => {
  it('shows the key Select all has, as it is set', () => {
    const { rerender } = render(<PickAll picked={0} total={3} onPick={() => {}} onClear={() => {}} />)
    expect(screen.getByRole('checkbox')).toHaveAttribute('title', 'Select all  ⌘A')
    rerender(
      <Keys.Provider value={keymapOf({ 'select-all': ['⌘B'] })}>
        <PickAll picked={0} total={3} onPick={() => {}} onClear={() => {}} />
      </Keys.Provider>,
    )
    expect(screen.getByRole('checkbox')).toHaveAttribute('title', 'Select all  ⌘B')
    rerender(
      <Keys.Provider value={keymapOf({ 'select-all': [] })}>
        <PickAll picked={0} total={3} onPick={() => {}} onClear={() => {}} />
      </Keys.Provider>,
    )
    expect(screen.getByRole('checkbox')).toHaveAttribute('title', 'Select all')
  })
})

/** A toolbar 36px a button, each group a button less as `data-crowded` leaves it out, the search field what is left. */
function Top({ buttons }: { buttons: number }) {
  return (
    <header ref={fitting} className="top" data-buttons={buttons}>
      <div className="actions" />
      <div className="search-field" />
    </header>
  )
}

let width = 1000
let resized: () => void = () => {}

/** jsdom lays nothing out: the widths here are what a window this wide would measure. */
function lay() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(fit: () => void) {
        resized = fit
      }
      observe() {}
      disconnect() {}
    },
  )
  const top = () => document.querySelector<HTMLElement>('.top')!
  const shown = () => Number(top().dataset.buttons) - Number(top().dataset.crowded ?? 0)
  const measure = (el: Element, client: boolean) => {
    if (el.classList.contains('top')) return width
    if (el.classList.contains('actions')) return shown() * 36
    return client ? width - shown() * 36 : 0
  }
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return measure(this, false)
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return measure(this, true)
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  width = 1000
})

describe('fitting the toolbar', () => {
  it('leaves nothing out where the search field has its room', () => {
    lay()
    render(<Top buttons={10} />)
    expect(document.querySelector('.top')).toHaveAttribute('data-crowded', '0')
  })

  it('leaves out groups in turn as the window narrows, and brings them back as it widens', () => {
    lay()
    render(<Top buttons={10} />)
    width = 590
    act(resized)
    // 590 less 10 buttons leaves the search field under 240, and more once a group has gone.
    expect(document.querySelector('.top')).toHaveAttribute('data-crowded', '1')
    width = 400
    act(resized)
    expect(document.querySelector('.top')).toHaveAttribute('data-crowded', '3')
    width = 1000
    act(resized)
    expect(document.querySelector('.top')).toHaveAttribute('data-crowded', '0')
  })
})
