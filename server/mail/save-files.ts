import { writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

/*
 * Save all: writes a message's attachments into one folder. Existing files are never overwritten; the new file gets a
 * number like the Finder's copies ("report 2.pdf", "report 3.pdf").
 */

// File systems allow 255 bytes per name; leaves room for the copy number.
const LONGEST = 200
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i

/** A file name that is safe to write: no path separators or colons, not hidden, not too long, never empty. */
export function safeName(name: string | null | undefined, fallback = 'attachment') {
  let cleaned = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/^[\s.]+/, '')
    .replace(/[\s.]+$/, '')
  // Too long names are cut before the extension, which is kept.
  const ext = extname(cleaned).length <= 16 ? extname(cleaned) : ''
  while (Buffer.byteLength(cleaned) > LONGEST) cleaned = `${[...cleaned.slice(0, cleaned.length - ext.length)].slice(0, -1).join('')}${ext}`
  cleaned = cleaned.trim()
  // Windows reserves these names for devices.
  if (RESERVED.test(cleaned)) cleaned = `_${cleaned}`
  return cleaned || fallback
}

/** The name with ` n` inserted before the extension ("report 2.pdf"); the first copy keeps the plain name. */
export function numbered(name: string, n: number) {
  if (n < 2) return name
  const ext = extname(name)
  return `${name.slice(0, name.length - ext.length)} ${n}${ext}`
}

/** Writes `files` into `folder`; resolves to the names they were saved under. */
export async function saveFiles(folder: string, files: { filename?: string | null; content: Buffer }[]) {
  const saved = []
  for (const [i, file] of files.entries()) {
    const name = safeName(file.filename, `attachment-${i + 1}`)
    for (let n = 1; ; n++) {
      try {
        // 'wx' fails if the name exists, so nothing is overwritten even if another app writes there concurrently.
        await writeFile(join(folder, numbered(name, n)), file.content, { flag: 'wx' })
        saved.push(numbered(name, n))
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
  }
  return saved
}
