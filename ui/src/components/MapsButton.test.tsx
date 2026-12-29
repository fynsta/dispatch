import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Abilities, NO_ABILITIES } from '../abilities'
import { MapsButton } from './MapsButton'

afterEach(() => vi.unstubAllGlobals())

it('shows a place on Google Maps in a new tab, in a browser', () => {
  const open = vi.fn()
  vi.stubGlobal('open', open)
  render(
    <Abilities.Provider value={{ ...NO_ABILITIES, tab: true }}>
      <MapsButton place=" Café Rosa, Mainz ">Café Rosa</MapsButton>
    </Abilities.Provider>,
  )
  const button = screen.getByRole('button', { name: 'Café Rosa' })
  expect(button).toHaveAttribute('title', 'Show on Google Maps')
  fireEvent.click(button)
  expect(open).toHaveBeenCalledWith('https://www.google.com/maps/search/?api=1&query=Caf%C3%A9%20Rosa%2C%20Mainz', '_blank', 'noopener,noreferrer')
})
