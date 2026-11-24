import { ParseSpeeds, PDFDocument } from '@cantoo/pdf-lib'
import { isPdf } from './filekinds.ts'

const LARGEST = 5_000_000
const MOST = 3

export async function pagesOf(content: Buffer | null | undefined) {
  if (!content || !isPdf(content) || content.length > LARGEST) return undefined
  try {
    const doc = await PDFDocument.load(content, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false, parseSpeed: ParseSpeeds.Slow })
    return doc.getPageCount() || undefined
  } catch {
    return undefined
  }
}

export async function pagesOfEach(attachments: { content?: Buffer | null }[]) {
  const pages: (number | undefined)[] = []
  let counted = 0
  for (const { content } of attachments) {
    pages.push(content && isPdf(content) && counted++ < MOST ? await pagesOf(content) : undefined)
  }
  return pages
}
