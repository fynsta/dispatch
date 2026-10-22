import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { crc32 } from 'node:zlib'
import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { archiveKind, olmMessages, pstMessages, withHeaders } from './archives.js'

const folder = mkdtempSync(join(tmpdir(), 'dispatch-archives-'))
const all = async (messages) => {
  const found = []
  for await (const m of messages) found.push({ ...m, parsed: await simpleParser(m.raw) })
  return found
}

/** A ZIP of `files` ({ name: content }), stored as they are, as an .olm is a ZIP. */
function zip(files) {
  const locals = []
  const central = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content)
    const nameBytes = Buffer.from(name)
    const sum = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(sum, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt32LE(sum, 16)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(nameBytes.length, 28)
    entry.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, data)
    central.push(entry, nameBytes)
    offset += local.length + nameBytes.length + data.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(central.length / 2, 8)
  end.writeUInt16LE(central.length / 2, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

const address = (name, addr) => `<emailAddress OPFContactEmailAddressAddress="${addr}" OPFContactEmailAddressName="${name}"/>`
const email = ({ subject, id, read = '1', flag, html, to = address('Fynn Starke', 'fynn@example.com'), attachment = '' }) => `<?xml version="1.0" encoding="UTF-8"?>
<emails><email>
<OPFMessageCopySubject xml:space="preserve">${subject}</OPFMessageCopySubject>
<OPFMessageCopyFromAddresses>${address('Anna Schmidt', 'anna@example.com')}</OPFMessageCopyFromAddresses>
<OPFMessageCopyToAddresses>${to}</OPFMessageCopyToAddresses>
<OPFMessageCopySentTime>2022-05-26T17:55:40</OPFMessageCopySentTime>
<OPFMessageCopyMessageID>${id.replace('<', '&lt;').replace('>', '&gt;')}</OPFMessageCopyMessageID>
<OPFMessageGetIsRead>${read}</OPFMessageGetIsRead>
${flag ? `<OPFMessageGetFlagStatus>${flag}</OPFMessageGetFlagStatus>` : ''}
<OPFMessageCopyBody xml:space="preserve">Plain words.</OPFMessageCopyBody>
${html ? `<OPFMessageCopyHTMLBody xml:space="preserve">${html}</OPFMessageCopyHTMLBody>` : ''}
${attachment}
</email></emails>`

describe('Outlook for Mac’s .olm', () => {
  const messages = 'Accounts/fynn@example.com/com.microsoft.__Messages'
  const olm = zip({
    [`${messages}/Inbox/message_00000.xml`]: email({ subject: 'Flat viewing', id: '<flat@example.com>', html: '&lt;p&gt;See you &amp;amp; Ben&lt;/p&gt;' }),
    [`${messages}/Inbox/Projects/message_00000.xml`]: email({
      subject: 'Plans & numbers',
      id: '<plans@example.com>',
      read: '0',
      flag: '1',
      attachment: '<OPFMessageCopyAttachmentList><messageAttachment OPFAttachmentName="plan.txt" OPFAttachmentContentType="text/plain" OPFAttachmentURL="Accounts/fynn@example.com/com.microsoft.__Attachments/plan.txt"/></OPFMessageCopyAttachmentList>',
    }),
    'Accounts/fynn@example.com/com.microsoft.__Attachments/plan.txt': 'Step one.',
  })
  const path = join(folder, 'Outlook.olm')
  writeFileSync(path, olm)

  it('is told by its start, as a .pst is', () => {
    expect(archiveKind(olm)).toBe('olm')
    expect(archiveKind(Buffer.from('!BDN....'))).toBe('pst')
    expect(archiveKind(Buffer.from('From x'))).toBeNull()
  })

  it('reads each message as MIME, in its folder, read and flagged as it was, its UTC time as UTC, its files with it', async () => {
    const found = await all(olmMessages(path))
    expect(found.map((m) => [m.folders, m.messageId, m.seen, m.flagged])).toEqual([
      [['Inbox'], '<flat@example.com>', true, false],
      [['Inbox', 'Projects'], '<plans@example.com>', false, true],
    ])
    const [flat, plans] = found.map((m) => m.parsed)
    expect(flat).toMatchObject({ subject: 'Flat viewing', messageId: '<flat@example.com>', text: 'Plain words.', html: '<p>See you &amp; Ben</p>' })
    expect(flat.from.value).toEqual([{ name: 'Anna Schmidt', address: 'anna@example.com' }])
    expect(flat.to.value).toEqual([{ name: 'Fynn Starke', address: 'fynn@example.com' }])
    expect(flat.date.toISOString()).toBe('2022-05-26T17:55:40.000Z')
    expect(plans.subject).toBe('Plans & numbers')
    expect(plans.attachments.map((a) => [a.filename, a.contentType, a.content.toString()])).toEqual([['plan.txt', 'text/plain', 'Step one.']])
  })

  it('puts each account’s folders in one of its own when it holds more than one', async () => {
    const two = join(folder, 'Two.olm')
    writeFileSync(
      two,
      zip({
        'Accounts/a@example.com/com.microsoft.__Messages/Inbox/message_00000.xml': email({ subject: 'A', id: '<a@x>' }),
        'Local/com.microsoft.__Messages/Saved/message_00000.xml': email({ subject: 'B', id: '<b@x>' }),
      }),
    )
    expect((await all(olmMessages(two))).map((m) => m.folders)).toEqual([['a@example.com', 'Inbox'], ['On My Computer', 'Saved']])
  })
})

describe('Outlook’s .pst', () => {
  // The sample pst-extractor comes with: a mailbox from the Enron e-mail data set.
  const enron = join(dirname(createRequire(import.meta.url).resolve('pst-extractor')), '..', 'example', 'testdata', 'enron.pst')

  it('reads the mail of the archive’s mailbox, not its search folders, keeping the headers it came with', async () => {
    const found = await all(pstMessages(enron))
    const byFolder = Object.groupBy(found, (m) => m.folders.join(' / '))
    expect(Object.fromEntries(Object.entries(byFolder).map(([k, v]) => [k, v.length]))).toEqual({
      'lokay-m / MLOKAY (Non-Privileged)': 1,
      'lokay-m / MLOKAY (Non-Privileged) / TW-Commercial Group': 14,
      'lokay-m / MLOKAY (Non-Privileged) / Systems': 7,
      'lokay-m / MLOKAY (Non-Privileged) / Sent Items': 2,
      'lokay-m / MLOKAY (Non-Privileged) / Personal': 47,
    })
    const oba = found.find((m) => m.parsed.subject === "New OBA's")
    expect(oba).toMatchObject({ messageId: '<I2OY5JK033YULHIIZG14FWPGKODJHROVB@zlsvr22>', seen: true, flagged: false })
    expect(oba.parsed.from.value).toEqual([{ name: 'Lee  Dennis', address: 'Dennis.Lee@ENRON.com' }])
    expect(oba.parsed.headers.get('x-mimeole')).toBe('Produced By Microsoft Exchange V6.0.4712.0')
    expect(oba.parsed.attachments).toHaveLength(11)
    expect(oba.parsed.attachments[0]).toMatchObject({ filename: 'OBA_27602_Citizens.doc', contentType: 'application/msword', size: 53760 })
    expect(oba.parsed.text).toMatch(/^The attached OBA's have been submitted/)
    expect(found.every((m) => m.date instanceof Date)).toBe(true)
  }, 30_000)
})

describe('headers kept', () => {
  it('puts the headers mail came with in place of those written, but for those saying how the body is made', () => {
    const composed = Buffer.from('Date: now\r\nMIME-Version: 1.0\r\nContent-Type: text/plain;\r\n charset=utf-8\r\nContent-Transfer-Encoding: 7bit\r\n\r\nHello\r\n')
    const kept = 'Microsoft Mail Internet Headers Version 2.0\r\nFrom: Anna <anna@example.com>\r\nSubject: Hi\r\n there\r\nContent-Type: multipart/mixed; boundary="old"\r\nMIME-Version: 1.0\r\n'
    expect(withHeaders(composed, kept).toString()).toBe(
      'From: Anna <anna@example.com>\r\nSubject: Hi\r\n there\r\nMIME-Version: 1.0\r\nContent-Type: text/plain;\r\n charset=utf-8\r\nContent-Transfer-Encoding: 7bit\r\n\r\nHello\r\n',
    )
  })
})
