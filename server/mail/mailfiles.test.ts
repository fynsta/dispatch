import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { fileName, mboxEntry, messagesIn } from './mailfiles.ts'

const read = async (content, size = 7) => {
  const bytes = Buffer.from(content, 'latin1')
  // In small pieces, as a request's body comes, so that lines are cut across them.
  const chunks = []
  for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.subarray(i, i + size))
  const found = []
  for await (const m of messagesIn(Readable.from(chunks))) found.push({ ...m, raw: m.raw.toString('latin1') })
  return found
}

const message = (subject, body = 'Hello.', headers = '') => `From: Ana <ana@example.com>\nSubject: ${subject}\nMessage-ID: <${subject.replace(/\W/g, '')}@example.com>\nDate: Tue, 20 Oct 2026 09:30:00 +0200\n${headers}\n${body}\n`

describe('reading files of mail', () => {
  it('reads an .eml file as one message, its lines in CRLF, read and dated as sent', async () => {
    const [m, ...rest] = await read(message('Lunch'))
    expect(rest).toEqual([])
    expect(m).toMatchObject({ messageId: '<Lunch@example.com>', seen: true, flagged: false })
    expect(m.raw).toBe(message('Lunch').replace(/\n/g, '\r\n'))
    expect(m.date.toISOString()).toBe('2026-10-20T07:30:00.000Z')
  })

  it('reads every message of an mbox file and takes away the ">" writing put before "From "', async () => {
    const file = [
      'From ana@example.com Tue Oct 20 07:30:00 2026',
      message('One', 'First line\n>From the start\n>>From deeper\nFrom here, not a new one'),
      'From MAILER-DAEMON Wed Oct 21 08:00:00 2026',
      message('Two'),
    ].join('\n')
    const found = await read(file)
    expect(found.map((m) => m.messageId)).toEqual(['<One@example.com>', '<Two@example.com>'])
    expect(found[0].raw).toContain('\r\n\r\nFirst line\r\nFrom the start\r\n>From deeper\r\nFrom here, not a new one\r\n')
    // The blank line between messages belongs to neither.
    expect(found[0].raw.endsWith('not a new one\r\n')).toBe(true)
    expect(found[1].raw.endsWith('Hello.\r\n')).toBe(true)
  })

  it('takes whether mail was read and flagged from what Apple Mail, Thunderbird and Google wrote', async () => {
    const file = [
      ['Status: O', 'Unread in mutt'],
      ['Status: RO\nX-Status: F', 'Read and flagged'],
      ['X-Mozilla-Status: 0005', 'Thunderbird read and starred'],
      ['X-Mozilla-Status: 0000', 'Thunderbird unread'],
      ['X-Mozilla-Status: 0009', 'Thunderbird deleted'],
      ['X-Gmail-Labels: Inbox,Starred,Unread', 'Gmail starred unread'],
    ]
      .map(([headers, subject]) => `From x Tue Oct 20 07:30:00 2026\n${message(subject, 'Hi.', `${headers}\n`)}`)
      .join('\n')
    const found = await read(file, 64)
    // What the file kept them in goes.
    expect(found.filter((m) => /^(status|x-status|x-mozilla-status|x-gmail-labels):/im.test(m.raw))).toEqual([])
    expect(found[0].raw).toMatch(/^From: Ana <ana@example.com>\r\nSubject: Unread in mutt\r\n.*\r\n\r\nHi.\r\n$/s)
    expect(found.map((m) => [m.messageId, m.seen, m.flagged])).toEqual([
      ['<Unreadinmutt@example.com>', false, false],
      ['<Readandflagged@example.com>', true, true],
      ['<Thunderbirdreadandstarred@example.com>', true, true],
      ['<Thunderbirdunread@example.com>', false, false],
      ['<Gmailstarredunread@example.com>', false, true],
    ])
  })

  it('reads an .emlx file, the message after its length and its flags after it', async () => {
    const own = message('From Apple Mail')
    const plist = '<?xml version="1.0"?>\n<plist version="1.0"><dict><key>flags</key><integer>17</integer></dict></plist>\n'
    const [m] = await read(`${Buffer.byteLength(own)}\n${own}${plist}`)
    expect(m).toMatchObject({ messageId: '<FromAppleMail@example.com>', seen: true, flagged: true })
    expect(m.raw).toBe(own.replace(/\n/g, '\r\n'))
  })

  it('reads an .eml file that starts with blank lines or a byte order mark', async () => {
    expect((await read(`\r\n\n${message('Blank')}`)).map((m) => m.messageId)).toEqual(['<Blank@example.com>'])
    expect((await read(`\xef\xbb\xbf${message('Bom')}`)).map((m) => m.messageId)).toEqual(['<Bom@example.com>'])
  })

  it('reads an mbox file whose "From " lines have no date, as some writers leave it off', async () => {
    const file = `From MAILER-DAEMON\n${message('One')}\nFrom ana@example.com\n${message('Two', 'From here, not a new one')}\n`
    expect((await read(file)).map((m) => m.messageId)).toEqual(['<One@example.com>', '<Two@example.com>'])
    expect((await read(`From someone\n${message('Only')}`)).map((m) => m.messageId)).toEqual(['<Only@example.com>'])
  })

  it('reads nothing from an empty file, and refuses one that is not mail', async () => {
    expect(await read('')).toEqual([])
    expect(await read('\n\n')).toEqual([])
    await expect(read('%PDF-1.7\n...')).rejects.toThrow('This isn’t a file of mail')
  })
})

describe('writing mbox', () => {
  it('writes a "From " line, the message in LF with "From " lines escaped, and a blank line, which reads back as it was', async () => {
    const raw = Buffer.from('Subject: Hi\r\nMessage-ID: <hi@example.com>\r\n\r\nFrom here\r\n>From there\r\n')
    const entry = mboxEntry(raw, new Date('2026-01-05T09:04:03Z')).toString('latin1')
    expect(entry).toBe('From MAILER-DAEMON Mon Jan  5 09:04:03 2026\nSubject: Hi\nMessage-ID: <hi@example.com>\n\n>From here\n>>From there\n\n')
    const [back] = await read(entry + mboxEntry(raw).toString('latin1'))
    expect(back.raw).toBe(raw.toString('latin1'))
  })

  it('says whether a message was read and flagged, which reads back', async () => {
    const raw = Buffer.from('Subject: Hi\r\n\r\nHello\r\n')
    const entries = [new Set(['\\Seen']), new Set(['\\Flagged'])].map((flags) => mboxEntry(raw, new Date('2026-01-05T09:04:03Z'), flags).toString('latin1'))
    expect(entries).toEqual(['From MAILER-DAEMON Mon Jan  5 09:04:03 2026\nStatus: RO\nSubject: Hi\n\nHello\n\n', 'From MAILER-DAEMON Mon Jan  5 09:04:03 2026\nStatus: O\nX-Status: F\nSubject: Hi\n\nHello\n\n'])
    expect((await read(entries.join(''))).map((m) => [m.seen, m.flagged])).toEqual([[true, false], [false, true]])
  })

  it('exports mail imported from Google with the flags it has now, not the labels it came with', async () => {
    const [imported] = await read(message('Takeout', 'Hi.', 'X-Gmail-Labels: Inbox,Unread,Starred\n'))
    expect([imported.seen, imported.flagged]).toEqual([false, true])
    // Read and unstarred since, then exported.
    const [again] = await read(mboxEntry(Buffer.from(imported.raw, 'latin1'), new Date(), new Set(['\\Seen'])).toString('latin1'))
    expect([again.seen, again.flagged]).toEqual([true, false])
  })

  it('names files after the subject, without what the file system refuses', () => {
    expect(fileName('Re: Q3 / Q4 plans', 'eml')).toBe('Re Q3 Q4 plans.eml')
    expect(fileName('', 'mbox')).toBe('Message.mbox')
  })
})
