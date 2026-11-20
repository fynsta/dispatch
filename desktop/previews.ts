import { BrowserWindow, nativeImage } from 'electron'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { safeName } from '../server/text/filenames.ts'
import { drawable } from '../server/mail/filekinds.ts'

// Quick Look and thumbnails need a file, so an attachment is written into a temporary folder that is removed when
// Dispatch quits.
let previews: string | undefined
function previewFile(filename: string, content: Buffer) {
  previews ??= mkdtempSync(join(tmpdir(), 'dispatch-quicklook-'))
  // One folder per file keeps the original file name, which Quick Look shows and uses to determine the file type.
  const folder = mkdtempSync(join(previews, 'file-'))
  const path = join(folder, safeName(basename(filename)))
  writeFileSync(path, content)
  return path
}

export function quickLook(filename: string, content: Buffer) {
  const path = previewFile(filename, content)
  ;(BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.previewFile(path, basename(path))
}

/**
 * A small picture of a document's first page, as the Finder shows it; null where the system has none for its kind. Only
 * a file that is a document by its name and its first bytes is handed to the system, as the sender chose both.
 */
export async function thumbnail(filename: string, content: Buffer) {
  if (!drawable(safeName(basename(filename)), content)) return null
  const path = previewFile(filename, content)
  try {
    const image = await nativeImage.createThumbnailFromPath(path, { width: 96, height: 96 })
    return image.isEmpty() ? null : image.toPNG()
  } catch {
    return null
  } finally {
    rmSync(dirname(path), { recursive: true, force: true })
  }
}

export function removePreviews() {
  if (previews) rmSync(previews, { recursive: true, force: true })
}
