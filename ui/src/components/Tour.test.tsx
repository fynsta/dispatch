import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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

  it('ends with Esc, unless Esc closes or leaves something the window shows', async () => {
    const onClose = vi.fn()
    render(<Tour steps={[{ title: 'First', text: 'A step' }, { title: 'Second', text: 'Another' }]} onClose={onClose} />)
    await screen.findByRole('dialog', { name: 'First' })
    // Going back from a conversation, as the window's keys do, takes Esc for itself.
    window.addEventListener('keydown', (e) => e.preventDefault(), { once: true })
    fireEvent.keyDown(window, { key: 'Escape' })
    await new Promise((r) => setTimeout(r, 10))
    expect(onClose).not.toHaveBeenCalled()
    // A sheet over the window, such as a picker the step asked for, closes first.
    const sheet = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'scrim' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    await new Promise((r) => setTimeout(r, 10))
    expect(onClose).not.toHaveBeenCalled()
    sheet.remove()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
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
