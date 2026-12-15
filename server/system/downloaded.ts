import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { writeFresh } from '../freshFile.ts'
import { safeName } from '../text/filenames.ts'
import { SECOND_MS } from '../text/dates.ts'

const NOT_YET_OPENED = '0081'
const quarantine = () => `${NOT_YET_OPENED};${Math.floor(Date.now() / SECOND_MS).toString(16)};Dispatch;`
const FROM_THE_INTERNET = '[ZoneTransfer]\r\nZoneId=3\r\n'

// macOS and Windows ask before opening a file marked as downloaded.
export async function markDownloaded(path: string) {
  if (process.platform === 'darwin') await promisify(execFile)('/usr/bin/xattr', ['-w', 'com.apple.quarantine', quarantine(), path])
  if (process.platform === 'win32') await writeFile(`${path}:Zone.Identifier`, FROM_THE_INTERNET)
}

export async function saveDownloads(folder: string, files: { filename?: string | null; content: Buffer }[], onUnmarked: (error: unknown) => void) {
  const saved = []
  for (const [i, file] of files.entries()) {
    const name = await writeFresh(folder, safeName(file.filename, `attachment-${i + 1}`), file.content)
    await markDownloaded(join(folder, name)).catch(onUnmarked)
    saved.push(name)
  }
  return saved
}
