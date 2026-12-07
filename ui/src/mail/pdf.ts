import type { PageViewport, PDFPageProxy } from 'pdfjs-dist'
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

export async function writePageText(page: PDFPageProxy, container: HTMLElement, viewport: PageViewport) {
  const { TextLayer } = await import('pdfjs-dist')
  container.style.setProperty('--total-scale-factor', String(viewport.scale))
  await new TextLayer({ textContentSource: page.streamTextContent(), container, viewport }).render()
}
