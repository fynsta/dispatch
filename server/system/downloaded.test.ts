import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as downloaded from './downloaded.ts'

const saveDownloads = (folder, files) => downloaded.saveDownloads(folder, files, (error) => { throw error })

it('saves the other files too when one has a very long name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-save-'))
  const saved = await saveDownloads(dir, [
    { filename: 'first.txt', content: Buffer.from('1') },
    { filename: `${'long '.repeat(80)}.pdf`, content: Buffer.from('2') },
    { filename: 'last.txt', content: Buffer.from('3') },
  ])
  expect(saved).toHaveLength(3)
  expect(readdirSync(dir)).toHaveLength(3)
})

it.runIf(process.platform === 'darwin')('marks what it saves as downloaded', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-save-'))
  const [name] = await saveDownloads(dir, [{ filename: 'run me.command', content: Buffer.from('#!/bin/sh') }])
  expect(execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', join(dir, name)], { encoding: 'utf8' })).toMatch(/^0081;[0-9a-f]+;Dispatch;/)
})

describe('saveDownloads', () => {
  let folder
  beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'save-files-'))))
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('saves every file and writes over nothing', async () => {
    writeFileSync(join(folder, 'report.pdf'), 'mine')
    const files = [
      { filename: 'report.pdf', content: Buffer.from('first') },
      { filename: 'report.pdf', content: Buffer.from('second') },
      { filename: 'notes.txt', content: Buffer.from('notes') },
      { content: Buffer.from('nameless') },
    ]
    expect(await saveDownloads(folder, files)).toEqual(['report 2.pdf', 'report 3.pdf', 'notes.txt', 'attachment-4'])
    expect(readdirSync(folder).sort()).toEqual(['attachment-4', 'notes.txt', 'report 2.pdf', 'report 3.pdf', 'report.pdf'])
    expect(readFileSync(join(folder, 'report.pdf'), 'utf8')).toBe('mine')
    expect(readFileSync(join(folder, 'report 3.pdf'), 'utf8')).toBe('second')
  })

  it('keeps a file inside the folder whatever its name says', async () => {
    expect(await saveDownloads(folder, [{ filename: '../escape.txt', content: Buffer.from('x') }])).toEqual(['escape.txt'])
    expect(readdirSync(folder)).toEqual(['escape.txt'])
  })
})
