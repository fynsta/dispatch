import { deflateSync } from 'node:zlib'
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'

export async function pdfOf(...pages: string[]) {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (const text of pages) pdf.addPage().drawText(text, { x: 40, y: 780, size: 11, font, lineHeight: 16 })
  return Buffer.from(await pdf.save())
}

export async function pdfUnpackingTo(bytes: number, text: string) {
  const pdf = await PDFDocument.load(await pdfOf(text))
  const [page] = pdf.getPages()
  const drawn = page.node.normalizedEntries().Contents!
  drawn.insert(0, pdf.context.register(pdf.context.stream(deflateSync(Buffer.alloc(bytes, ' ')), { Filter: 'FlateDecode' })))
  return Buffer.from(await pdf.save())
}

export async function zipOf(files: Record<string, string>, password?: string) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), password ? { password, encryptionStrength: 3 } : {})
  for (const [name, text] of Object.entries(files)) await zip.add(name, new TextReader(text))
  return Buffer.from(await zip.close())
}

export const docxOf = (...paragraphs: string[]) => zipOf({ 'word/document.xml': `<w:document><w:body>${paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('')}</w:body></w:document>` })

export type Attached = { name: string; type: string; content: Buffer }

export function mailWith(files: Attached[], { subject = 'Papers', text = 'See attached.' } = {}) {
  const parts = files.map(({ name, type, content }) => [`Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', content.toString('base64')].join('\r\n'))
  return Buffer.from([`Subject: ${subject}`, 'Content-Type: multipart/mixed; boundary="parts"', '', '--parts', 'Content-Type: text/plain', '', text, ...parts.flatMap((part) => ['--parts', part]), '--parts--', ''].join('\r\n'))
}
