// Names for the files Dispatch writes or hands to the system (attachments, exported mail, PDFs), which the server and
// the window name alike.
import { phrase } from './i18n.ts'

// File systems allow 255 bytes per name; leaves room for a copy number.
const LONGEST = 200
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i

/**
 * A file's name split before its extension ("report" and ".pdf"), so it can be shortened or numbered and keep it. A name
 * that only starts with a dot has none, nor does one whose last dot is followed by a space or by more than seven characters.
 */
export function nameParts(name: string) {
  const dot = name.lastIndexOf('.')
  return dot > 0 && name.length - dot <= 8 && !/\s/.test(name.slice(dot)) ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: '' }
}

const bytesOf = (text: string) => new TextEncoder().encode(text).length

/** A file name that is safe to write: no path separators or colons, not hidden, not too long, never empty. */
export function safeName(name: string | null | undefined, fallback = 'attachment'): string {
  let cleaned = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .replace(/[\s.]+$/, '')
  // Too long names are cut before the extension, which is kept.
  const { ext } = nameParts(cleaned)
  while (bytesOf(cleaned) > LONGEST) cleaned = `${[...cleaned.slice(0, cleaned.length - ext.length)].slice(0, -1).join('')}${ext}`
  cleaned = cleaned.trim()
  // Windows reserves these names for devices.
  if (RESERVED.test(cleaned)) cleaned = `_${cleaned}`
  return cleaned || fallback
}

/** A file name for a message, from its subject, with `ext`; "Message", as each side's `say` translates it, without one. */
export const messageFileName = (subject: string | null | undefined, ext: string, say: (text: string) => string): string => `${safeName(subject, say(phrase('Message')))}.${ext}`

/** The name with ` n` inserted before the extension ("report 2.pdf"); the first copy keeps the plain name. */
export function numbered(name: string, n: number): string {
  if (n < 2) return name
  const { stem, ext } = nameParts(name)
  return `${stem} ${n}${ext}`
}
