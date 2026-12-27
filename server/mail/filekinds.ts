import { nameParts } from '../text/filenames.ts'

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

const SHORT: Record<string, string> = { pkpass: 'pass', numbers: 'num', pages: 'page' }

const BY_TYPE: Record<string, string> = {
  'text/plain': 'txt',
  'text/calendar': 'ics',
  'application/pdf': 'pdf',
  'message/rfc822': 'eml',
  'application/vnd.google-apps.document': 'docx',
  'application/vnd.google-apps.spreadsheet': 'xlsx',
  'application/vnd.google-apps.presentation': 'pptx',
}

const labelOfType = (contentType: string) => {
  const subtype = contentType.split('/')[1] ?? ''
  return /^(vnd|x)[.-]/i.test(subtype) ? '' : subtype.split(/[.+-]/)[0]
}

export function kindOf(filename: string, contentType: string) {
  const ext = extensionOf(filename) || BY_TYPE[contentType.toLowerCase()] || labelOfType(contentType)
  const tone = TONES.find(([, names]) => names.test(ext))?.[0] ?? (contentType.startsWith('image/') ? 'image' : 'other')
  return { label: (SHORT[ext] ?? ext).slice(0, 4).toUpperCase(), tone }
}

const begins = (magic: string) => (head: Uint8Array) => [...magic].every((c, i) => head[i] === c.charCodeAt(0))

export const isPdf = begins('%PDF-')
export const isZip = begins('PK\x03\x04')
export const isCompoundFile = begins('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')

const CALENDAR_TYPES = ['text/calendar', 'application/ics']

export const CALENDAR_ACCEPT = ['.ics', ...CALENDAR_TYPES].join(',')

export const isCalendarFile = ({ filename, contentType }: { filename?: string | null; contentType: string }) =>
  CALENDAR_TYPES.includes(contentType.toLowerCase()) || /\.ics$/i.test(filename ?? '')

const CONTACT_TYPES = ['text/vcard', 'text/x-vcard', 'text/directory']

export const CONTACT_ACCEPT = ['.vcf', ...CONTACT_TYPES].join(',')

export const isContactFile = ({ filename, contentType }: { filename?: string | null; contentType: string }) =>
  CONTACT_TYPES.includes(contentType.toLowerCase()) || /\.vcf$/i.test(filename ?? '')

export const opensInDispatch = (name: string) => /\.(ics|vcf|eml)$/i.test(name)

export const isPass = ({ filename, contentType }: { filename?: string | null; contentType: string }) =>
  /^application\/vnd\.apple\.pkpass$/i.test(contentType) || /\.pkpass$/i.test(filename ?? '')

const PAGED: [RegExp, (head: Uint8Array) => boolean][] = [
  [/^pdf$/, isPdf],
  [/^(docx|xlsx|xlsm|pptx|odt|ods|odp|pages|numbers|key)$/, isZip],
  [/^(doc|xls|ppt)$/, isCompoundFile],
  [/^(txt|md|csv|tsv|rtf)$/, (head) => !head.includes(0)],
]

const extensionOf = (filename: string) => nameParts(filename.trim()).ext.slice(1).toLowerCase()

export const hasPages = (filename: string) => PAGED.some(([names]) => names.test(extensionOf(filename)))

export function drawable(filename: string, content: Uint8Array) {
  const extension = extensionOf(filename)
  return PAGED.some(([names, starts]) => names.test(extension) && starts(content.subarray(0, 4096)))
}

export const fileType = (given: unknown): string => (typeof given === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(given) ? given : 'application/octet-stream')

const PICTURES = /^image\/(jpeg|png|gif|webp|bmp)$/i

export const isPicture = (contentType: string) => PICTURES.test(contentType)

export type Look = 'picture' | 'pdf' | 'text' | 'audio' | 'video'

const LOOKS: [Look, RegExp, RegExp][] = [
  ['picture', PICTURES, /^(jpe?g|png|gif|webp|bmp)$/],
  ['pdf', /^application\/pdf$/i, /^pdf$/],
  ['text', /^(text\/(plain|csv|tab-separated-values|markdown)|application\/json)$/i, /^(txt|text|md|markdown|csv|tsv|log|json)$/],
  ['audio', /^audio\/(mpeg|mp3|mp4|x-m4a|aac|wav|x-wav|ogg|webm|flac)$/i, /^(mp3|m4a|aac|wav|ogg|oga|flac)$/],
  ['video', /^video\/(mp4|webm)$/i, /^(mp4|m4v|webm)$/],
]

type Named = { filename: string; contentType: string }

export const lookOf = ({ filename, contentType }: Named) =>
  LOOKS.find(([, type]) => type.test(contentType.trim()))?.[0] ?? LOOKS.find(([, , names]) => names.test(extensionOf(filename)))?.[0]

const isOffice = ({ filename, contentType }: Named) => /^(docx|docm|xlsx|xlsm|pptx|pptm)$/.test(extensionOf(filename)) || /^application\/vnd\.openxmlformats-officedocument\./i.test(contentType)

export const isSearchable = (file: Named) => ['pdf', 'text'].includes(lookOf(file) ?? '') || isOffice(file)
