import type { PDFPageProxy } from 'pdfjs-dist'

export const isTextBox = ({ subtype }: { subtype: string }) => subtype === 'FreeText'

export async function pageText(page: PDFPageProxy) {
  const { items } = await page.getTextContent()
  const words = items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('')
  const annotations: { subtype: string; textContent?: string[] }[] = await page.getAnnotations()
  return [words, ...annotations.filter(isTextBox).flatMap(({ textContent }) => textContent ?? [])].join('\n')
}
