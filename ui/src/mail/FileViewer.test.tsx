import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { highlights } from '../../../test/highlights'
import { standIn } from '../../../test/stand-in'
import { FileViewer, shownFiles } from './FileViewer'
import * as pdf from './pdf'
import * as pdfPages from '../../../server/mail/pdfPages.ts'
import * as saving from '../files'
import * as toast from '../toast'
import { mac } from '../platform'
import type { Summary } from '../../../server/api/mail.ts'

const summary = { accountId: 'a1', folder: 'INBOX', uid: 7 } as Summary
const files = shownFiles(summary, [
  { index: 0, filename: 'report.pdf', contentType: 'application/pdf', size: 2048 },
  { index: 1, filename: 'Budget.xlsx', contentType: 'application/vnd.ms-excel', size: 512 },
  { index: 2, filename: 'prices.csv', contentType: 'text/csv', size: 10 },
  { index: 3, filename: 'beach.jpg', contentType: 'image/jpeg', size: 4096 },
])

function laidOut(img: HTMLElement) {
  const box = img.parentElement!
  Object.defineProperties(img, { naturalWidth: { value: 2000 }, naturalHeight: { value: 1000 } })
  Object.defineProperties(box, { clientWidth: { value: 800 }, clientHeight: { value: 600 } })
  img.getBoundingClientRect = () => {
    const width = parseFloat(img.style.width) || 800
    return { left: 0, top: 0, width, height: width / 2 } as DOMRect
  }
  return box
}

vi.mock('./pdf', { spy: true })
vi.mock('../../../server/mail/pdfPages.ts', { spy: true })
vi.mock('../files', { spy: true })
vi.mock('../toast', { spy: true })

const command = (key: string) => ({ key, metaKey: mac, ctrlKey: !mac })
const drawn: number[] = []
const watched = new Map<Element, (entries: { isIntersecting: boolean }[]) => void>()
const scrolled = (page: Element, near: boolean) => act(() => watched.get(page)!([{ isIntersecting: near }]))
const texts = ['Revenue by region', 'Costs and revenue']
const page = (number: number) => ({
  pageNumber: number,
  getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
})
function drawing(number: number, ...annotations: HTMLElement[]) {
  drawn.push(number)
  const text = Object.assign(document.createElement('div'), { className: 'textLayer', textContent: texts[number - 1] })
  return { layers: Promise.resolve([document.createElement('canvas'), text, ...annotations]), cancel: () => {} }
}
const filledIn = new Map<string, object>()
const withNameField = () =>
  standIn(pdf, {
    drawPage: (page, _, { annotationStorage: storage }) => {
      if (page.pageNumber !== 1) return drawing(page.pageNumber)
      const field = document.createElement('input')
      field.setAttribute('aria-label', 'Name')
      field.value = (storage.getValue('name', { value: '' }) as { value: string }).value
      field.addEventListener('input', () => storage.setValue('name', { value: field.value }))
      return drawing(1, field)
    },
  })
const opened = (more = {}) => async () => ({
  promise: Promise.resolve({
    numPages: 2,
    getPage: async (n: number) => page(n),
    annotationStorage: { getValue: (id: string, value: object) => filledIn.get(id) ?? value, setValue: (id: string, value: object) => filledIn.set(id, value) },
    saveDocument: async () => new TextEncoder().encode('%PDF filled in'),
    ...more,
  }),
  destroy: async () => {},
})

beforeEach(() => {
  drawn.length = 0
  watched.clear()
  filledIn.clear()
  standIn(pdf, { openPdf: opened(), drawPage: (page) => drawing(page.pageNumber) })
  standIn(pdfPages, { pageText: async (page) => texts[page.pageNumber - 1] })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private seen: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(element: Element) {
        watched.set(element, this.seen)
        this.seen([{ isIntersecting: true }])
      }
      disconnect() {}
    },
  )
})

afterEach(() => vi.unstubAllGlobals())

describe('a file shown in the window', () => {
  it('draws a PDF’s pages, with their text', async () => {
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    expect(await screen.findByRole('document', { name: 'report.pdf' })).toBeInTheDocument()
    expect(pdf.openPdf).toHaveBeenCalledWith('/api/attachment?account=a1&folder=INBOX&uid=7&index=0')
    await vi.waitFor(() => expect(drawn.sort()).toEqual([1, 2]))
    expect(within(await screen.findByRole('group', { name: 'Page 1' })).getByText('Revenue by region')).toBeInTheDocument()
    expect(screen.getByText('1 of 3')).toBeInTheDocument()
  })

  it('frees a PDF’s page out of view, and draws it again when back', async () => {
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    const first = await screen.findByRole('group', { name: 'Page 1' })
    await vi.waitFor(() => expect(first.querySelector('canvas')).not.toBeNull())
    scrolled(first, false)
    expect(first.querySelector('canvas')).toBeNull()
    scrolled(first, true)
    await vi.waitFor(() => expect(first.querySelector('canvas')).not.toBeNull())
    expect(drawn.filter((n) => n === 1)).toHaveLength(2)
  })

  it('leaves a PDF’s page out of view empty when its drawing ends late', async () => {
    const late = Promise.withResolvers<HTMLElement[]>()
    standIn(pdf, { drawPage: () => ({ layers: late.promise, cancel: () => {} }) })
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    const first = await screen.findByRole('group', { name: 'Page 1' })
    scrolled(first, false)
    await act(async () => late.resolve([document.createElement('canvas')]))
    expect(first).toBeEmptyDOMElement()
  })

  it('zooms a PDF by pinching, and draws it again once the pinch ends', async () => {
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    const pages = await screen.findByRole('document', { name: 'report.pdf' })
    await vi.waitFor(() => expect(drawn).toHaveLength(2))
    fireEvent.wheel(pages, { ctrlKey: true, deltaY: -50 })
    const sheets = pages.firstElementChild as HTMLElement
    expect(Number(sheets.style.getPropertyValue('--zoom'))).toBeCloseTo(Math.exp(0.5))
    await vi.waitFor(() => expect(drawn).toHaveLength(4))
    fireEvent.wheel(pages, { ctrlKey: true, deltaY: 500 })
    expect(sheets.style.getPropertyValue('--zoom')).toBe('1')
  })

  it('zooms a PDF with ⌘+ and ⌘−, and fits it again with ⌘0, keeping the keys from the app', async () => {
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    const pages = await screen.findByRole('document', { name: 'report.pdf' })
    const sheets = pages.firstElementChild as HTMLElement
    expect(fireEvent.keyDown(screen.getByRole('dialog'), command('+'))).toBe(false)
    expect(fireEvent.keyDown(screen.getByRole('dialog'), command('+'))).toBe(false)
    expect(Number(sheets.style.getPropertyValue('--zoom'))).toBeCloseTo(1.25 ** 2)
    fireEvent.keyDown(screen.getByRole('dialog'), command('-'))
    expect(Number(sheets.style.getPropertyValue('--zoom'))).toBeCloseTo(1.25)
    fireEvent.keyDown(screen.getByRole('dialog'), command('0'))
    expect(sheets.style.getPropertyValue('--zoom')).toBe('1')
  })

  it('zooms with ⌘+ pressed the moment the pages show', async () => {
    const pressed = new Promise<boolean>((resolve) => {
      const showing = new MutationObserver(() => {
        const pages = document.querySelector('[role=document]')
        if (!pages) return
        showing.disconnect()
        resolve(fireEvent.keyDown(pages, command('+')))
      })
      showing.observe(document.body, { childList: true, subtree: true })
    })
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    expect(await pressed).toBe(false)
  })

  it('opens a PDF’s web links in the browser, and goes to its own pages', async () => {
    const scrolledTo = vi.spyOn(Element.prototype, 'scrollIntoView')
    const chapters = { getDestination: async (name: string) => (name === 'results' ? [{ num: 12, gen: 0 }, { name: 'XYZ' }] : null), getPageIndex: async () => 1 }
    standIn(pdf, {
      openPdf: opened(chapters),
      drawPage: (page, _, { linkService: links }) => {
        const web = document.createElement('a')
        links.addLinkAttributes(web, 'https://example.com/terms')
        web.textContent = 'Terms'
        const inside = document.createElement('a')
        inside.href = links.getDestinationHash('results')
        inside.onclick = () => (links.goToDestination('results'), false)
        inside.textContent = 'Results'
        return drawing(page.pageNumber, web, inside)
      },
    })
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    const first = await screen.findByRole('group', { name: 'Page 1' })
    const web = await within(first).findByRole('link', { name: 'Terms' })
    expect(web).toHaveAttribute('href', 'https://example.com/terms')
    expect(web).toHaveAttribute('target', '_blank')
    fireEvent.click(within(first).getByRole('link', { name: 'Results' }))
    await vi.waitFor(() => expect(scrolledTo.mock.contexts).toContain(screen.getByRole('group', { name: 'Page 2' })))
  })

  it('keeps what is filled in a PDF’s form through a redraw, and saves the filled copy', async () => {
    standIn(saving, { downloadBlob: () => {} })
    withNameField()
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    const first = await screen.findByRole('group', { name: 'Page 1' })
    fireEvent.input(await within(first).findByRole('textbox', { name: 'Name' }), { target: { value: 'Mila Krause' } })
    scrolled(first, false)
    scrolled(first, true)
    await vi.waitFor(() => expect(within(first).getByRole('textbox', { name: 'Name' })).toHaveValue('Mila Krause'))
    fireEvent.click(screen.getByRole('link', { name: 'Save…' }))
    await vi.waitFor(() => expect(saving.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'report.pdf'))
    expect(await vi.mocked(saving.downloadBlob).mock.calls[0][0].text()).toBe('%PDF filled in')
  })

  it('says when the filled copy of a PDF couldn’t be saved', async () => {
    standIn(saving, { downloadBlob: () => {} })
    standIn(toast, { notifyWindow: () => {} })
    withNameField()
    standIn(pdf, { openPdf: opened({ saveDocument: async () => Promise.reject(new Error('Bad XRef')) }) })
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    const first = await screen.findByRole('group', { name: 'Page 1' })
    fireEvent.input(await within(first).findByRole('textbox', { name: 'Name' }), { target: { value: 'Mila Krause' } })
    fireEvent.click(screen.getByRole('link', { name: 'Save…' }))
    await vi.waitFor(() => expect(toast.notifyWindow).toHaveBeenCalledWith('Couldn’t save the filled-in PDF.'))
    expect(saving.downloadBlob).not.toHaveBeenCalled()
  })

  it('finds in a PDF’s every page with ⌘F, drawing the page of the match', async () => {
    const marked = highlights()
    const scrolledTo = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    const second = await screen.findByRole('group', { name: 'Page 2' })
    await vi.waitFor(() => expect(drawn).toHaveLength(2))
    scrolled(second, false)
    fireEvent.keyDown(screen.getByRole('dialog'), { ...command('f'), code: 'KeyF' })
    const field = screen.getByRole('textbox', { name: 'Find' })
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: 'revenue' } })
    const count = () => screen.getByRole('search', { name: 'Find' }).querySelector('[aria-live]')!.textContent
    await vi.waitFor(() => expect(count()).toBe('1 of 2'))
    expect(marked('find-current')).toEqual(['Revenue'])
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(count()).toBe('2 of 2')
    expect(scrolledTo.mock.contexts).toContain(second)
    scrolled(second, true)
    await vi.waitFor(() => expect(marked('find-current')).toEqual(['revenue']))
    expect(marked('find')).toEqual(['Revenue'])
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('search', { name: 'Find' })).toBeNull()
    expect(marked('find')).toEqual([])
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('marks the match found as the count shows it', async () => {
    const marked = highlights()
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    await screen.findByRole('group', { name: 'Page 2' })
    await vi.waitFor(() => expect(drawn).toHaveLength(2))
    fireEvent.keyDown(screen.getByRole('dialog'), { ...command('f'), code: 'KeyF' })
    const counted = new Promise<string[]>((resolve) => {
      const counting = new MutationObserver(() => {
        if (screen.getByRole('search', { name: 'Find' }).querySelector('[aria-live]')!.textContent !== '1 of 2') return
        counting.disconnect()
        resolve(marked('find-current'))
      })
      counting.observe(document.body, { childList: true, subtree: true, characterData: true })
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Find' }), { target: { value: 'revenue' } })
    expect(await counted).toEqual(['Revenue'])
  })

  it('goes to the other files with ← and →, round', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('a,b\n1,2')))
    render(<FileViewer files={files} at={0} onClose={() => {}} />)
    const dialog = screen.getByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(await screen.findByText(/a,b/)).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(screen.getByRole('img', { name: 'beach.jpg' })).toHaveAttribute('src', expect.stringContaining('index=3'))
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(await screen.findByRole('document', { name: 'report.pdf' })).toBeInTheDocument()
  })

  it('closes with Space and saves with its button', () => {
    const onClose = vi.fn()
    render(<FileViewer files={files.slice(2)} at={0} onClose={onClose} />)
    expect(screen.queryByText(/of/)).toBeNull()
    expect(screen.getByRole('link', { name: 'Save…' })).toHaveAttribute('download', 'beach.jpg')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: ' ' })
    expect(onClose).toHaveBeenCalled()
  })

  it('zooms a picture to its own size on a click, and back', () => {
    render(<FileViewer files={files.slice(2)} at={0} onClose={() => {}} />)
    const img = screen.getByRole('img', { name: 'beach.jpg' })
    const box = laidOut(img)
    fireEvent.click(img, { clientX: 400, clientY: 200 })
    expect(img).toHaveStyle({ width: '2000px' })
    expect(box).toHaveClass('zoomed')
    expect(box.scrollLeft).toBe(600)
    fireEvent.click(img)
    expect(box).not.toHaveClass('zoomed')
  })

  it('zooms a picture by pinching, no smaller than it fits', () => {
    render(<FileViewer files={files.slice(2)} at={0} onClose={() => {}} />)
    const img = screen.getByRole('img', { name: 'beach.jpg' })
    const box = laidOut(img)
    fireEvent.wheel(img, { ctrlKey: true, deltaY: -50 })
    expect(parseFloat(img.style.width)).toBeCloseTo(800 * Math.exp(0.5))
    fireEvent.wheel(img, { ctrlKey: true, deltaY: 500 })
    expect(box).not.toHaveClass('zoomed')
  })

  it('zooms a picture with ⌘+, and fits it again with ⌘0', () => {
    render(<FileViewer files={files.slice(2)} at={0} onClose={() => {}} />)
    const img = screen.getByRole('img', { name: 'beach.jpg' })
    const box = laidOut(img)
    fireEvent.keyDown(screen.getByRole('dialog'), command('+'))
    expect(parseFloat(img.style.width)).toBeCloseTo(800 * 1.25)
    fireEvent.keyDown(screen.getByRole('dialog'), command('0'))
    expect(box).not.toHaveClass('zoomed')
  })

  it('doesn’t offer to save a picture from a message’s text', () => {
    render(<FileViewer files={[{ filename: 'Chart', url: 'https://example.com/chart.png', look: 'picture', saves: false }]} at={0} onClose={() => {}} />)
    expect(screen.getByRole('img', { name: 'Chart' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Save…' })).toBeNull()
  })
})
