import { describe, expect, it } from 'vitest'
import { drawable, hasPages, kindOf, lookOf, nameParts } from './filekinds.ts'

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

  it('takes a Google document for the Office one it is like, and makes up no label from another vendor’s type', () => {
    expect(kindOf('Q3 Budget', 'application/vnd.google-apps.spreadsheet')).toEqual({ label: 'XLSX', tone: 'sheet' })
    expect(kindOf('Kickoff agenda', 'application/vnd.google-apps.document')).toEqual({ label: 'DOCX', tone: 'doc' })
    expect(kindOf('Pitch', 'application/vnd.google-apps.presentation')).toEqual({ label: 'PPTX', tone: 'slides' })
    expect(kindOf('Sketch', 'application/vnd.google-apps.drawing')).toEqual({ label: '', tone: 'other' })
    expect(kindOf('setup', 'application/x-apple-diskimage')).toEqual({ label: '', tone: 'other' })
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

describe('how the window shows a file itself', () => {
  it('goes by its type', () => {
    expect(lookOf({ filename: 'scan', contentType: 'application/pdf' })).toBe('pdf')
    expect(lookOf({ filename: 'IMG_1', contentType: 'image/JPEG' })).toBe('picture')
    expect(lookOf({ filename: 'prices', contentType: 'text/csv' })).toBe('text')
    expect(lookOf({ filename: 'memo', contentType: 'audio/mpeg' })).toBe('audio')
    expect(lookOf({ filename: 'clip', contentType: 'video/mp4' })).toBe('video')
  })

  it('goes by its name where the sender gave no type', () => {
    expect(lookOf({ filename: 'Invoice.PDF', contentType: 'application/octet-stream' })).toBe('pdf')
    expect(lookOf({ filename: 'notes.md', contentType: 'application/octet-stream' })).toBe('text')
  })

  it('leaves to the system what the window can’t show, or would run', () => {
    expect(lookOf({ filename: 'Budget.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })).toBeUndefined()
    expect(lookOf({ filename: 'photo.heic', contentType: 'image/heic' })).toBeUndefined()
    expect(lookOf({ filename: 'page.html', contentType: 'text/html' })).toBeUndefined()
    expect(lookOf({ filename: 'logo.svg', contentType: 'image/svg+xml' })).toBeUndefined()
  })
})
