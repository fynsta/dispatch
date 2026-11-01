import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { numbered, safeName, saveFiles } from './save-files.ts'

describe('safeName', () => {
  it('keeps a plain name', () => expect(safeName('Q3 report.pdf')).toBe('Q3 report.pdf'))

  it('takes no folders, colons or control characters, and hides nothing', () => {
    expect(safeName('../../etc/passwd')).toBe('etc passwd')
    expect(safeName('a:b\\c.txt')).toBe('a b c.txt')
    expect(safeName('.bashrc')).toBe('bashrc')
    expect(safeName('bad\u0000name\n.txt')).toBe('badname.txt')
  })

  it('cuts a name the file system would refuse, keeping its extension', () => {
    const long = safeName(`${'long name '.repeat(40)}.pdf`)
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200)
    expect(long.endsWith('.pdf')).toBe(true)
    expect(Buffer.byteLength(safeName(`${'ä'.repeat(300)}.txt`))).toBeLessThanOrEqual(200)
  })

  it('leaves out what Windows does not take: its devices’ names, a trailing dot, and the characters it forbids', () => {
    expect(safeName('NUL.txt')).toBe('_NUL.txt')
    expect(safeName('invoice.pdf.exe.')).toBe('invoice.pdf.exe')
    expect(safeName('what?.pdf')).toBe('what .pdf')
  })

  it('names a file without one', () => {
    expect(safeName(undefined)).toBe('attachment')
    expect(safeName('...', 'attachment-2')).toBe('attachment-2')
  })
})

it('saves the other files of a message too when one has a very long name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-save-'))
  const saved = await saveFiles(dir, [
    { filename: 'first.txt', content: Buffer.from('1') },
    { filename: `${'long '.repeat(80)}.pdf`, content: Buffer.from('2') },
    { filename: 'last.txt', content: Buffer.from('3') },
  ])
  expect(saved).toHaveLength(3)
  expect(readdirSync(dir)).toHaveLength(3)
})

describe('numbered', () => {
  it('numbers a copy before its extension, as the Finder does', () => {
    expect(numbered('report.pdf', 1)).toBe('report.pdf')
    expect(numbered('report.pdf', 2)).toBe('report 2.pdf')
    expect(numbered('archive.tar.gz', 3)).toBe('archive.tar 3.gz')
    expect(numbered('README', 2)).toBe('README 2')
  })
})

describe('saveFiles', () => {
  let folder
  beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'save-files-'))))
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('saves every file, numbering names the folder or the message has already, and writes over nothing', async () => {
    writeFileSync(join(folder, 'report.pdf'), 'mine')
    const files = [
      { filename: 'report.pdf', content: Buffer.from('first') },
      { filename: 'report.pdf', content: Buffer.from('second') },
      { filename: 'notes.txt', content: Buffer.from('notes') },
      { content: Buffer.from('nameless') },
    ]
    expect(await saveFiles(folder, files)).toEqual(['report 2.pdf', 'report 3.pdf', 'notes.txt', 'attachment-4'])
    expect(readdirSync(folder).sort()).toEqual(['attachment-4', 'notes.txt', 'report 2.pdf', 'report 3.pdf', 'report.pdf'])
    expect(readFileSync(join(folder, 'report.pdf'), 'utf8')).toBe('mine')
    expect(readFileSync(join(folder, 'report 3.pdf'), 'utf8')).toBe('second')
  })

  it('keeps a file inside the folder whatever its name says', async () => {
    expect(await saveFiles(folder, [{ filename: '../escape.txt', content: Buffer.from('x') }])).toEqual(['escape.txt'])
    expect(readdirSync(folder)).toEqual(['escape.txt'])
  })
})
