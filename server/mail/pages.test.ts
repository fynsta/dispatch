import { PDFDocument } from '@cantoo/pdf-lib'
import { describe, expect, it } from 'vitest'
import { pagesOf, pagesOfEach } from './pages.ts'

const pdf = async (pages: number) => {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pages; i++) doc.addPage()
  return Buffer.from(await doc.save())
}

describe('how many pages a file has', () => {
  it('counts a PDF’s pages', async () => {
    expect(await pagesOf(await pdf(3))).toBe(3)
    expect(await pagesOf(await pdf(1))).toBe(1)
  })

  it('has no count for what isn’t a PDF, or a PDF it can’t read', async () => {
    expect(await pagesOf(Buffer.from('PK\x03\x04 a zip'))).toBeUndefined()
    expect(await pagesOf(Buffer.from('%PDF-1.7 cut off'))).toBeUndefined()
    expect(await pagesOf(undefined)).toBeUndefined()
  })

  it('counts no PDF too large to read quickly', async () => {
    const large = Buffer.concat([await pdf(1), Buffer.alloc(5_000_000)])
    expect(await pagesOf(large)).toBeUndefined()
  })

  it('counts only a message’s first three PDFs', async () => {
    const [two, zip] = [await pdf(2), Buffer.from('PK\x03\x04')]
    expect(await pagesOfEach([{ content: zip }, { content: two }, { content: two }, { content: two }, { content: two }, { content: null }])).toEqual([undefined, 2, 2, 2, undefined, undefined])
  })
})
