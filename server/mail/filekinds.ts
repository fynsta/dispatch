import { nameParts } from '../text/filenames.ts'

/** Which colour a file's card takes: what kind of thing it holds. */
export type Tone = 'pdf' | 'sheet' | 'doc' | 'slides' | 'archive' | 'image' | 'media' | 'key' | 'other'

const TONES: [Tone, RegExp][] = [
  ['pdf', /^pdf$/],
  ['sheet', /^(xlsx?|xlsm|csv|tsv|numbers|ods)$/],
  ['doc', /^(docx?|pages|odt|rtf|txt|md)$/],
  ['slides', /^(pptx?|key|odp)$/],
  ['archive', /^(zip|rar|7z|tar|gz|tgz|bz2|xz)$/],
  ['image', /^(jpe?g|png|gif|heic|webp|tiff?|bmp|svg)$/],
  ['media', /^(mp[34]|mov|m4[av]|wav|aac|avi|mkv|webm)$/],
  ['key', /^(asc|gpg|pgp|pem|cer|crt|p7s)$/],
]

/** Short labels for extensions longer than a card's label holds. */
const SHORT: Record<string, string> = { pkpass: 'pass', numbers: 'num', pages: 'page' }

/** Labels for files whose name has no extension, by their type. */
const BY_TYPE: Record<string, string> = {
  'text/plain': 'txt',
  'text/calendar': 'ics',
  'application/pdf': 'pdf',
  'message/rfc822': 'eml',
  'application/vnd.google-apps.document': 'docx',
  'application/vnd.google-apps.spreadsheet': 'xlsx',
  'application/vnd.google-apps.presentation': 'pptx',
}

/** A type's own name as a label (jpeg, zip), but none for a vendor's or an unregistered one (vnd.…, x-…). */
const labelOfType = (contentType: string) => {
  const subtype = contentType.split('/')[1] ?? ''
  return /^(vnd|x)[.-]/i.test(subtype) ? '' : subtype.split(/[.+-]/)[0]
}

/** The short label a file's card shows for its kind (PDF, XLSX) and the tone it takes. */
export function kindOf(filename: string, contentType: string) {
  const ext = extensionOf(filename) || BY_TYPE[contentType.toLowerCase()] || labelOfType(contentType)
  const tone = TONES.find(([, names]) => names.test(ext))?.[0] ?? (contentType.startsWith('image/') ? 'image' : 'other')
  return { label: (SHORT[ext] ?? ext).slice(0, 4).toUpperCase(), tone }
}

const begins = (magic: string) => (head: Uint8Array) => [...magic].every((c, i) => head[i] === c.charCodeAt(0))

/** Whether content is a PDF, by how it begins. */
export const isPdf = begins('%PDF-')
/** Whether content is a ZIP (as office documents, Outlook for Mac archives and Wallet passes are), by how it begins. */
export const isZip = begins('PK\x03\x04')
/** Whether content is an old-style compound file, as .doc, .xls and an encrypted .docx are, by how it begins. */
export const isCompoundFile = begins('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')

/** Whether a file is an iCalendar file, by its type or name. */
export const isCalendarFile = ({ filename, contentType }: { filename?: string | null; contentType: string }) =>
  /^(text\/calendar|application\/ics)$/i.test(contentType) || /\.ics$/i.test(filename ?? '')

/** Whether a file is an Apple Wallet pass, by its type or name. */
export const isPass = ({ filename, contentType }: { filename?: string | null; contentType: string }) =>
  /^application\/vnd\.apple\.pkpass$/i.test(contentType) || /\.pkpass$/i.test(filename ?? '')

/** The documents with pages to show a picture of, by extension, with how such a file begins. */
const PAGED: [RegExp, (head: Uint8Array) => boolean][] = [
  [/^pdf$/, isPdf],
  [/^(docx|xlsx|xlsm|pptx|odt|ods|odp|pages|numbers|key)$/, isZip],
  [/^(doc|xls|ppt)$/, isCompoundFile],
  [/^(txt|md|csv|tsv|rtf)$/, (head) => !head.includes(0)],
]

const extensionOf = (filename: string) => nameParts(filename.trim()).ext.slice(1).toLowerCase()

/** Whether a file has pages to show a picture of, by its name: a PDF, an office document or text. */
export const hasPages = (filename: string) => PAGED.some(([names]) => names.test(extensionOf(filename)))

/**
 * Whether the system may be handed a file to draw its first page: a document by its name and by how it begins, so a
 * file named as one but something else (a shortcut, a link) never reaches the system's drawing of it.
 */
export function drawable(filename: string, content: Uint8Array) {
  const extension = extensionOf(filename)
  return PAGED.some(([names, starts]) => names.test(extension) && starts(content.subarray(0, 4096)))
}

/** A file's type as given, where it is one type and nothing more (no parameters, no line breaks); else application/octet-stream. */
export const fileType = (given: unknown): string => (typeof given === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(given) ? given : 'application/octet-stream')

const PICTURES = /^image\/(jpeg|png|gif|webp|bmp)$/i

/** Whether the window can draw the file as a picture (Chromium has no HEIC or TIFF). */
export const isPicture = (contentType: string) => PICTURES.test(contentType)

/** How the window shows a file itself, without saving it. */
export type Look = 'picture' | 'pdf' | 'text' | 'audio' | 'video'

/** What Chromium shows of each look, by type and by extension; never HTML or SVG, which could run. */
const LOOKS: [Look, RegExp, RegExp][] = [
  ['picture', PICTURES, /^(jpe?g|png|gif|webp|bmp)$/],
  ['pdf', /^application\/pdf$/i, /^pdf$/],
  ['text', /^(text\/(plain|csv|tab-separated-values|markdown)|application\/json)$/i, /^(txt|text|md|markdown|csv|tsv|log|json)$/],
  ['audio', /^audio\/(mpeg|mp3|mp4|x-m4a|aac|wav|x-wav|ogg|webm|flac)$/i, /^(mp3|m4a|aac|wav|ogg|oga|flac)$/],
  ['video', /^video\/(mp4|webm)$/i, /^(mp4|m4v|webm)$/],
]

/** How the window shows a file, by its type, or by its name where the type says nothing; undefined where it can't. */
export const lookOf = ({ filename, contentType }: { filename: string; contentType: string }) =>
  LOOKS.find(([, type]) => type.test(contentType.trim()))?.[0] ?? LOOKS.find(([, , names]) => names.test(extensionOf(filename)))?.[0]
