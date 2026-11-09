import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Avatar, forgetMissingPictures } from './Avatar'

afterEach(cleanup)

describe('an avatar', () => {
  it('does not ask again for the picture of someone it found none for', () => {
    forgetMissingPictures()
    const person = { name: 'Anna Schmidt', address: 'anna@example.com' }
    const first = render(<Avatar person={person} />)
    fireEvent.error(first.container.querySelector('img')!)
    first.unmount()
    // Another list showing her, or the same one again, has her initials alone.
    const again = render(<Avatar person={person} />)
    expect(again.container.querySelector('img')).toBeNull()
    expect(again.container.querySelector('.avatar')).toHaveTextContent('AS')
    again.unmount()
    // Others are asked for as before, and everyone again after ten minutes.
    expect(render(<Avatar person={{ name: 'Ben', address: 'ben@example.com' }} />).container.querySelector('img')).not.toBeNull()
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] })
    expect(render(<Avatar person={person} />).container.querySelector('img')).not.toBeNull()
    vi.useRealTimers()
    forgetMissingPictures()
  })

  it('shows a picture it has shown before at once, without fading it in again', () => {
    const person = { name: 'Clara Diaz', address: 'clara@example.com' }
    const first = render(<Avatar person={person} />)
    fireEvent.load(first.container.querySelector('img')!)
    first.unmount()
    expect(render(<Avatar person={person} />).container.querySelector('img')).toHaveClass('loaded')
  })
})
