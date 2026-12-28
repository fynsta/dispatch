import { PDFDocument, PDFString, StandardFonts } from '@cantoo/pdf-lib'

export type Annotated = {
  Subtype: 'FreeText' | 'Text' | 'Highlight' | 'FileAttachment'
  Contents?: string
  T?: string
  M?: string
  Rect?: number[]
  QuadPoints?: number[]
  popup?: boolean
  file?: { name: string; text: string }
}

export async function annotatedPdf(text: string, ...annotations: Annotated[]) {
  const pdf = await PDFDocument.create()
  const { context } = pdf
  const page = pdf.addPage()
  page.drawText(text, { x: 40, y: 780, size: 11, font: await pdf.embedFont(StandardFonts.Helvetica) })
  const attached = ({ name, text }: { name: string; text: string }) => ({ Type: 'Filespec', F: PDFString.of(name), EF: { F: context.register(context.stream(text, { Type: 'EmbeddedFile' })) } })
  const refs = annotations.flatMap(({ Contents = '', T = '', M = '', popup, file, ...more }) => {
    const words = { Contents: PDFString.of(Contents), T: PDFString.of(T), M: PDFString.of(M) }
    const annotation = context.obj({ Type: 'Annot', F: 4, Rect: [40, 600, 200, 640], DA: PDFString.of('/Helv 14 Tf 0 g'), ...words, ...more, ...(file && { FS: attached(file) }) })
    const ref = context.register(annotation)
    if (!popup) return [ref]
    const its = context.register(context.obj({ Type: 'Annot', Subtype: 'Popup', Rect: [300, 600, 400, 640], Parent: ref }))
    annotation.set(context.obj('Popup'), its)
    return [ref, its]
  })
  page.node.set(context.obj('Annots'), context.obj(refs))
  return pdf.save()
}
