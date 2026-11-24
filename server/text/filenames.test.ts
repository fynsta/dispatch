import { describe, expect, it } from 'vitest'
import { messageFileName, nameParts, numbered, safeName } from './filenames.ts'

const bytes = (text: string) => new TextEncoder().encode(text).length

describe('safeName', () => {
  it('keeps a plain name', () => expect(safeName('Q3 report.pdf')).toBe('Q3 report.pdf'))

  it('takes no folders, colons or control characters', () => {
    expect(safeName('../../etc/passwd')).toBe('etc passwd')
    expect(safeName('a:b\\c.txt')).toBe('a b c.txt')
    expect(safeName('.bashrc')).toBe('bashrc')
    expect(safeName('bad\u0000name\n.txt')).toBe('badname.txt')
  })

  it('cuts a name the file system would refuse', () => {
    const long = safeName(`${'long name '.repeat(40)}.pdf`)
    expect(bytes(long)).toBeLessThanOrEqual(200)
    expect(long.endsWith('.pdf')).toBe(true)
    expect(bytes(safeName(`${'ä'.repeat(300)}.txt`))).toBeLessThanOrEqual(200)
  })

  it('leaves out what Windows does not take', () => {
    expect(safeName('NUL.txt')).toBe('_NUL.txt')
    expect(safeName('invoice.pdf.exe.')).toBe('invoice.pdf.exe')
    expect(safeName('what?.pdf')).toBe('what .pdf')
  })

  it('names a file without one', () => {
    expect(safeName(undefined)).toBe('attachment')
    expect(safeName('...', 'attachment-2')).toBe('attachment-2')
  })
})

it('names a message’s file after its subject', () => {
  const say = (text: string) => text
  expect(messageFileName('Re: Q3 / Q4 plans', 'eml', say)).toBe('Re Q3 Q4 plans.eml')
  expect(messageFileName('Lunch?', 'pdf', say)).toBe('Lunch.pdf')
  expect(messageFileName('  ', 'mbox', say)).toBe('Message.mbox')
})

describe('nameParts', () => {
  it('splits a name before its extension', () => {
    expect(nameParts('BoardingPass.pkpass')).toEqual({ stem: 'BoardingPass', ext: '.pkpass' })
  })

  it('takes no dot in a name for an extension', () => {
    expect(nameParts('Mr. Smith’s long-awaited report')).toEqual({ stem: 'Mr. Smith’s long-awaited report', ext: '' })
  })
})

describe('numbered', () => {
  it('numbers a copy before its extension, as the Finder does', () => {
    expect(numbered('report.pdf', 1)).toBe('report.pdf')
    expect(numbered('report.pdf', 2)).toBe('report 2.pdf')
    expect(numbered('archive.tar.gz', 3)).toBe('archive.tar 3.gz')
    expect(numbered('README', 2)).toBe('README 2')
    expect(numbered('Projects.2025.mbox', 2)).toBe('Projects.2025 2.mbox')
  })
})
