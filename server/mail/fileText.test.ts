import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { describe, expect, it, vi } from 'vitest'
import { annotatedPdf } from '../../test/annotated-pdf.ts'
import { docxOf, pdfOf, zipOf } from '../../test/files.ts'
import { MB } from '../text/sizes.ts'
import { FILE_MOST, TEXT_MOST, textOfFile } from './fileText.ts'

vi.setConfig({ testTimeout: 30_000 })

describe('the text of a file', () => {
  it('is each page’s of a PDF', async () => {
    expect(await textOfFile(await pdfOf('Rental agreement\nNotice period: three months', 'Signed in Zurich'))).toBe('Rental agreement\nNotice period: three months\nSigned in Zurich')
  })

  it('is what a PDF’s text boxes say too, and not its notes', async () => {
    const pdf = await annotatedPdf('Lunch is in the garden', { Subtype: 'FreeText', Contents: 'Book the large\nroom' }, { Subtype: 'Text', Contents: 'Is it free?' })
    expect(await textOfFile(Buffer.from(pdf))).toBe('Lunch is in the garden\nBook the large\nroom')
  })

  it('is empty for a PDF without a text layer', async () => {
    expect(await textOfFile(await pdfOf(''))).toBe('')
  })

  it('is a Word document’s, with its notes, and without what was deleted', async () => {
    const docx = await zipOf({
      '[Content_Types].xml': '<Types/>',
      'word/document.xml':
        '<w:document><w:body><w:p><w:r><w:t>Notice </w:t></w:r><w:r><w:t>per</w:t></w:r><w:r><w:t>iod &amp; deposit</w:t></w:r><w:del><w:r><w:delText>struck out</w:delText></w:r></w:del></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Rent</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1200</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
      'word/footnotes.xml': '<w:footnotes><w:p><w:r><w:t>Without heating</w:t></w:r></w:p></w:footnotes>',
      'word/styles.xml': '<w:styles><w:t>Heading 1</w:t></w:styles>',
    })
    expect(await textOfFile(docx)).toBe('Notice period & deposit\nRent\n1200\nWithout heating')
  })

  it('is a workbook’s words and numbers', async () => {
    const xlsx = await zipOf({
      'xl/sharedStrings.xml': '<sst><si><t>Customer</t></si><si><r><t>Bran</t></r><r><t>dt</t></r></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="s"><v>0</v></c><c><v>471199</v></c><c t="str"><f>A1</f><v>Paid</v></c><c t="inlineStr"><is><t>Overdue</t></is></c></row></sheetData></worksheet>',
    })
    expect(await textOfFile(xlsx)).toBe('Customer\nBrandt\n471199 Paid Overdue')
  })

  it('is a presentation’s, slide by slide', async () => {
    const slide = (text: string) => `<p:sld><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:sld>`
    expect(await textOfFile(await zipOf({ 'ppt/slides/slide10.xml': slide('Last'), 'ppt/slides/slide2.xml': slide('Second'), 'ppt/slides/slide1.xml': slide('First') }))).toBe('First\nSecond\nLast')
  })

  it('is a plain text file’s', async () => {
    expect(await textOfFile(Buffer.from('name,amount\nMüller,12'))).toBe('name,amount\nMüller,12')
  })

  it('is empty for other archives and binary files', async () => {
    expect(await textOfFile(await zipOf({ 'photos/list.txt': 'Beach' }))).toBe('')
    expect(await textOfFile(Buffer.from([1, 0, 2, 0, 3]))).toBe('')
  })
})

describe('the limits on reading a file', () => {
  it('leaves out files that are too large', async () => {
    expect(await textOfFile(Buffer.alloc(FILE_MOST + 1, 'a'))).toBe('')
  })

  it('stops at the most text', async () => {
    expect(await textOfFile(Buffer.alloc(TEXT_MOST * 2, 'a'))).toHaveLength(TEXT_MOST)
    expect(await textOfFile(await docxOf('words '.repeat(TEXT_MOST / 2)))).toHaveLength(TEXT_MOST)
  })

  it('stops unpacking an archive that swells', async () => {
    const bomb = await zipOf({ 'word/document.xml': `<w:document>${' '.repeat(70 * MB)}<w:p><w:r><w:t>Out of reach</w:t></w:r></w:p></w:document>`, 'word/footnotes.xml': '<w:p><w:t>Neither this</w:t></w:p>' })
    expect(bomb.length).toBeLessThan(MB)
    expect(await textOfFile(bomb)).toBe('')
  })

  it('refuses a password-protected PDF', async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText('Secret salary', { font: await pdf.embedFont(StandardFonts.Helvetica) })
    pdf.encrypt({ userPassword: 'open sesame', ownerPassword: 'owner' })
    await expect(textOfFile(Buffer.from(await pdf.save()))).rejects.toThrow(/password/i)
  })
})
