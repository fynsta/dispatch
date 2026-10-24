import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Tour } from './Tour'

afterEach(() => vi.restoreAllMocks())

describe('Tour', () => {
  it('lets go of the last step’s box at a step that points at nothing', async () => {
    // jsdom lays nothing out, so the button gets a place of its own.
    document.body.innerHTML = '<button id="here">Here</button>'
    vi.spyOn(document.getElementById('here')!, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 50, width: 40, height: 20, right: 140, bottom: 70, x: 100, y: 50, toJSON: () => ({}) })
    render(
      <Tour
        steps={[
          { target: '#here', title: 'Pointed', text: 'At the button' },
          { title: 'Alone', text: 'In the middle' },
        ]}
        onClose={() => {}}
      />,
    )
    await screen.findByRole('dialog', { name: 'Pointed' })
    expect((document.querySelector('.tour-hole') as HTMLElement).style.width).toBe('52px')
    expect(document.querySelector('.tour-pointer')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('dialog', { name: 'Alone' })
    expect((document.querySelector('.tour-hole') as HTMLElement).style.width).toBe('0px')
    expect(document.querySelector('.tour-pointer')).toBeNull()
  })

  it('goes past an optional step whose target isn’t there without showing it', async () => {
    render(
      <Tour
        steps={[
          { target: '#nowhere', title: 'Missing', text: 'Points at nothing', optional: true },
          { title: 'Next', text: 'After it' },
        ]}
        onClose={() => {}}
      />,
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('dialog', { name: 'Missing' })).toBeNull()
    expect(await screen.findByRole('dialog', { name: 'Next' }, { timeout: 3000 })).toBeInTheDocument()
  })

  it('shows a step only once what it asks about has come', async () => {
    let come = false
    render(<Tour steps={[{ title: 'Waiting', text: 'For it', ready: () => come }]} onClose={() => {}} />)
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('dialog')).toBeNull()
    come = true
    expect(await screen.findByRole('dialog', { name: 'Waiting' })).toBeInTheDocument()
  })
})
