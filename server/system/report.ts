import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { arch, release } from 'node:os'
import { builtFrom } from '../build.ts'
import { logFile } from '../log.ts'
import { version } from '../platform.ts'

/** Recipient of Help → Report a Bug. */
export const REPORTS_TO = 'fynn@fynnstarke.com'

const TAIL = 1024 * 1024 // bytes of the newest log a report attaches
const SYSTEMS: Partial<Record<NodeJS.Platform, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

/** A draft bug report: build and system info, with the newest part of the log attached if there is one. */
export function bugReport() {
  const build = [version(), builtFrom()].filter(Boolean).join(' · ')
  const system = `${SYSTEMS[process.platform] ?? process.platform} ${process.getSystemVersion?.() ?? release()} (${arch()})`
  const log = tailOf(logFile())
  return {
    to: REPORTS_TO,
    subject: 'Bug in Dispatch',
    about: `Dispatch ${build}, ${system}${process.versions.electron ? `, Electron ${process.versions.electron}` : ''}`,
    attachments: log ? [{ filename: 'dispatch.log', contentType: 'text/plain', size: log.length, content: log.toString('base64') }] : [],
  }
}

/** The last TAIL bytes of `file`, starting at the first whole line; null when there is no readable file. */
function tailOf(file: string | null) {
  if (!file) return null
  let fd
  try {
    const size = statSync(file).size
    const start = Math.max(0, size - TAIL)
    const bytes = Buffer.alloc(size - start)
    fd = openSync(file, 'r')
    readSync(fd, bytes, 0, bytes.length, start)
    return start ? bytes.subarray(bytes.indexOf('\n') + 1) : bytes
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
