import type { PageViewport, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { AnnotationLayerParameters, BaseDownloadManager, PDFLinkService } from 'pdfjs-dist/types/src/display/annotation_layer'
import type { AnnotationStorage } from 'pdfjs-dist/types/src/display/annotation_storage'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { t } from '../i18n'
import { notifyWindow } from '../toast'
import { adapt, withoutRepeats } from './pdfAnnotations'

const urls = import.meta.glob<string>(['../../../node_modules/pdfjs-dist/cmaps/{*.bcmap,LICENSE}', '../../../node_modules/pdfjs-dist/standard_fonts/{*.pfb,*.ttf,LICENSE_*}'], {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
})

const bundled = Object.fromEntries(Object.entries(urls).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]))

class BundledFiles {
  async fetch({ filename }: { filename: string }) {
    const response = filename in bundled ? await fetch(bundled[filename]) : null
    if (!response?.ok) throw new Error(`${filename} isn’t bundled`)
    return new Uint8Array(await response.arrayBuffer())
  }
}

let pdfjs: typeof import('pdfjs-dist')

async function loadPdfjs() {
  const [library, { default: styles }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/web/pdf_viewer.css?raw')])
  library.GlobalWorkerOptions.workerSrc = workerUrl
  const sheet = document.createElement('style')
  sheet.textContent = `@layer pdfjs { @scope (.pdf-page) { ${styles} } }`
  document.head.append(sheet)
  return library
}

export async function openPdf(url: string) {
  pdfjs ??= await loadPdfjs()
  return pdfjs.getDocument({ url, BinaryDataFactory: BundledFiles, useSystemFonts: false })
}

async function pageNumberOf(pdf: PDFDocumentProxy, destination: string | unknown[]) {
  const [target] = (typeof destination === 'string' ? await pdf.getDestination(destination) : destination) ?? []
  if (typeof target === 'number') return target + 1
  return target ? (await pdf.getPageIndex(target as { num: number; gen: number })) + 1 : null
}

async function attachedFile(pdf: PDFDocumentProxy, id: string) {
  const content = await pdf.getAttachmentContent(id).catch(() => null)
  if (!content) notifyWindow(t('This file couldn’t be shown.'))
  return content
}

export type Services = {
  linkService: Pick<
    PDFLinkService,
    'addLinkAttributes' | 'getDestinationHash' | 'getAnchorUrl' | 'goToDestination' | 'executeNamedAction' | 'executeSetOCGState' | 'getAttachmentContent'
  >
  downloadManager: Pick<BaseDownloadManager, 'openOrDownloadData'>
  annotationStorage: AnnotationStorage
}

export const servicesOf = (pdf: PDFDocumentProxy, goTo: (page: number) => void, openFile: (filename: string, content: Uint8Array<ArrayBuffer>) => void): Services => ({
  linkService: {
    addLinkAttributes: (link, url) => Object.assign(link, { href: url, target: '_blank', rel: 'noopener noreferrer' }),
    getDestinationHash: () => '#',
    getAnchorUrl: () => '#',
    goToDestination: async (destination) => {
      const page = await pageNumberOf(pdf, destination)
      if (page) goTo(page)
    },
    executeNamedAction: () => {},
    executeSetOCGState: async () => {},
    getAttachmentContent: (id) => attachedFile(pdf, id),
  },
  downloadManager: { openOrDownloadData: (content, filename) => (openFile(filename, content as Uint8Array<ArrayBuffer>), true) },
  annotationStorage: pdf.annotationStorage,
})

function emptyLayer(className: 'textLayer' | 'annotationLayer', viewport: PageViewport) {
  const layer = document.createElement('div')
  layer.className = className
  layer.style.setProperty('--total-scale-factor', String(viewport.scale * viewport.userUnit))
  return layer
}

async function textLayer(page: PDFPageProxy, viewport: PageViewport) {
  const container = emptyLayer('textLayer', viewport)
  await new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container, viewport }).render()
  const blank = document.createElement('div')
  blank.className = 'endOfContent'
  container.append(blank)
  return container
}

// Chromium ends a selection dragged over blank space where that space is in the document, not at the nearest line.
export function putBlankBeside(passed: Element) {
  const line = passed.closest('.textLayer > span')
  const blank = line?.parentElement!.querySelector('.endOfContent')
  const { anchorNode, anchorOffset, focusOffset } = getSelection()!
  if (!line || !blank || !(anchorNode instanceof Text)) return
  const backward = line.contains(anchorNode) ? focusOffset < anchorOffset : line.compareDocumentPosition(anchorNode) & Node.DOCUMENT_POSITION_FOLLOWING
  if (backward) line.before(blank)
  else line.after(blank)
}

export function putBlankAt(pressed: Element, x: number, y: number) {
  const layer = pressed.closest('.textLayer')
  const blank = layer?.querySelector('.endOfContent')
  if (!layer || !blank) return
  const next = [...layer.querySelectorAll('span')].find((line) => {
    const { left, top, bottom } = line.getBoundingClientRect()
    return top > y || (bottom > y && left > x)
  })
  layer.insertBefore(blank, next ?? null)
}

async function annotationLayer(page: PDFPageProxy, viewport: PageViewport, services: Services, annotationCanvasMap: Map<string, HTMLCanvasElement>) {
  const div = emptyLayer('annotationLayer', viewport)
  const shared = { ...(services as Required<Pick<AnnotationLayerParameters, keyof Services>>), div, page, viewport: viewport.clone({ dontFlip: true }), annotationCanvasMap }
  const layer = new pdfjs.AnnotationLayer({ ...shared, accessibilityManager: null, annotationEditorUIManager: null, structTreeLayer: null, commentManager: null })
  const annotations = withoutRepeats(await page.getAnnotations())
  await layer.render({ ...shared, annotations, renderForms: true, enableScripting: false })
  adapt(div, annotations)
  return div
}

export type Drawing = { layers: Promise<HTMLElement[]>; cancel: () => void }

export function drawPage(page: PDFPageProxy, width: number, services: Services): Drawing {
  const scale = width / page.getViewport({ scale: 1 }).width
  const viewport = page.getViewport({ scale })
  const sharp = page.getViewport({ scale: scale * devicePixelRatio })
  const canvas = Object.assign(document.createElement('canvas'), { width: sharp.width, height: sharp.height })
  const annotationCanvasMap = new Map<string, HTMLCanvasElement>()
  const drawing = page.render({ canvas, viewport: sharp, annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS, annotationCanvasMap })
  const annotations = drawing.promise.then(() => annotationLayer(page, viewport, services, annotationCanvasMap))
  return { layers: Promise.all([canvas, textLayer(page, viewport), annotations]), cancel: () => drawing.cancel() }
}
