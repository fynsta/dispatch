import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useRising } from './useRising'

function Count({ n }: { n: number }) {
  const { rising, settled } = useRising(n)
  return (
    <span data-testid="count" className={rising ? 'bumping' : ''} onAnimationEnd={settled}>
      {n}
    </span>
  )
}

it('bumps only as the value goes up', () => {
  const { rerender } = render(<Count n={2} />)
  const count = () => screen.getByTestId('count')
  expect(count()).not.toHaveClass('bumping')
  rerender(<Count n={3} />)
  expect(count()).toHaveClass('bumping')
  rerender(<Count n={1} />)
  expect(count()).not.toHaveClass('bumping')
})
