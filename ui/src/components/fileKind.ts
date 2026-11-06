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
const BY_TYPE: Record<string, string> = { 'text/plain': 'txt', 'text/calendar': 'ics', 'application/pdf': 'pdf', 'message/rfc822': 'eml' }

/** A file's name split before its extension, so a long name can be shortened in the middle and keep it. */
export function nameParts(filename: string) {
  const dot = filename.lastIndexOf('.')
  return dot > 0 && filename.length - dot <= 8 && !/\s/.test(filename.slice(dot)) ? { stem: filename.slice(0, dot), ext: filename.slice(dot) } : { stem: filename, ext: '' }
}

/** The short label a file's card shows for its kind (PDF, XLSX) and the tone it takes. */
export function kindOf(filename: string, contentType: string) {
  const ext = nameParts(filename).ext.slice(1).toLowerCase() || BY_TYPE[contentType.toLowerCase()] || contentType.split('/')[1]?.split(/[.+-]/)[0] || ''
  const tone = TONES.find(([, names]) => names.test(ext))?.[0] ?? (contentType.startsWith('image/') ? 'image' : 'other')
  return { label: (SHORT[ext] ?? ext).slice(0, 4).toUpperCase(), tone }
}

/** Whether a file has pages to show a picture of: a PDF or an office document. */
export const hasPages = (filename: string, contentType: string) => ['pdf', 'doc', 'sheet', 'slides'].includes(kindOf(filename, contentType).tone)

/** Whether the window can draw the file as a picture (Chromium has no HEIC or TIFF). */
export const isPicture = (contentType: string) => /^image\/(jpeg|png|gif|webp|bmp)$/i.test(contentType)
