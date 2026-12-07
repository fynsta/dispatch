import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

export async function openPdf(url: string) {
  const { GlobalWorkerOptions, getDocument } = await import('pdfjs-dist')
  GlobalWorkerOptions.workerSrc = workerUrl
  return getDocument({ url })
}
