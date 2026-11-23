import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * Writes `text` to `path` atomically: to a temporary file (mode 0600) beside it, fsynced, then renamed over the target.
 * It reads nothing of the server's, so the desktop app writes its files with it too.
 */
export function writeWhole(path: string, text: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`)
  const fd = openSync(temporary, 'w', 0o600)
  try {
    writeSync(fd, Buffer.from(text))
    fsyncSync(fd)
  } catch (error) {
    closeSync(fd)
    unlinkSync(temporary)
    throw error
  }
  closeSync(fd)
  try {
    renameSync(temporary, path)
  } catch (error) {
    unlinkSync(temporary)
    throw error
  }
}
