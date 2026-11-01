import { existsSync, readFileSync } from 'node:fs'
import fontkit from '@cantoo/fontkit'
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js'
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { t } from '../words.ts'

/**
 * Password-protected files: telling them apart in mail that comes, as the provider's virus check can't look inside them,
 * and making them for mail that goes to people encryption can't reach.
 *
 * What goes is put where its recipient can open it with what their computer has: the message's text, its PDFs and its
 * pictures into PDFs with AES-256, which Preview, Acrobat, browsers and phones open with the password; any other file
 * into one ZIP with AES-256, which needs 7-Zip or The Unarchiver, as the Mac's and Windows' own can't open that kind,
 * and the kind they can open is broken.
 */

const ZIP = Buffer.from('PK\x03\x04', 'latin1')
const CFB = Buffer.from('d0cf11e0a1b11ae1', 'hex')

export type File = { filename: string; contentType: string; content: Buffer }

/**
 * Whether the file `content` (bytes) is protected with a password: an encrypted ZIP, PDF or Office document.
 */
export function isLocked(content: Buffer | null | undefined, filename = '') {
  if (!content?.length) return false
  if (content.subarray(0, 4).equals(ZIP)) {
    // Bit 0 of each entry's flags says it is encrypted; the first entries say it for the archive.
    for (let at = 0, seen = 0; at !== -1 && seen < 20; at = content.indexOf(ZIP, at + 4), seen++) if (content.readUInt16LE(at + 6) & 1) return true
    return false
  }
  if (content.subarray(0, 5).toString('latin1') === '%PDF-') return /\/Encrypt\s*\d+\s+\d+\s+R|\/Encrypt\s*<</.test(content.toString('latin1'))
  // Word, Excel and PowerPoint put an encrypted document in an old-style compound file, which a new one never is otherwise.
  return content.subarray(0, 8).equals(CFB) && /\.(docx|xlsx|pptx|docm|xlsm|pptm)$/i.test(filename)
}

/** Whether `text` gives a password, as mail that sends a protected file with it in the same message does. */
export const givesPassword = (text = '') => /\b(password|passwort|passcode|kennwort|pw|mot de passe|contraseña)\b\s*(is|ist|:|=|-)\s*\S{3,}/i.test(text)

// A font with most of the world's letters, such as the one this Mac has, or Windows' or Linux's; else Helvetica, which writes only Western European ones.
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

/**
 * Encrypts `doc` with `password`, which opens it and allows everything, and gives its bytes.
 */
async function sealed(doc: PDFDocument, password: string) {
  doc.encrypt({ userPassword: password, ownerPassword: password, permissions: { printing: 'highResolution', modifying: true, copying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true } })
  return Buffer.from(await doc.save({ useObjectStreams: false }))
}

/**
 * `text` as the pages of a PDF, with `title` at their head, sealed with `password`.
 */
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
  // What the font can't write would stop the whole PDF; it shows as ? instead.
  const known = new Set(font.getCharacterSet())
  const writable = (line: string) => [...line].map((c) => (known.has((c.codePointAt(0) as number)) ? c : '?')).join('')
  const lines: string[] = []
  for (const paragraph of text.replace(/\r\n/g, '\n').split('\n')) {
    let line = ''
    for (const word of writable(paragraph.replace(/\t/g, '    ')).split(/(?<= )/)) {
      if (line && !fits(line + word)) (lines.push(line.trimEnd()), (line = ''))
      // A word wider than the page is cut where it must be.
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

/**
 * The PDF `content` sealed with `password`, or null if it can't be read or is sealed already.
 */
async function lockedPdf(content: Buffer, password: string) {
  try {
    return await sealed(await PDFDocument.load(content), password)
  } catch {
    return null
  }
}

/**
 * The picture `content` (JPEG or PNG) as a page of its own size in a PDF sealed with `password`, or null.
 */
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

const stem = (filename: string) => filename.replace(/\.[^./]+$/, '') || filename

/**
 * Names made unique within a list, as "notes.pdf" twice becomes "notes.pdf" and "notes 2.pdf".
 */
function unique(names: string[]) {
  const taken = new Map()
  return names.map((name) => {
    const n = (taken.get(name.toLowerCase()) ?? 0) + 1
    taken.set(name.toLowerCase(), n)
    return n === 1 ? name : `${stem(name)} ${n}${name.slice(stem(name).length)}`
  })
}

/**
 * The message `text` and its `files` ({ filename, contentType, content: bytes }) protected with `password`, as files to
 * attach in their place: Message.pdf, a PDF for each PDF and picture, and Files.zip for the rest, if there are any.
 * Says which went into the ZIP, for the line that tells the recipient what opens it.
 */
export async function protect({ text, files }: { text: string; files: File[] }, password: string) {
  const out: File[] = [{ filename: 'Message.pdf', contentType: 'application/pdf', content: await textPdf('Message', text, password) }]
  const zipped: File[] = []
  for (const file of files) {
    const pdf = /pdf/i.test(file.contentType) || /\.pdf$/i.test(file.filename)
      ? await lockedPdf(file.content, password)
      : /^image\/(jpeg|png)$/i.test(file.contentType)
        ? await picturePdf(file.content, file.contentType, password)
        : null
    if (pdf) out.push({ filename: `${stem(file.filename)}.pdf`, contentType: 'application/pdf', content: pdf })
    else zipped.push(file)
  }
  if (zipped.length) {
    const zip = new ZipWriter(new BlobWriter('application/zip'), { password, encryptionStrength: 3 })
    const names = unique(zipped.map((f) => f.filename.replace(/[/\\]/g, '-')))
    for (const [i, file] of zipped.entries()) await zip.add(names[i], new Uint8ArrayReader(new Uint8Array(file.content)))
    out.push({ filename: 'Files.zip', contentType: 'application/zip', content: Buffer.from(await (await zip.close()).arrayBuffer()) })
  }
  const named = unique(out.map((f) => f.filename))
  return { files: out.map((f, i) => ({ ...f, filename: named[i] })), zipped: zipped.map((f) => f.filename) }
}

/**
 * The line that goes in the clear in place of the message, saying where it is and what opens it.
 */
export function coverNote({ files, zipped }: { files: File[]; zipped: string[] }) {
  const others = files.length > 1
  const where = others ? t('The message is in the attached Message.pdf, and the files with it.') : t('The message is in the attached Message.pdf.')
  const zip = zipped.length ? ` ${t('Files.zip opens with 7-Zip or The Unarchiver; the Mac’s and Windows’ own can’t open it.')}` : ''
  return `${where} ${others ? t('They open with the password I’m sending you another way.') : t('It opens with the password I’m sending you another way.')}${zip}`
}
