import { BrowserWindow, nativeImage } from 'electron'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { safeName } from '../server/text/filenames.ts'
import { drawable } from '../server/mail/filekinds.ts'
import { markDownloaded } from '../server/system/downloaded.ts'

let previews: string | undefined
function previewFile(filename: string, content: Buffer) {
  previews ??= mkdtempSync(join(tmpdir(), 'dispatch-quicklook-'))
  const folder = mkdtempSync(join(previews, 'file-'))
  const path = join(folder, safeName(basename(filename)))
  writeFileSync(path, content)
  return path
}

export async function quickLook(filename: string, content: Buffer) {
  const path = previewFile(filename, content)
  await markDownloaded(path).catch((error) => console.warn('Could not mark a previewed file as downloaded', error))
  ;(BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.previewFile(path, basename(path))
}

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
