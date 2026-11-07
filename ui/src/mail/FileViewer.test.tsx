import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FileViewer } from './FileViewer'
import type { Summary } from '../../../server/api/mail.js'

const summary = { accountId: 'a1', folder: 'INBOX', uid: 7 } as Summary
const files = [
  { index: 0, filename: 'report.pdf', contentType: 'application/pdf', size: 2048 },
  { index: 2, filename: 'prices.csv', contentType: 'text/csv', size: 10 },
  { index: 3, filename: 'beach.jpg', contentType: 'image/jpeg', size: 4096 },
]

afterEach(() => vi.unstubAllGlobals())

describe('a file shown in the window', () => {
  it('shows a PDF in a frame, asking the server to show rather than save it', () => {
    render(<FileViewer summary={summary} files={files} at={0} onClose={() => {}} />)
    expect(screen.getByTitle('report.pdf')).toHaveAttribute('src', '/api/attachment?account=a1&folder=INBOX&uid=7&index=0&view=1')
    expect(screen.getByText('1 of 3')).toBeInTheDocument()
  })

  it('goes to the other files with ← and →, round', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('a,b\n1,2')))
    render(<FileViewer summary={summary} files={files} at={0} onClose={() => {}} />)
    const dialog = screen.getByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(await screen.findByText(/a,b/)).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(screen.getByRole('img', { name: 'beach.jpg' })).toHaveAttribute('src', expect.stringContaining('index=3'))
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(screen.getByTitle('report.pdf')).toBeInTheDocument()
  })

  it('closes with Space, as Quick Look does, and saves with its button', () => {
    const onClose = vi.fn()
    render(<FileViewer summary={summary} files={files.slice(2)} at={0} onClose={onClose} />)
    expect(screen.queryByText(/of/)).toBeNull()
    expect(screen.getByRole('link', { name: 'Save…' })).toHaveAttribute('download', 'beach.jpg')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: ' ' })
    expect(onClose).toHaveBeenCalled()
  })
})
