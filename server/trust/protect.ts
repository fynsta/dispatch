import { existsSync, readFileSync } from 'node:fs'
import fontkit from '@cantoo/fontkit'
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js'
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { t } from '../text/words.ts'
import { nameParts, numbered, safeName } from '../text/filenames.ts'
import { isCompoundFile, isPdf, isZip } from '../mail/filekinds.ts'

const ZIP = Buffer.from('PK\x03\x04', 'latin1')

export type File = { filename: string; contentType: string; content: Buffer }

export function isLocked(content: Buffer | null | undefined, filename = '') {
  if (!content?.length) return false
  if (isZip(content)) {
    for (let at = 0, seen = 0; at !== -1 && seen < 20; at = content.indexOf(ZIP, at + 4), seen++) if (content.readUInt16LE(at + 6) & 1) return true
    return false
  }
  if (isPdf(content)) return /\/Encrypt\s*\d+\s+\d+\s+R|\/Encrypt\s*<</.test(content.toString('latin1'))
  // Office stores an encrypted .docx/.xlsx/.pptx as an old-style compound file (CFB); an unencrypted one is a ZIP.
  return isCompoundFile(content) &&/\.(docx|xlsx|pptx|docm|xlsm|pptm)$/i.test(filename)
}

export const givesPassword = (text = '') => /\b(password|passwort|passcode|kennwort|pw|mot de passe|contraseña)\b\s*(is|ist|:|=|-)\s*\S{3,}/i.test(text)

const UNICODE_FONTS = [
  '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  'C:\\Windows\\Fonts\\arialuni.ttf',
  'C:\\Windows\\Fonts\\arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/TTF/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
]
const UNICODE_FONT = UNICODE_FONTS.find((path) => existsSync(path))

const A4: [ number, number ] = [595.28, 841.89]
const MARGIN = 56
const SIZE = 11
const LEADING = 15

async function sealed(doc: PDFDocument, password: string) {
  doc.encrypt({ userPassword: password, ownerPassword: password, permissions: { printing: 'highResolution', modifying: true, copying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true } })
  return Buffer.from(await doc.save({ useObjectStreams: false }))
}

export async function textPdf(title: string, text: string, password: string) {
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  let font
  if (UNICODE_FONT) {
    doc.registerFontkit(fontkit)
    font = await doc.embedFont(readFileSync(UNICODE_FONT), { subset: true })
  } else font = await doc.embedFont(StandardFonts.Helvetica)
  const fits = (line: string) => {
    try {
      return font.widthOfTextAtSize(line, SIZE) <= A4[0] - 2 * MARGIN
    } catch {
      return true
    }
  }
  const known = new Set(font.getCharacterSet())
  const writable = (line: string) => [...line].map((c) => (known.has((c.codePointAt(0) as number)) ? c : '?')).join('')
  const lines: string[] = []
  for (const paragraph of text.replace(/\r\n/g, '\n').split('\n')) {
    let line = ''
    for (const word of writable(paragraph.replace(/\t/g, '    ')).split(/(?<= )/)) {
      if (line && !fits(line + word)) (lines.push(line.trimEnd()), (line = ''))
      let rest = word
      while (!fits(rest) && rest.length > 1) {
        let cut = rest.length - 1
        while (cut > 1 && !fits(rest.slice(0, cut))) cut--
        lines.push(rest.slice(0, cut))
        rest = rest.slice(cut)
      }
      line += rest
    }
    lines.push(line.trimEnd())
  }
  const perPage = Math.floor((A4[1] - 2 * MARGIN) / LEADING)
  for (let i = 0; i < Math.max(lines.length, 1); i += perPage) {
    const page = doc.addPage(A4)
    lines.slice(i, i + perPage).forEach((line, j) => line && page.drawText(line, { x: MARGIN, y: A4[1] - MARGIN - SIZE - j * LEADING, size: SIZE, font }))
  }
  return sealed(doc, password)
}

async function lockedPdf(content: Buffer, password: string) {
  try {
    return await sealed(await PDFDocument.load(content), password)
  } catch {
    return null
  }
}

async function picturePdf(content: Buffer, contentType: string, password: string) {
  try {
    const doc = await PDFDocument.create()
    const image = /png/i.test(contentType) ? await doc.embedPng(content) : await doc.embedJpg(content)
    doc.addPage([image.width, image.height]).drawImage(image, { x: 0, y: 0, width: image.width, height: image.height })
    return await sealed(doc, password)
  } catch {
    return null
  }
}

function unique(names: string[]) {
  const taken = new Map<string, number>()
  return names.map((name) => {
    const count = (taken.get(name.toLowerCase()) ?? 0) + 1
    taken.set(name.toLowerCase(), count)
    return numbered(name, count)
  })
}

export async function protect({ text, files }: { text: string; files: File[] }, password: string) {
  const out: File[] = [{ filename: 'Message.pdf', contentType: 'application/pdf', content: await textPdf('Message', text, password) }]
  const zipped: File[] = []
  for (const file of files) {
    const pdf = /pdf/i.test(file.contentType) || /\.pdf$/i.test(file.filename)
      ? await lockedPdf(file.content, password)
      : /^image\/(jpeg|png)$/i.test(file.contentType)
        ? await picturePdf(file.content, file.contentType, password)
        : null
    if (pdf) out.push({ filename: `${nameParts(file.filename).stem}.pdf`, contentType: 'application/pdf', content: pdf })
    else zipped.push(file)
  }
  if (zipped.length) {
    const zip = new ZipWriter(new BlobWriter('application/zip'), { password, encryptionStrength: 3 })
    const names = unique(zipped.map((f) => safeName(f.filename)))
    for (const [i, file] of zipped.entries()) await zip.add(names[i], new Uint8ArrayReader(new Uint8Array(file.content)))
    out.push({ filename: 'Files.zip', contentType: 'application/zip', content: Buffer.from(await (await zip.close()).arrayBuffer()) })
  }
  const named = unique(out.map((f) => f.filename))
  return { files: out.map((f, i) => ({ ...f, filename: named[i] })), zipped: zipped.map((f) => f.filename) }
}

export function coverNote({ files, zipped }: { files: File[]; zipped: string[] }) {
  const others = files.length > 1
  const where = others ? t('The message is in the attached Message.pdf, and the files with it.') : t('The message is in the attached Message.pdf.')
  const zip = zipped.length ? ` ${t('Files.zip opens with 7-Zip or The Unarchiver; the Mac’s and Windows’ own can’t open it.')}` : ''
  return `${where} ${others ? t('They open with the password I’m sending you another way.') : t('It opens with the password I’m sending you another way.')}${zip}`
}
