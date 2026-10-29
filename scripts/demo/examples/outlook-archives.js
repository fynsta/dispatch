// Outlook's archives, a .pst from Outlook for Windows and an .olm from Outlook for Mac, import with their folders into a
// folder named after the file; and a conversation dragged out of the list carries itself as a file for the Finder.
// The .pst is the Enron sample pst-extractor comes with; the .olm is made here, as Outlook for Mac writes one.
async ({ sleep, $, say, press, keydown, typeIn, click, act, fileOf }) => {
  const seen = []
  const toast = () => $('[role=status]')?.textContent.trim() ?? ''
  const title = () => $('header h1')?.textContent ?? ''
  const subjects = () => [...document.querySelectorAll('.list-row')].map((r) => r.querySelector('.subject')?.textContent)
  const sidebarNames = () => [...document.querySelectorAll('.sidebar .item .name')].map((n) => n.textContent)
  const folderItem = (name) => [...document.querySelectorAll('.sidebar .item')].find((i) => i.querySelector('.name')?.textContent === name)
  const until = async (check, what, timeout = 30000) => {
    for (let waited = 0; !check(); waited += 100) {
      if (waited > timeout) throw new Error(`Never saw ${what}; the toast said “${toast()}”`)
      await sleep(100)
    }
  }
  const palette = async (words) => {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn($('.palette input'), words, 45)
    await sleep(500)
    await press('↵', () => keydown($('.palette input'), 'Enter'))
  }

  // A file shown being dragged in from the Finder, then dropped on the list.
  const chip = document.createElement('div')
  chip.style.cssText =
    'position:fixed;z-index:99998;display:flex;align-items:center;gap:8px;padding:8px 14px;border-radius:10px;background:#fff;color:#11161a;font:600 15px -apple-system,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);opacity:0;transition:left 1.1s cubic-bezier(.3,.8,.3,1),top 1.1s cubic-bezier(.3,.8,.3,1),opacity .25s'
  document.documentElement.append(chip)
  const dropOn = act(async (file) => {
    chip.textContent = `✉︎ ${file.name}`
    Object.assign(chip.style, { left: `${innerWidth - 40}px`, top: `${innerHeight - 140}px`, opacity: 1 })
    await sleep(100)
    const list = $('.list') ?? $('.app')
    const box = list.getBoundingClientRect()
    Object.assign(chip.style, { left: `${box.left + box.width / 2 - 80}px`, top: `${box.top + box.height / 2}px` })
    const data = () => {
      const dt = new DataTransfer()
      dt.items.add(file)
      return dt
    }
    await sleep(700)
    list.dispatchEvent(new DragEvent('dragover', { dataTransfer: data(), bubbles: true, cancelable: true }))
    await sleep(1400)
    seen.push(`while dragging: ${$('.files-over')?.textContent.trim()}`)
    list.dispatchEvent(new DragEvent('drop', { dataTransfer: data(), bubbles: true, cancelable: true }))
    chip.style.opacity = 0
  })

  // An .olm as Outlook for Mac exports one: a ZIP with a file of XML for each message, under its folder.
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc32 = (bytes) => {
    let c = 0xffffffff
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const zip = (files) => {
    const parts = []
    const central = []
    let offset = 0
    for (const [name, content] of Object.entries(files)) {
      const data = new TextEncoder().encode(content)
      const nameBytes = new TextEncoder().encode(name)
      const header = (size, sign) => {
        const h = new DataView(new ArrayBuffer(size))
        h.setUint32(0, sign, true)
        return h
      }
      const local = header(30, 0x04034b50)
      local.setUint16(4, 20, true)
      local.setUint32(14, crc32(data), true)
      local.setUint32(18, data.length, true)
      local.setUint32(22, data.length, true)
      local.setUint16(26, nameBytes.length, true)
      const entry = header(46, 0x02014b50)
      entry.setUint16(4, 20, true)
      entry.setUint16(6, 20, true)
      entry.setUint32(16, crc32(data), true)
      entry.setUint32(20, data.length, true)
      entry.setUint32(24, data.length, true)
      entry.setUint16(28, nameBytes.length, true)
      entry.setUint32(42, offset, true)
      parts.push(local.buffer, nameBytes, data)
      central.push(entry.buffer, nameBytes)
      offset += 30 + nameBytes.length + data.length
    }
    const size = central.reduce((n, p) => n + p.byteLength, 0)
    const end = new DataView(new ArrayBuffer(22))
    end.setUint32(0, 0x06054b50, true)
    end.setUint16(8, central.length / 2, true)
    end.setUint16(10, central.length / 2, true)
    end.setUint32(12, size, true)
    end.setUint32(16, offset, true)
    return [...parts, ...central, end.buffer]
  }
  const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const address = ([name, addr]) => `<emailAddress OPFContactEmailAddressAddress="${addr}" OPFContactEmailAddressName="${escape(name)}"/>`
  const email = ({ from, subject, sent, html, read = 1, flag = 0, id }) => `<?xml version="1.0" encoding="UTF-8"?>
<emails><email>
<OPFMessageCopySubject xml:space="preserve">${escape(subject)}</OPFMessageCopySubject>
<OPFMessageCopyFromAddresses>${address(from)}</OPFMessageCopyFromAddresses>
<OPFMessageCopyToAddresses>${address(['Mila Krause', 'mila@test.local'])}</OPFMessageCopyToAddresses>
<OPFMessageCopySentTime>${sent}</OPFMessageCopySentTime>
<OPFMessageCopyMessageID>&lt;${id}@outlook.test&gt;</OPFMessageCopyMessageID>
<OPFMessageGetIsRead>${read}</OPFMessageGetIsRead>
<OPFMessageGetFlagStatus>${flag}</OPFMessageGetFlagStatus>
<OPFMessageCopyHTMLBody xml:space="preserve">${escape(html)}</OPFMessageCopyHTMLBody>
</email></emails>`
  const box = 'Accounts/mila@company.test/com.microsoft.__Messages'
  const olm = new File(
    zip({
      [`${box}/Inbox/message_00000.xml`]: email({ from: ['Sam Okafor', 'sam@company.test'], subject: 'Budget for Q1', sent: '2026-01-12T08:30:00', html: '<p>Hi Mila,</p><p>the <b>Q1 budget</b> is approved.</p>', id: 'budget' }),
      [`${box}/Inbox/message_00001.xml`]: email({ from: ['Mia Chen', 'mia@company.test'], subject: 'Offsite agenda', sent: '2026-02-03T14:05:00', html: '<p>Agenda attached in the next mail.</p>', read: 0, id: 'agenda' }),
      [`${box}/Inbox/Clients/message_00000.xml`]: email({ from: ['Ana Ruiz', 'ana@client.test'], subject: 'Contract signed', sent: '2026-03-18T10:00:00', html: '<p>Signed and sent back. Thank you!</p>', flag: 1, id: 'contract' }),
      [`${box}/Sent Items/message_00000.xml`]: email({ from: ['Mila Krause', 'mila@company.test'], subject: 'Re: Budget for Q1', sent: '2026-01-12T09:10:00', html: '<p>Great news, thanks Sam.</p>', id: 'budget-re' }),
    }),
    'Outlook for Mac.olm',
  )

  await say('Outlook archives', 1800)
  await say('A .pst from Outlook for Windows, dropped on the window…')
  await click(folderItem('Done'))
  await sleep(700)
  await dropOn(await fileOf('node_modules/pst-extractor/example/testdata/enron.pst', 'Enron mailbox.pst'))
  await until(() => /imported/.test(toast()), 'the .pst import finish', 60000)
  seen.push(`pst: ${toast()}; showing ${title()}`)
  await say('…goes into a folder named after it, with all its folders', 2400)
  seen.push(`opened: ${title()}, ${subjects().length} conversations`)
  seen.push(`sidebar: ${sidebarNames().join(' | ')}`)
  await click(folderItem('TW-Commercial Group'))
  await until(() => subjects().length > 3, 'TW-Commercial Group')
  seen.push(`TW-Commercial Group: ${subjects().length} conversations, first ${subjects()[0]}`)
  await sleep(600)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes("New OBA's")))
  await until(() => document.querySelector('.conversation .reader-message'), "New OBA's open")
  await sleep(500)
  seen.push(`attachments: ${document.querySelectorAll('.conversation .attachments a, .conversation .file').length}`)
  await say('Each with its sender, recipients, date and files', 2600)
  await press('Esc', () => keydown(document.body, 'Escape'))

  await say('An .olm from Outlook for Mac, from ⌘K → Import mail')
  await click(folderItem('Inbox'))
  await sleep(700)
  const input = $('input[aria-label="Mail to import"]')
  input.click = () => {
    const dt = new DataTransfer()
    dt.items.add(olm)
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await palette('import mail')
  await until(() => /imported into Outlook/.test(toast()), 'the .olm import')
  seen.push(`olm: ${toast()}; showing ${title()}: ${subjects().join(' | ')}`)
  await say('Read, unread and flagged as they were in Outlook', 2600)
  await click(folderItem('Clients'))
  await until(() => subjects().includes('Contract signed'), 'Clients')
  seen.push(`Clients: ${subjects().join(' | ')}; starred ${[...document.querySelectorAll('.list-row')].filter((r) => r.querySelector('.star')).length}`)
  await sleep(1500)

  await say('And out: a conversation dragged from the list carries itself as a file for the Finder')
  await click(folderItem('Inbox'))
  await until(() => subjects().some((s) => s?.includes('Team offsite')), 'the inbox')
  const row = [...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('Q3 numbers'))
  // The row shown leaving the window, as it would for the Finder; the drop there is the Mac's, which no window shows here.
  await act(async () => {
    const from = row.getBoundingClientRect()
    chip.textContent = '✉︎ Q3 numbers'
    Object.assign(chip.style, { transition: 'none', left: `${from.left + 160}px`, top: `${from.top + 6}px`, opacity: 1 })
    await sleep(80)
    chip.style.transition = 'left 1.4s cubic-bezier(.3,.8,.3,1),top 1.4s cubic-bezier(.3,.8,.3,1),opacity .25s'
    Object.assign(chip.style, { left: `${innerWidth + 20}px`, top: `${from.top + 120}px` })
    await sleep(1500)
    chip.style.opacity = 0
  })()
  const dragged = new DataTransfer()
  row.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dragged, bubbles: true, cancelable: true }))
  const download = dragged.getData('DownloadURL')
  row.dispatchEvent(new DragEvent('dragend', { dataTransfer: dragged, bubbles: true }))
  const [type, name, ...address_] = download.split(':')
  // As the Finder fetches it on the drop, without the cookie, once the window has handed the message over.
  let response
  for (let tries = 0; tries < 50 && (!response || response.status === 401); tries++) {
    if (tries) await sleep(100)
    response = await fetch(address_.join(':'), { credentials: 'omit' })
  }
  const text = await response.text()
  seen.push(`drag carries ${type} named ${name}, fetched without the token: ${response.status}, ${/^Subject: .*$/m.exec(text)?.[0]}`)
  await say(`It goes as “${name}”, for the Finder to save where it is dropped`, 2800)
  await say('')
  return seen
}
