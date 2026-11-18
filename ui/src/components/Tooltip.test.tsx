import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Tooltip } from './Tooltip'

function Controls() {
  const [starred, setStarred] = useState(false)
  return (
    <>
      <button title="Done  E">Done</button>
      <button title="Search">
        <span>Search</span>
      </button>
      <button title={starred ? 'Unstar  S' : 'Star  S'} onClick={() => setStarred(true)}>
        Star
      </button>
      <iframe title="Message" />
      <p>Plain</p>
      <Tooltip />
    </>
  )
}

const tip = () => screen.queryByRole('tooltip')
const over = (element: Element, pointerType = 'mouse') => fireEvent.pointerOver(element, { pointerType })
const out = (element: Element, to: Element | null) => fireEvent.pointerOut(element, { relatedTarget: to })
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
  render(<Controls />)
})

describe('Tooltip', () => {
  it('does not show any while a menu is open', async () => {
    const menu = document.body.appendChild(document.createElement('div'))
    menu.setAttribute('role', 'menu')
    over(screen.getByText('Done'))
    await wait(1000)
    expect(tip()).toBeNull()
    menu.remove()
    out(screen.getByText('Done'), screen.getByText('Plain'))
    over(screen.getByText('Done'))
    await wait(300)
    expect(tip()).toHaveTextContent('Done')
  })

  it('goes when a right-click opens a menu', async () => {
    const done = screen.getByText('Done')
    over(done)
    await wait(300)
    fireEvent.contextMenu(done)
    expect(tip()).toBeNull()
  })

  it('shows a control’s title with its key after a short rest', async () => {
    const done = screen.getByText('Done')
    over(done)
    await wait(299)
    expect(tip()).toBeNull()
    await wait(1)
    expect(tip()).toHaveTextContent('DoneE')
    expect(tip()?.querySelector('kbd')).toHaveTextContent('E')
  })

  it('shows a title without a key alone', async () => {
    over(screen.getByText('Search'))
    await wait(300)
    expect(tip()).toHaveTextContent('Search')
    expect(tip()?.querySelector('kbd')).toBeNull()
  })

  it('borrows the title while hovered, so the browser shows no tip of its own, and gives it back', async () => {
    const done = screen.getByText('Done')
    over(done)
    expect(done).not.toHaveAttribute('title')
    await wait(300)
    out(done, screen.getByText('Plain'))
    expect(tip()).toBeNull()
    expect(done).toHaveAttribute('title', 'Done  E')
  })

  it('stays while the pointer moves within the control', async () => {
    const search = screen.getByTitle('Search')
    over(search)
    await wait(300)
    const inner = screen.getByText('Search', { selector: 'button span' })
    out(search, inner)
    over(inner)
    expect(tip()).toHaveTextContent('Search')
    expect(search).not.toHaveAttribute('title')
  })

  it('shows the next control’s tip at once right after one closed', async () => {
    const done = screen.getByText('Done')
    const star = screen.getByText('Star')
    over(done)
    await wait(300)
    out(done, star)
    over(star)
    await wait(0)
    expect(tip()).toHaveTextContent('StarS')
  })

  it('waits again once the last tip closed a while ago', async () => {
    const done = screen.getByText('Done')
    const star = screen.getByText('Star')
    over(done)
    await wait(300)
    out(done, screen.getByText('Plain'))
    await wait(500)
    over(star)
    await wait(0)
    expect(tip()).toBeNull()
    await wait(300)
    expect(tip()).toHaveTextContent('StarS')
  })

  it('goes away on a click or a key', async () => {
    const done = screen.getByText('Done')
    over(done)
    await wait(300)
    fireEvent.pointerDown(done)
    expect(tip()).toBeNull()
    over(screen.getByText('Star'))
    await wait(300)
    fireEvent.keyDown(document.body, { key: 'e' })
    expect(tip()).toBeNull()
  })

  it('never shows if a click comes first', async () => {
    const done = screen.getByText('Done')
    over(done)
    fireEvent.pointerDown(done)
    await wait(300)
    expect(tip()).toBeNull()
  })

  it('leaves touch and frames alone', async () => {
    const done = screen.getByText('Done')
    over(done, 'touch')
    await wait(300)
    expect(tip()).toBeNull()
    expect(done).toHaveAttribute('title', 'Done  E')
    const frame = screen.getByTitle('Message')
    over(frame)
    await wait(300)
    expect(tip()).toBeNull()
    expect(frame).toHaveAttribute('title', 'Message')
  })

  it('follows a title React changes while it is borrowed, and gives back the new one', async () => {
    const star = screen.getByText('Star')
    over(star)
    await wait(300)
    fireEvent.click(star)
    await wait(0)
    expect(tip()).toHaveTextContent('UnstarS')
    expect(star).not.toHaveAttribute('title')
    out(star, screen.getByText('Plain'))
    expect(star).toHaveAttribute('title', 'Unstar  S')
  })

  it('gives the title back when the window loses focus', async () => {
    const done = screen.getByText('Done')
    over(done)
    await wait(300)
    fireEvent.blur(window)
    expect(tip()).toBeNull()
    expect(done).toHaveAttribute('title', 'Done  E')
  })
})
