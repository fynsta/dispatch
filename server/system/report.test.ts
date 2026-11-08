import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { platform } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as build from '../build.ts'
import * as log from '../log.ts'
import { bugReport, REPORTS_TO } from './report.ts'

vi.mock('../build.ts', { spy: true })
vi.mock('../log.ts', { spy: true })
platform.version = '1.2.3'

beforeEach(() => {
  standIn(build, { builtFrom: () => '3d3e8e5' })
  standIn(log, { logFile: () => null })
})

const logged = (text) => {
  const file = join(mkdtempSync(join(tmpdir(), 'dispatch-report-')), 'dispatch.log')
  writeFileSync(file, text)
  vi.mocked(log.logFile).mockReturnValue(file)
}
const attached = (report) => Buffer.from(report.attachments[0].content, 'base64').toString()

describe('bugReport', () => {
  it('names the build and the system it ran on', () => {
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
