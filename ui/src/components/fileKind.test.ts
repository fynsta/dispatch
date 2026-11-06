import { describe, expect, it } from 'vitest'
import { kindOf, nameParts } from './fileKind'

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
