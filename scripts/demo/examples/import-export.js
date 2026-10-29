// Mail from another app comes in as .eml and mbox files, dropped on the window or picked from ⌘K, into the folder shown;
// a message goes out as .eml, a conversation or a folder as mbox. The files saved are fetched again here and counted.
async ({ sleep, $, say, press, keydown, typeIn, click, act }) => {
  const seen = []
  const toast = () => $('[role=status]')?.textContent.trim() ?? ''
  const subjects = () => [...document.querySelectorAll('.list-row')].map((r) => `${r.querySelector('.subject')?.textContent}${r.matches('.unread') ? ' (unread)' : ''}`)
  const folderItem = (name) => [...document.querySelectorAll('.sidebar .item')].find((i) => i.querySelector('.name')?.textContent === name)
  const until = async (check, what, timeout = 20000) => {
    for (let waited = 0; !check(); waited += 100) {
      if (waited > timeout) throw new Error(`Never saw ${what}`)
      await sleep(100)
    }
  }

  // Apple Mail's export: one mbox file, each message after its "From " line, with Status saying read (R) and X-Status flagged (F).
  const message = ([from, subject, date, text, status, more = '']) =>
    `From ${/<(.*)>/.exec(from)[1]} ${new Date(date).toUTCString()}\n${status}From: ${from}\nTo: Mila Krause <mila@test.local>\nSubject: ${subject}\nDate: ${new Date(date).toUTCString()}\nMessage-ID: <${subject.replace(/\W/g, '').toLowerCase()}@apple.test>\n${more}MIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\n${text}\n`
  const mbox = [
    ['Miriam Kraus <miriam@test.local>', 'Flat viewing on Saturday', '2025-11-03T09:12:00Z', 'Hi Mila,\n\nthe viewing is at 11 on Saturday. See you there?\n\nMiriam', 'Status: RO\n'],
    ['Miriam Kraus <miriam@test.local>', 'Re: Flat viewing on Saturday', '2025-11-04T17:40:00Z', 'Great, I told the landlord.\n\nMiriam', 'Status: RO\n', 'In-Reply-To: <flatviewingonsaturday@apple.test>\n'],
    ['Petra Lang <petra@test.local>', 'Your tax return 2025', '2026-02-10T08:00:00Z', 'Dear Mila,\n\nplease send me the receipts by March.\n\nPetra Lang', 'Status: RO\nX-Status: F\n'],
    ['Box Office <tickets@test.local>', 'Your concert tickets', '2026-03-21T19:30:00Z', 'Your two tickets for 14 May are attached.', 'Status: O\n'],
    ['Velo Werk <service@test.local>', 'Your bike is ready', '2026-04-02T15:05:00Z', 'Your bike is ready to collect.', 'Status: RO\n'],
  ]
    .map(message)
    .join('\n')
  const exported = new File([mbox], 'Inbox.mbox', { type: '' })

  // A file shown being dragged in from the Finder, then dropped on the list.
  const chip = document.createElement('div')
  chip.style.cssText =
    'position:fixed;z-index:99998;display:flex;align-items:center;gap:8px;padding:8px 14px;border-radius:10px;background:#fff;color:#11161a;font:600 15px -apple-system,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);opacity:0;transition:left 1.1s cubic-bezier(.3,.8,.3,1),top 1.1s cubic-bezier(.3,.8,.3,1),opacity .25s'
  document.documentElement.append(chip)
  const dropOn = act(async (file, label) => {
    chip.textContent = `✉︎ ${label}`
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

  // What the app downloads is saved by the recorder; the same address fetched again shows what is in the file.
  const downloads = []
  const clickLink = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    downloads.push(this.href)
    return clickLink.call(this)
  }
  const lastFile = async () => {
    const response = await fetch(downloads.at(-1))
    const text = await response.text()
    const disposition = response.headers.get('content-disposition') ?? ''
    const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1] ?? /filename="?([^";]+)/.exec(disposition)?.[1] ?? '?')
    return { name, text, messages: (text.match(/^From MAILER-DAEMON /gm) ?? []).length }
  }
  const palette = async (words) => {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn($('.palette input'), words, 45)
    await sleep(500)
    await press('↵', () => keydown($('.palette input'), 'Enter'))
  }

  await say('Import and export', 1800)
  await say('Switching from Apple Mail? Open the folder to import into…')
  await click(folderItem('Done'))
  await sleep(800)
  await say('…and drop its export on the window')
  await dropOn(exported, 'Inbox.mbox')
  await until(() => /imported/.test(toast()), 'the import finish')
  seen.push(`toast: ${toast()}`)
  await until(() => subjects().length >= 4, 'the imported mail')
  await say('Each keeps its date, and whether it was read or flagged', 2600)
  seen.push(`Done: ${subjects().join(' | ')}`)
  seen.push(`starred: ${[...document.querySelectorAll('.list-row')].filter((r) => r.querySelector('.star')).map((r) => r.querySelector('.subject')?.textContent)}`)

  await say('Importing the same file again adds only what is new')
  await dropOn(exported, 'Inbox.mbox')
  await until(() => /already there/.test(toast()), 'the second import finish')
  seen.push(`again: ${toast()}`)
  await sleep(1800)

  await say('⌘K → Import mail takes .eml files too, as Outlook saves them')
  const input = $('input[aria-label="Mail to import"]')
  input.click = () => {
    const dt = new DataTransfer()
    const eml = `From: Sam Okafor <sam@test.local>\r\nTo: mila@test.local\r\nSubject: Contract draft\r\nDate: ${new Date('2026-05-06T10:00:00Z').toUTCString()}\r\nMessage-ID: <contract@outlook.test>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHi Mila, the draft is below.\r\n`
    dt.items.add(new File([eml], 'Contract draft.eml', { type: 'message/rfc822' }))
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await palette('import mail')
  await until(() => /Contract draft|1 message imported/.test(toast()) && /imported/.test(toast()), 'the .eml import')
  seen.push(`eml: ${toast()}`)
  await until(() => subjects().some((s) => s.startsWith('Contract draft')), 'the .eml in the list')
  await sleep(1500)

  await say('And out again: a message as .eml, a conversation or a folder as mbox')
  await click(folderItem('Inbox'))
  await sleep(900)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('Team offsite')))
  await until(() => document.querySelectorAll('.conversation .reader-message').length === 3, 'the conversation open')
  await sleep(600)
  await palette('save this message as .eml')
  await sleep(1200)
  let file = await lastFile()
  seen.push(`saved ${file.name}: ${/^Subject: .*$/m.exec(file.text)?.[0]}`)
  await say(`Saved “${file.name}”`, 1800)
  await palette('save conversation as mbox')
  await sleep(1200)
  file = await lastFile()
  seen.push(`saved ${file.name}: ${file.messages} messages, ${(file.text.match(/^Subject: .*$/gm) ?? []).join(' / ')}`)
  await say(`Saved “${file.name}”: all ${file.messages} messages, the one from Sent too`, 2600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await click(folderItem('Done'))
  await sleep(900)
  await palette('export done')
  await sleep(1500)
  file = await lastFile()
  seen.push(`saved ${file.name}: ${file.messages} messages, ${(file.text.match(/^(X-)?Status: .*$/gm) ?? []).join(', ')}`)
  await say(`Saved “${file.name}”: ${file.messages} messages, read and flagged as they are`, 2800)
  await say('')
  HTMLAnchorElement.prototype.click = clickLink
  return seen
}
