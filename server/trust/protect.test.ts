import { PDFDocument } from '@cantoo/pdf-lib'
import { BlobReader, BlobWriter, TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js'
import { describe, expect, it } from 'vitest'
import { coverNote, givesPassword, isLocked, protect, textPdf } from './protect.ts'
import { setLanguage } from '../text/words.ts'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

async function zipOf(password) {
  const zip = new ZipWriter(new BlobWriter('application/zip'), password ? { password, encryptionStrength: 3 } : {})
  await zip.add('notes.txt', new TextReader('notes'))
  return Buffer.from(await (await zip.close()).arrayBuffer())
}

const plainPdf = async () => Buffer.from(await (await PDFDocument.create()).addPage().doc.save())

describe('isLocked', () => {
  it('tells encrypted files from open ones', async () => {
    expect(isLocked(await zipOf('secret'), 'a.zip')).toBe(true)
    expect(isLocked(await zipOf(), 'a.zip')).toBe(false)
    expect(isLocked(await textPdf('Message', 'Hi', 'secret'))).toBe(true)
    expect(isLocked(await plainPdf())).toBe(false)
    const cfb = Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(100)])
    expect(isLocked(cfb, 'Budget.xlsx')).toBe(true)
    expect(isLocked(cfb, 'Old.doc')).toBe(false)
    expect(isLocked(Buffer.from('hello'), 'notes.txt')).toBe(false)
  })
})

describe('givesPassword', () => {
  it('finds a password given in the text, in English or German', () => {
    expect(givesPassword('The file is attached. Password: Xk82!q')).toBe(true)
    expect(givesPassword('Das Passwort ist Sommer2026')).toBe(true)
    expect(givesPassword('Forgot your password? Reset it on the site.')).toBe(false)
  })
})

describe('protect', () => {
  it('protects the message and its files with a password', async () => {
    const { files, zipped } = await protect(
      {
        text: 'Hi Mira,\n\nthe code is 4711. Grüße, 你好',
        files: [
          { filename: 'Contract.pdf', contentType: 'application/pdf', content: await plainPdf() },
          { filename: 'Plan.png', contentType: 'image/png', content: PNG },
          { filename: 'Budget.xlsx', contentType: 'application/vnd.ms-excel', content: Buffer.from('cells') },
          { filename: 'Notes.txt', contentType: 'text/plain', content: Buffer.from('notes') },
        ],
      },
      'ABCD-EFGH-JKLM-NPQR',
    )
    expect(files.map((f) => f.filename)).toEqual(['Message.pdf', 'Contract.pdf', 'Plan.pdf', 'Files.zip'])
    expect(zipped).toEqual(['Budget.xlsx', 'Notes.txt'])
    for (const file of files) expect(isLocked(file.content, file.filename)).toBe(true)
    expect(files[0].content.toString('latin1')).not.toContain('4711')
    const reader = new ZipReader(new BlobReader(new Blob([files[3].content])), { password: 'ABCD-EFGH-JKLM-NPQR' })
    const entries = await reader.getEntries()
    expect(entries.map((e) => e.filename)).toEqual(['Budget.xlsx', 'Notes.txt'])
    expect(Buffer.from(await entries[1].getData(new Uint8ArrayWriter())).toString()).toBe('notes')
    await expect(new ZipReader(new Uint8ArrayReader(new Uint8Array(files[3].content)), { password: 'wrong' }).getEntries().then((e) => e[0].getData(new Uint8ArrayWriter()))).rejects.toThrow()
  })

  it('names files as Save all does', async () => {
    const file = (filename) => ({ filename, contentType: 'text/plain', content: Buffer.from('x') })
    const pdf = { filename: 'Q3 report.final version', contentType: 'application/pdf', content: await plainPdf() }
    const { files } = await protect({ text: 'Hi', files: [pdf, file('a/notes.txt'), file('A:NOTES.txt')] }, 'secret')
    expect(files.map((f) => f.filename)).toEqual(['Message.pdf', 'Q3 report.final version.pdf', 'Files.zip'])
    const entries = await new ZipReader(new BlobReader(new Blob([files[2].content])), { password: 'secret' }).getEntries()
    expect(entries.map((e) => e.filename)).toEqual(['a notes.txt', 'A NOTES 2.txt'])
  })

  it('says where the message is in the clear', () => {
    expect(coverNote({ files: [{}], zipped: [] })).toBe('The message is in the attached Message.pdf. It opens with the password I’m sending you another way.')
    expect(coverNote({ files: [{}, {}], zipped: ['a.xlsx'] })).toBe(
      'The message is in the attached Message.pdf, and the files with it. They open with the password I’m sending you another way. Files.zip opens with 7-Zip or The Unarchiver; the Mac’s and Windows’ own can’t open it.',
    )
  })

  it('says it in the language spoken', () => {
    setLanguage('de')
    try {
      expect(coverNote({ files: [{}], zipped: [] })).toBe('Die Nachricht steht in der angehängten Message.pdf. Sie öffnet sich mit dem Passwort, das ich dir auf anderem Weg schicke.')
    } finally {
      setLanguage('en')
    }
  })
})
