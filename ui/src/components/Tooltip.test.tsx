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
      <span style={{ textOverflow: 'ellipsis' }}>Jan Fabig | Advisory Board</span>
      <button title="Show in People" style={{ textOverflow: 'ellipsis' }}>
        Lena Hofmann | Advisory Board
      </button>
      <span title="" style={{ textOverflow: 'ellipsis' }}>
        Thanks for the notes from Tuesday
      </span>
      <a href="https://teams.example.com/l/meetup/42">Teams</a>
      <a href="https://example.com/">https://example.com/</a>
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

  it('borrows the title while hovered, and gives it back', async () => {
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

  it('follows a title React changes while it is borrowed', async () => {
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

  it('shows text that is cut off in full', async () => {
    const name = screen.getByText('Jan Fabig | Advisory Board')
    over(name)
    await wait(300)
    expect(tip()).toBeNull()
    out(name, screen.getByText('Plain'))
    Object.defineProperty(name, 'scrollWidth', { value: 200 })
    over(name)
    await wait(300)
    expect(tip()).toHaveTextContent('Jan Fabig | Advisory Board')
  })

  it('shows cut-off text in place of the title', async () => {
    const name = screen.getByText('Lena Hofmann | Advisory Board')
    Object.defineProperty(name, 'scrollWidth', { value: 200 })
    over(name)
    await wait(300)
    expect(tip()).toHaveTextContent('Lena Hofmann | Advisory Board')
  })

  it('shows none for cut-off text with an empty title', async () => {
    const preview = screen.getByText('Thanks for the notes from Tuesday')
    Object.defineProperty(preview, 'scrollWidth', { value: 200 })
    over(preview)
    await wait(300)
    expect(tip()).toBeNull()
  })

  it('shows where a link leads unless its text says it', async () => {
    over(screen.getByText('Teams'))
    await wait(300)
    expect(tip()).toHaveTextContent('https://teams.example.com/l/meetup/42')
    out(screen.getByText('Teams'), screen.getByText('Plain'))
    over(screen.getByText('https://example.com/'))
    await wait(300)
    expect(tip()).toBeNull()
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
