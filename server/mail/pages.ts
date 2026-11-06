import { PDFDocument } from '@cantoo/pdf-lib'

/** Past this, reading a PDF for its count would hold up opening the message. */
const LARGEST = 15_000_000

/** How many pages a PDF has; undefined for a file that isn't one, is too large, or can't be read. */
export async function pagesOf(content: Buffer | null | undefined) {
  if (!content?.subarray(0, 5).equals(Buffer.from('%PDF-')) || content.length > LARGEST) return undefined
  try {
    const doc = await PDFDocument.load(content, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false })
    return doc.getPageCount() || undefined
  } catch {
    return undefined
  }
}
