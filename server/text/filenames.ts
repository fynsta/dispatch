import { phrase } from './i18n.ts'

const LONGEST = 200
// Windows reserves these names for devices.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i

export function nameParts(name: string) {
  const dot = name.lastIndexOf('.')
  return dot > 0 && name.length - dot <= 8 && !/\s/.test(name.slice(dot)) ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: '' }
}

const bytesOf = (text: string) => new TextEncoder().encode(text).length

export function safeName(name: string | null | undefined, fallback = 'attachment'): string {
  let cleaned = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .replace(/[\s.]+$/, '')
  const { ext } = nameParts(cleaned)
  while (bytesOf(cleaned) > LONGEST) cleaned = `${[...cleaned.slice(0, cleaned.length - ext.length)].slice(0, -1).join('')}${ext}`
  cleaned = cleaned.trim()
  if (RESERVED.test(cleaned)) cleaned = `_${cleaned}`
  return cleaned || fallback
}

export const messageFileName = (subject: string | null | undefined, ext: string, say: (text: string) => string): string => `${safeName(subject, say(phrase('Message')))}.${ext}`

export const eventFileName = (summary: string, say: (text: string) => string): string => `${safeName(summary, say(phrase('Untitled event')))}.ics`

export function numbered(name: string, n: number): string {
  if (n < 2) return name
  const { stem, ext } = nameParts(name)
  return `${stem} ${n}${ext}`
}
