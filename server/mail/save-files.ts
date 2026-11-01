import { writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

/**
 * A message's attachments saved at once, as Save all saves them: into one folder the user picked, each under its own
 * name. A file the folder has already is never written over: the new one takes the name with a number, as the Finder
 * numbers copies, "report 2.pdf", then "report 3.pdf".
 */

// File systems take 255 bytes of a name; room is left for the number a copy gets.
const LONGEST = 200
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i

/**
 * A name a file can have in the Finder: no folders, no slashes or colons, not hidden, not too long, and never empty.
 */
export function safeName(name: string | null | undefined, fallback = 'attachment') {
  let cleaned = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/^[\s.]+/, '')
    .replace(/[\s.]+$/, '')
  // Too long, it is cut in the middle, where the extension still ends it.
  const ext = extname(cleaned).length <= 16 ? extname(cleaned) : ''
  while (Buffer.byteLength(cleaned) > LONGEST) cleaned = `${[...cleaned.slice(0, cleaned.length - ext.length)].slice(0, -1).join('')}${ext}`
  cleaned = cleaned.trim()
  // Windows keeps these names for its devices.
  if (RESERVED.test(cleaned)) cleaned = `_${cleaned}`
  return cleaned || fallback
}

/**
 * The name with `n` before its extension, as the Finder numbers a copy: "report 2.pdf"; the first keeps its own.
 */
export function numbered(name: string, n: number) {
  if (n < 2) return name
  const ext = extname(name)
  return `${name.slice(0, name.length - ext.length)} ${n}${ext}`
}

/**
 * Writes `files`, { filename, content } each, into `folder`, and resolves to the names they were saved under.
 */
export async function saveFiles(folder: string, files: { filename?: string | null; content: Buffer }[]) {
  const saved = []
  for (const [i, file] of files.entries()) {
    const name = safeName(file.filename, `attachment-${i + 1}`)
    for (let n = 1; ; n++) {
      try {
        // 'wx' fails where the name is taken, so nothing is written over even if another app saves there meanwhile.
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
