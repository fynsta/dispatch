import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeCard } from './Code'

afterEach(() => vi.unstubAllGlobals())

describe('a message’s one-time code', () => {
  it('shows a character to a box, and copies the code at a click', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    render(<CodeCard code="724403" />)
    const note = screen.getByRole('note', { name: 'Code 724403' })
    expect(note.querySelectorAll('.code-chars span')).toHaveLength(6)
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument())
    expect(writeText).toHaveBeenCalledWith('724403')
  })
})
