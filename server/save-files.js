import { writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

/**
 * A message's attachments saved at once, as Save all saves them: into one folder the user picked, each under its own
 * name. A file the folder has already is never written over: the new one takes the name with a number, as the Finder
 * numbers copies, "report 2.pdf", then "report 3.pdf".
 */

/** A name a file can have in the Finder: no folders, no slashes or colons, not hidden, and never empty. */
export function safeName(name, fallback = 'attachment') {
  const cleaned = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\:]/g, ' ')
    .replace(/^[\s.]+/, '')
    .trim()
  return cleaned || fallback
}

/** The name with `n` before its extension, as the Finder numbers a copy: "report 2.pdf"; the first keeps its own. */
export function numbered(name, n) {
  if (n < 2) return name
  const ext = extname(name)
  return `${name.slice(0, name.length - ext.length)} ${n}${ext}`
}

/** Writes `files`, { filename, content } each, into `folder`, and resolves to the names they were saved under. */
export async function saveFiles(folder, files) {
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
        if (error.code !== 'EEXIST') throw error
      }
    }
  }
  return saved
}
