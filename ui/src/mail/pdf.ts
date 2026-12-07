import type { PageViewport, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { PDFLinkService } from 'pdfjs-dist/types/web/pdf_link_service'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

const bundled: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(['../../../node_modules/pdfjs-dist/cmaps/{*.bcmap,LICENSE}', '../../../node_modules/pdfjs-dist/standard_fonts/{*.pfb,*.ttf,LICENSE_*}'], {
      query: '?url&no-inline',
      import: 'default',
      eager: true,
    }),
  ).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]),
)

class BundledFiles {
  async fetch({ filename }: { filename: string }) {
    const response = filename in bundled ? await fetch(bundled[filename]) : null
    if (!response?.ok) throw new Error(`${filename} isn’t bundled`)
    return new Uint8Array(await response.arrayBuffer())
  }
}

export async function openPdf(url: string) {
  const { GlobalWorkerOptions, getDocument } = await import('pdfjs-dist')
  GlobalWorkerOptions.workerSrc = workerUrl
  return getDocument({ url, BinaryDataFactory: BundledFiles, useSystemFonts: false })
}

const scaleLayer = (container: HTMLElement, viewport: PageViewport) => container.style.setProperty('--total-scale-factor', String(viewport.scale))

export async function writePageText(page: PDFPageProxy, container: HTMLElement, viewport: PageViewport) {
  const { TextLayer } = await import('pdfjs-dist')
  scaleLayer(container, viewport)
  await new TextLayer({ textContentSource: page.streamTextContent(), container, viewport }).render()
}

export async function pageText(page: PDFPageProxy) {
  const { items } = await page.getTextContent()
  return items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('')
}

async function pageOf(pdf: PDFDocumentProxy, destination: string | unknown[]) {
  const [target] = (typeof destination === 'string' ? await pdf.getDestination(destination) : destination) ?? []
  if (typeof target === 'number') return target + 1
  return target ? (await pdf.getPageIndex(target as { num: number; gen: number })) + 1 : null
}

export type Links = Pick<PDFLinkService, 'addLinkAttributes' | 'getDestinationHash' | 'getAnchorUrl' | 'goToDestination' | 'executeNamedAction' | 'executeSetOCGState'>

export const linksIn = (pdf: PDFDocumentProxy, goTo: (page: number) => void): Links => ({
  addLinkAttributes: (link, url) => Object.assign(link, { href: url, target: '_blank', rel: 'noopener noreferrer' }),
  getDestinationHash: () => '#',
  getAnchorUrl: () => '#',
  goToDestination: async (destination) => {
    const page = await pageOf(pdf, destination)
    if (page) goTo(page)
  },
  executeNamedAction: () => {},
  executeSetOCGState: async () => {},
})

export async function writePageLinks(page: PDFPageProxy, container: HTMLDivElement, viewport: PageViewport, links: Links) {
  const { AnnotationLayer } = await import('pdfjs-dist')
  scaleLayer(container, viewport)
  const flat = viewport.clone({ dontFlip: true })
  const linkService = links as PDFLinkService
  const layer = new AnnotationLayer({ div: container, page, viewport: flat, linkService, annotationStorage: null, accessibilityManager: null, annotationCanvasMap: null, annotationEditorUIManager: null, structTreeLayer: null, commentManager: null })
  await layer.render({ div: container, page, viewport: flat, linkService, annotations: await page.getAnnotations(), renderForms: false })
}
