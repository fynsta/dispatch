import { describe, expect, it } from 'vitest'
import { drawable, hasPages, kindOf, nameParts } from './filekinds.ts'

describe('a file’s kind', () => {
  it('is its extension, up to four letters', () => {
    expect(kindOf('Q3 Board Pack.pdf', 'application/pdf')).toEqual({ label: 'PDF', tone: 'pdf' })
    expect(kindOf('Budget.xlsx', 'application/octet-stream')).toEqual({ label: 'XLSX', tone: 'sheet' })
  })

  it('has a short name for a long extension', () => {
    expect(kindOf('BoardingPass.pkpass', 'application/vnd.apple.pkpass').label).toBe('PASS')
    expect(nameParts('BoardingPass.pkpass')).toEqual({ stem: 'BoardingPass', ext: '.pkpass' })
  })

  it('comes from the type of a file without an extension', () => {
    expect(kindOf('notes', 'text/plain').label).toBe('TXT')
    expect(kindOf('photo', 'image/jpeg')).toEqual({ label: 'JPEG', tone: 'image' })
  })

  it('takes no dot in a name for an extension that is no extension', () => {
    expect(nameParts('Mr. Smith’s long-awaited report')).toEqual({ stem: 'Mr. Smith’s long-awaited report', ext: '' })
  })
})

describe('a file the system may draw the first page of', () => {
  const bytes = (text: string) => Buffer.from(text, 'latin1')

  it('is a document, by its name', () => {
    expect(hasPages('deck.pdf')).toBe(true)
    expect(hasPages('Budget.xlsx')).toBe(true)
    expect(hasPages('archive.zip')).toBe(false)
    expect(hasPages('photo.jpg')).toBe(false)
  })

  it('begins as its kind does', () => {
    expect(drawable('deck.pdf', bytes('%PDF-1.7 …'))).toBe(true)
    expect(drawable('Budget.xlsx', bytes('PK\x03\x04…'))).toBe(true)
    expect(drawable('Old.doc', bytes('\xd0\xcf\x11\xe0…'))).toBe(true)
    expect(drawable('notes.txt', bytes('Hello'))).toBe(true)
  })

  it('is never a file named as a document that is something else, or a shortcut', () => {
    expect(drawable('deck.pdf', bytes('[InternetShortcut]\nURL=file://evil/share'))).toBe(false)
    expect(drawable('notes.txt', bytes('L\0\0\0\x01\x14\x02\0'))).toBe(false)
    expect(drawable('report.url', bytes('[InternetShortcut]'))).toBe(false)
    expect(drawable('report.pdf.lnk', bytes('%PDF-'))).toBe(false)
    expect(drawable('deck.pdf ', bytes('%PDF-'))).toBe(true)
  })
})
