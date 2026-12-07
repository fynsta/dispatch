import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import * as log from './log.ts'
import { numbered, safeName } from './text/filenames.ts'

export async function freshName(name: string, make: (name: string) => Promise<unknown>, from = 1): Promise<string> {
  for (let n = from; ; n++) {
    try {
      await make(numbered(name, n))
      return numbered(name, n)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

export const writeFresh = (folder: string, name: string, content: string | Uint8Array, from = 1) =>
  freshName(name, (fresh) => writeFile(join(folder, fresh), content, { flag: 'wx' }), from)

// macOS and Windows ask before opening a file marked as downloaded.
export async function markDownloaded(path: string) {
  try {
    if (process.platform === 'darwin') await promisify(execFile)('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};Dispatch;`, path])
    if (process.platform === 'win32') await writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n')
  } catch (error) {
    log.warn('files: could not mark a saved file as downloaded', { error })
  }
}

export async function saveFiles(folder: string, files: { filename?: string | null; content: Buffer }[]) {
  const saved = []
  for (const [i, file] of files.entries()) {
    const name = await writeFresh(folder, safeName(file.filename, `attachment-${i + 1}`), file.content)
    await markDownloaded(join(folder, name))
    saved.push(name)
  }
  return saved
}
