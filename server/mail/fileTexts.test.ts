import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { docxOf, mailWith, pdfOf, pdfUnpackingTo, type Attached } from '../../test/files.ts'
import * as cache from './cache.ts'
import * as cacheSources from './cacheSources.ts'
import { database } from './cacheDb.ts'
import * as cacheSearch from './cacheSearch.ts'
import { putEmailIds } from './cacheGmail.ts'
import { fileTextLength, nextUnread } from './cacheFileTexts.ts'
import { limits, readFileTexts } from './fileTexts.ts'
import { MB } from '../text/sizes.ts'

vi.setConfig({ testTimeout: 30_000 })

const PLACES = [{ path: 'INBOX' }, { path: 'Archive' }]
const PDF = 'application/pdf'
const DATE = new Date().toISOString()

const lease = async (name = 'Lease.pdf'): Promise<Attached> => ({ name, type: PDF, content: await pdfOf('Rental agreement\nThe notice period is three months.') })

function keep(uid: number, files: Attached[], { folder = 'INBOX', subject = 'Papers', text = 'See attached.', date = DATE, source = mailWith(files, { subject, text }) } = {}) {
  cache.put('a', folder, [{ uid, messageId: `<m${uid}@example.com>`, from: { name: 'Anna', address: 'anna@example.com' }, subject, date, snippet: text }])
  cache.putBodies('a', folder, new Map([[uid, text]]))
  cache.putFiles('a', folder, new Map([[uid, files.map(({ name, type, content }) => ({ name, type, size: content.length }))]]))
  cacheSources.putSources('a', folder, new Map([[uid, source]]))
}

const search = (query: string) => cacheSearch.searchPage('a', PLACES, query).messages
const found = (query: string) => search(query).map((m) => m.uid).sort()
const countIn = (table: string) => (database()!.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dispatch-file-texts-'))
  cache.open(dir)
})
afterEach(() => {
  Object.assign(limits, { time: 20_000, memory: 1000 * MB })
  cache.close()
})

describe('searching the text of attachments', () => {
  it('finds mail by words only its files say', async () => {
    keep(1, [await lease()])
    keep(2, [{ name: 'Offer.docx', type: 'application/octet-stream', content: await docxOf('Kündigung nur schriftlich') }])
    keep(3, [], { text: 'Nothing here' })
    expect(found('notice')).toEqual([])
    await readFileTexts()
    expect([found('notice'), found('"notice period"'), found('"period notice"'), found('kundig')]).toEqual([[1], [1], [], [2]])
  })

  it('joins words of the message with words of its files', async () => {
    keep(1, [await lease()], { subject: 'Flat in Zurich' })
    keep(2, [await lease()], { subject: 'Garage' })
    await readFileTexts()
    expect(found('zurich notice')).toEqual([1])
  })

  it('leaves out what is ruled out, and keeps mail without files', async () => {
    keep(1, [await lease()])
    keep(2, [])
    keep(3, [], { text: 'Not read yet' })
    await readFileTexts()
    expect(found('-notice')).toEqual([2, 3])
  })

  it('names the file and shows the passage', async () => {
    keep(1, [{ name: 'Notes.txt', type: 'text/plain', content: Buffer.from('Bring boxes') }, await lease()])
    await readFileTexts()
    const [message] = search('notice')
    expect(message.foundIn).toEqual({ name: 'Lease.pdf', type: PDF })
    expect(message.snippet).toBe('Rental agreement The notice period is three months.')
    expect(search('papers notice')[0].foundIn?.name).toBe('Lease.pdf')
  })

  it('names no file where the message says it itself', async () => {
    keep(1, [await lease()], { text: 'The notice is in the lease.' })
    await readFileTexts()
    const [message] = search('notice')
    expect([message.foundIn, message.snippet]).toEqual([undefined, 'The notice is in the lease.'])
  })

  it('names the file though another message says it itself', async () => {
    keep(1, [await lease()])
    keep(2, [], { text: 'Did you give notice?' })
    await readFileTexts()
    expect(new Map(search('notice').map((m) => [m.uid, m.foundIn?.name]))).toEqual(new Map([[1, 'Lease.pdf'], [2, undefined]]))
  })
})

describe('the text kept of attachments', () => {
  it('goes with the message, but not while another folder holds it', async () => {
    keep(1, [await lease()])
    await readFileTexts()
    cache.copy('a', 'INBOX', 'Archive', [{ from: 1, to: 7 }])
    expect([found('notice'), countIn('file_texts')]).toEqual([[7], 1])
    cache.remove('a', 'Archive', [7])
    expect([countIn('file_texts'), countIn('file_words')]).toEqual([0, 0])
  })

  it('goes with its account', async () => {
    keep(1, [await lease()])
    await readFileTexts()
    cache.forget('a')
    expect(countIn('file_texts')).toBe(0)
  })

  it('stays when the original is dropped, and goes with the message’s text', async () => {
    keep(1, [await lease()], { date: '2026-01-01T10:00:00.000Z' })
    await readFileTexts()
    cacheSources.dropOldSources('2026-02-01T00:00:00.000Z')
    expect(found('notice')).toEqual([1])
    cache.dropOld('2026-02-01T00:00:00.000Z')
    expect([found('notice'), countIn('file_texts')]).toEqual([[], 0])
  })

  it('is kept once for a Gmail message in several folders', async () => {
    keep(1, [await lease()])
    await readFileTexts()
    cache.put('a', 'Archive', [{ uid: 9, messageId: '<m1@example.com>', from: {}, date: DATE }])
    putEmailIds('a', 'INBOX', new Map([[1, 'e1']]))
    putEmailIds('a', 'Archive', new Map([[9, 'e1']]))
    expect([cacheSearch.searchPage('a', [{ path: 'Archive' }], 'notice').messages.map((m) => m.uid), countIn('file_texts')]).toEqual([[9], 1])
  })

  it('has nothing of an encrypted message', async () => {
    const encrypted = Buffer.from(['Subject: Secret', 'Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"; boundary="e"', '', '--e', 'Content-Type: application/pgp-encrypted', '', 'Version: 1', '--e', 'Content-Type: application/octet-stream; name="encrypted.asc"', '', '-----BEGIN PGP MESSAGE-----', '', 'notice', '-----END PGP MESSAGE-----', '--e--', ''].join('\r\n'))
    keep(1, [{ name: 'encrypted.asc', type: 'application/octet-stream', content: Buffer.from('') }], { source: encrypted, text: '' })
    await readFileTexts()
    expect([found('notice'), countIn('file_texts')]).toEqual([[], 0])
  })
})

describe('reading attachments', () => {
  it('reads each message once', async () => {
    keep(1, [await lease()])
    keep(2, [{ name: 'photo.jpg', type: 'image/jpeg', content: Buffer.from('jpeg') }])
    keep(3, [{ name: 'broken.pdf', type: PDF, content: Buffer.from('%PDF-1.7 broken') }])
    await readFileTexts()
    expect(nextUnread('')).toBeUndefined()
  })

  it('goes on after a file that takes too much memory', async () => {
    Object.assign(limits, { time: 60_000, memory: 300 * MB })
    keep(1, [{ name: 'Bomb.pdf', type: PDF, content: await pdfUnpackingTo(400 * MB, 'The notice period') }, await lease()])
    await readFileTexts()
    expect(search('notice').map((m) => m.foundIn?.name)).toEqual(['Lease.pdf'])
    expect(countIn('file_texts')).toBe(1)
  })

  it('counts what is kept by its length, not by how small it packs', async () => {
    keep(1, [{ name: 'Same.txt', type: 'text/plain', content: Buffer.from('again '.repeat(10_000)) }])
    await readFileTexts()
    expect(fileTextLength()).toBe(59_999)
  })

  it('goes on after a file that takes too long', async () => {
    limits.time = 1
    keep(1, [await lease('Slow.pdf')])
    await readFileTexts()
    expect(nextUnread('')).toBeUndefined()
    limits.time = 20_000
    keep(2, [await lease()])
    await readFileTexts()
    expect(found('notice')).toEqual([2])
  })
})
