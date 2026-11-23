import { ParseSpeeds, PDFDocument } from '@cantoo/pdf-lib'
import { isPdf } from './filekinds.ts'

/** Past this, reading a PDF for its count would hold up opening the message. */
const LARGEST = 5_000_000
/** How many of a message's PDFs are counted; the rest show their size alone. */
const MOST = 3

/**
 * How many pages a PDF has; undefined for a file that isn't one, is too large, or can't be read. It is read a little at
 * a time, letting other requests go between, since opening (and prefetching) a message waits for it.
 */
export async function pagesOf(content: Buffer | null | undefined) {
  if (!content || !isPdf(content) || content.length > LARGEST) return undefined
  try {
    const doc = await PDFDocument.load(content, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false, parseSpeed: ParseSpeeds.Slow })
    return doc.getPageCount() || undefined
  } catch {
    return undefined
  }
}

/** The page counts of a message's first few PDFs, by the attachments' places; one after another, not all at once. */
export async function pagesOfEach(attachments: { content?: Buffer | null }[]) {
  const pages: (number | undefined)[] = []
  let counted = 0
  for (const { content } of attachments) {
    pages.push(content && isPdf(content) && counted++ < MOST ? await pagesOf(content) : undefined)
  }
  return pages
}
