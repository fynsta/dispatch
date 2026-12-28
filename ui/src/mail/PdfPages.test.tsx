import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { annotatedPdf, type Annotated } from '../../../test/annotated-pdf'
import { highlights } from '../../../test/highlights'
import { standIn } from '../../../test/stand-in'
import * as saving from '../files'
import { mac } from '../platform'
import { describe as described } from '../times'
import { FileViewer } from './FileViewer'
import { openPdf } from './pdf'

vi.mock('../files', { spy: true })

const LINE = { Rect: [40, 777, 200, 791], QuadPoints: [40, 791, 200, 791, 40, 777, 200, 777] }
const FIND = { key: 'f', code: 'KeyF', metaKey: mac, ctrlKey: !mac }

const url = 'http://localhost/plan.pdf'

async function drawNothing() {
  const { promise } = await openPdf(url)
  const page = await (await promise).getPage(1)
  vi.spyOn(Object.getPrototypeOf(page), 'render').mockReturnValue({ promise: Promise.resolve(), cancel: () => {} })
}

async function shown(...annotations: Annotated[]) {
  const file = await annotatedPdf('Lunch is in the garden', ...annotations)
  const body = () => new ReadableStream({ start: (stream) => (stream.enqueue(new Uint8Array(file)), stream.close()) })
  vi.stubGlobal('fetch', async (asked: string | URL) => (String(asked) === url ? new Response(body()) : new Response(null, { status: 404 })))
  await drawNothing()
  const onClose = vi.fn()
  render(<FileViewer files={[{ filename: 'plan.pdf', url, look: 'pdf', saves: true }]} at={0} onClose={onClose} />)
  const page = await screen.findByRole('group', { name: 'Page 1' })
  await vi.waitFor(() => expect(page.querySelector('[data-annotation-id]')).not.toBeNull())
  return { page, onClose }
}

const notes = () => [...document.querySelectorAll<HTMLElement>('.popupAnnotation:not([hidden])')].map((note) => note.querySelector('.popupContent')!.textContent)

const measured = { width: 100, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 2 }

beforeEach(async () => {
  Object.assign(globalThis, { pdfjsWorker: await import('pdfjs-dist/legacy/build/pdf.worker.mjs') })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { canvas: this, measureText: () => measured } as unknown as RenderingContext
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private seen: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.seen([{ isIntersecting: true }])
      }
      disconnect() {}
    },
  )
})

afterEach(() => vi.unstubAllGlobals())

it('draws a PDF’s page as sharp as the screen', async () => {
  vi.stubGlobal('devicePixelRatio', 2)
  vi.spyOn(HTMLDivElement.prototype, 'clientWidth', 'get').mockReturnValue(450)
  const { page } = await shown({ Subtype: 'Text', Contents: 'Two more chairs?' })
  expect(page.querySelector('canvas')).toHaveProperty('width', 900)
})

it('keeps blank space on the side a selection is dragged to', async () => {
  const { page } = await shown({ Subtype: 'Text', Contents: 'Two more chairs?' })
  const line = page.querySelector('.textLayer > span')!
  const words = line.firstChild!
  getSelection()!.setBaseAndExtent(words, 5, words, 8)
  fireEvent.pointerMove(line, { buttons: 1 })
  expect(line.nextElementSibling).toHaveClass('endOfContent')
  getSelection()!.setBaseAndExtent(words, 5, words, 2)
  fireEvent.pointerMove(line, { buttons: 1 })
  expect(line.previousElementSibling).toHaveClass('endOfContent')
})

describe('a PDF’s annotations', () => {
  it('come with pdf.js’s own styles, for the pages alone', async () => {
    const { page } = await shown({ Subtype: 'FreeText', Contents: 'Book the large room' })
    expect(page.querySelector('.annotationLayer .annotationTextContent')).not.toBeNull()
    expect([...document.querySelectorAll('style')].map((style) => style.textContent).join()).toContain('@layer pdfjs { @scope (.pdf-page) {')
  })

  it('are found with ⌘F, over their line ends too', async () => {
    const marked = highlights()
    await shown({ Subtype: 'Text', Contents: 'Is the room free?' }, { Subtype: 'FreeText', Contents: 'Chairs are ordered' }, { Subtype: 'FreeText', Contents: 'Book the large\nroom for lunch' })
    fireEvent.keyDown(screen.getByRole('dialog'), FIND)
    const field = screen.getByRole('textbox', { name: 'Find' })
    fireEvent.change(field, { target: { value: 'large room' } })
    await vi.waitFor(() => expect(marked('find-current')).toEqual(['largeroom']))
    fireEvent.change(field, { target: { value: 'lunch' } })
    await vi.waitFor(() => expect(marked('find-current')).toEqual(['Lunch']))
    expect(marked('find')).toEqual(['lunch'])
  })

  it('open no note that repeats the page', async () => {
    const { page } = await shown(
      { Subtype: 'FreeText', Contents: 'Book the large room' },
      { Subtype: 'FreeText', Contents: 'Projector is ordered', popup: true },
      { Subtype: 'Highlight', Contents: 'Lunch is in\nthe garden', ...LINE },
      { Subtype: 'Text', Contents: 'Two more chairs?' },
    )
    page.querySelectorAll('[data-annotation-id]:not(.popupAnnotation)').forEach((annotation) => fireEvent.click(annotation))
    expect(notes()).toEqual(['Two more chairs?'])
  })

  it('close a clicked note with a click elsewhere', async () => {
    const { page } = await shown({ Subtype: 'Text', Contents: 'Two more chairs?' })
    const note = page.querySelector('.textAnnotation')!
    fireEvent.pointerDown(note)
    fireEvent.click(note)
    fireEvent.pointerDown(page.querySelector('.popupContent')!)
    expect(notes()).toEqual(['Two more chairs?'])
    fireEvent.pointerDown(page.querySelector('.textLayer')!)
    expect(notes()).toEqual([])
    fireEvent.click(note)
    expect(notes()).toEqual(['Two more chairs?'])
  })

  it('close a clicked note with Esc before the file', async () => {
    const { page, onClose } = await shown({ Subtype: 'Text', Contents: 'Two more chairs?' })
    const note = page.querySelector<HTMLElement>('.textAnnotation')!
    act(() => note.focus())
    fireEvent.click(note)
    fireEvent.keyDown(note, { key: 'Escape' })
    expect(notes()).toEqual([])
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(note, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('date their notes', async () => {
    const { page } = await shown({ Subtype: 'Text', Contents: 'Two more chairs?', T: 'Lena Vogel', M: 'D:20261220101500Z' })
    fireEvent.click(page.querySelector('.textAnnotation')!)
    await vi.waitFor(() => expect(page.querySelector('time')).toHaveTextContent(described(new Date('2026-12-20T10:15:00Z'))))
  })
})

describe('a file attached inside a PDF', () => {
  const attached = (name: string): Annotated => ({ Subtype: 'FileAttachment', Contents: 'The prices', file: { name, text: 'Chair,40' } })

  beforeEach(() => {
    Object.assign(URL, { createObjectURL: () => 'blob:attached', revokeObjectURL: () => {} })
    standIn(saving, { downloadBlob: () => {} })
  })

  it('opens over the PDF with a click or ↵, and closes with Esc', async () => {
    const { onClose } = await shown(attached('prices.csv'))
    const icon = screen.getByRole('button', { name: 'prices.csv' })
    for (const open of [() => fireEvent.click(icon), () => fireEvent.keyDown(icon, { key: 'Enter' })]) {
      open()
      const file = await screen.findByRole('dialog', { name: 'prices.csv' })
      fireEvent.keyDown(file, { key: 'Escape' })
      expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: 'plan.pdf' })])
    }
    expect(notes()).toEqual([])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps its keys from the PDF below', async () => {
    const { page } = await shown(attached('prices.csv'))
    fireEvent.click(screen.getByRole('button', { name: 'prices.csv' }))
    const file = await screen.findByRole('dialog', { name: 'prices.csv' })
    fireEvent.keyDown(file, FIND)
    fireEvent.keyDown(file, { key: '+', metaKey: mac, ctrlKey: !mac })
    expect(screen.queryByRole('textbox', { name: 'Find' })).toBeNull()
    expect(page.parentElement!.style.getPropertyValue('--zoom')).toBe('1')
  })

  it('is saved when it can’t be shown', async () => {
    await shown(attached('room.dwg'))
    fireEvent.click(screen.getByRole('button', { name: 'room.dwg' }))
    await vi.waitFor(() => expect(saving.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'room.dwg'))
    expect(await vi.mocked(saving.downloadBlob).mock.calls[0][0].text()).toBe('Chair,40')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })
})
