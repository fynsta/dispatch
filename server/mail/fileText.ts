import { Parser } from 'htmlparser2'
import yauzl, { type ZipEntry } from 'yauzl'
import { isPdf, isZip } from './filekinds.ts'
import { pageText } from './pdfPages.ts'
import { textOfBytes } from '../text/mime.ts'
import { MB } from '../text/sizes.ts'

export const FILE_MOST = 32 * MB
export const TEXT_MOST = 500_000
const UNPACKED_MOST = 64 * MB

export async function textOfFile(content: Uint8Array) {
  if (content.length > FILE_MOST) return ''
  const text = await (isPdf(content) ? pdfText(content) : isZip(content) ? officeText(content) : plainText(content))
  return text.slice(0, TEXT_MOST).trim()
}

const plainText = (content: Uint8Array) => (content.includes(0) ? '' : textOfBytes(content))

async function pdfText(content: Uint8Array) {
  // pdf.js runs in this thread, rather than looking for its worker's file, where it finds the worker here.
  Object.assign(globalThis, { pdfjsWorker: await import('pdfjs-dist/legacy/build/pdf.worker.mjs') })
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const opening = getDocument({ data: new Uint8Array(content), verbosity: 0, useSystemFonts: false, disableFontFace: true })
  try {
    const pdf = await opening.promise
    let text = ''
    for (let number = 1; number <= pdf.numPages && text.length < TEXT_MOST; number++) {
      const page = await pdf.getPage(number)
      text += `${await pageText(page)}\n`
      page.cleanup()
    }
    return text
  } finally {
    await opening.destroy()
  }
}

const OFFICE_PARTS = /^(word\/(document\d*|header\d*|footer\d*|footnotes|endnotes|comments)|xl\/(sharedStrings|worksheets\/sheet\d+)|ppt\/(slides\/slide|notesSlides\/notesSlide)\d+)\.xml$/

async function officeText(content: Uint8Array) {
  const zip = await yauzl.fromBufferPromise(Buffer.from(content))
  const parts: ZipEntry[] = []
  for await (const entry of zip.eachEntry()) if (OFFICE_PARTS.test(entry.fileName)) parts.push(entry)
  parts.sort((a, b) => a.fileName.localeCompare(b.fileName, 'en', { numeric: true }))
  const office = officeReader()
  let unpacked = 0
  for (const part of parts) {
    for await (const chunk of await zip.openReadStreamPromise(part)) {
      unpacked += chunk.length
      if (unpacked > UNPACKED_MOST || office.length() > TEXT_MOST) return office.text()
      office.read(chunk)
    }
    office.endPart()
  }
  return office.text()
}

const ENDS_A_LINE = new Set(['p', 'br', 'cr', 'si', 'row'])
const ENDS_A_WORD = new Set(['tab', 'c'])
const CELLS_WITHOUT_TEXT = new Set(['s', 'b', 'e'])

function officeReader() {
  let text = ''
  let gap = ''
  let reading = false
  let cellHasText = false
  const localName = (name: string) => name.slice(name.indexOf(':') + 1)
  const newParser = () =>
    new Parser(
      {
        onopentag(name, { t: type }) {
          const tag = localName(name)
          if (tag === 'c') cellHasText = !CELLS_WITHOUT_TEXT.has(type)
          reading = tag === 't' || (tag === 'v' && cellHasText)
        },
        ontext(chunk) {
          if (!reading) return
          text += (text && gap) + chunk
          gap = ''
        },
        onclosetag(name) {
          const tag = localName(name)
          reading = false
          if (ENDS_A_LINE.has(tag)) gap = '\n'
          else if (ENDS_A_WORD.has(tag)) gap ||= ' '
        },
      },
      { xmlMode: true },
    )
  let parser = newParser()
  let decoder = new TextDecoder()
  return {
    text: () => text,
    length: () => text.length,
    read: (chunk: Uint8Array) => parser.write(decoder.decode(chunk, { stream: true })),
    endPart() {
      gap = '\n'
      parser = newParser()
      decoder = new TextDecoder()
    },
  }
}
