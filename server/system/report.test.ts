import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { platform } from '../../test/platform.ts'

const build = vi.hoisted(() => ({ builtFrom: vi.fn(() => '3d3e8e5') }))
vi.mock('../build.ts', () => build)
const log = vi.hoisted(() => ({ logFile: vi.fn(() => null) }))
vi.mock('../log.ts', () => log)

const { bugReport, REPORTS_TO } = await import('./report.ts')
platform.version = '1.2.3'

const logged = (text) => {
  const file = join(mkdtempSync(join(tmpdir(), 'dispatch-report-')), 'dispatch.log')
  writeFileSync(file, text)
  log.logFile.mockReturnValue(file)
}
const attached = (report) => Buffer.from(report.attachments[0].content, 'base64').toString()

describe('bugReport', () => {
  it('names the build and the system it ran on', () => {
    log.logFile.mockReturnValue(null)
    const report = bugReport()
    expect(report).toMatchObject({ to: REPORTS_TO, subject: 'Bug in Dispatch', attachments: [] })
    expect(report.about).toMatch(/^Dispatch 1\.2\.3 · 3d3e8e5, (macOS|Windows|Linux) \S+ \(\w+\)/)
  })

  it('attaches the log', () => {
    logged('INFO  Dispatch started\nWARN  watcher: could not connect\n')
    const report = bugReport()
    expect(report.attachments).toMatchObject([{ filename: 'dispatch.log', contentType: 'text/plain' }])
    expect(attached(report)).toBe('INFO  Dispatch started\nWARN  watcher: could not connect\n')
  })

  it('carries only the newest megabyte of a long log, from a whole line', () => {
    const line = 'INFO  a line of the log\n'
    logged(line.repeat(Math.ceil((2 * 1024 * 1024) / line.length)))
    const text = attached(bugReport())
    expect(text.length).toBeLessThanOrEqual(1024 * 1024)
    expect(text.startsWith(line)).toBe(true)
  })
})
