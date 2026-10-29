// ⌘P prints the conversation being read as a clean page, and Save as PDF saves it. In a demo neither opens a dialog:
// the backend writes what it would print to a PDF, and the PDF downloads where record.cjs says; their first pages show.
async ({ sleep, $, say, press, keydown, click, row, typeIn, nextPdf, showPage }) => {
  const seen = []
  const palette = async (text) => {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn($('.palette input'), text, 45)
    await sleep(400)
    seen.push(`palette offers: ${[...document.querySelectorAll('.palette-item span:first-child')].map((s) => s.textContent).join(' / ')}`)
    await press('↵', () => keydown($('.palette input'), 'Enter'))
  }

  await say('Printing a conversation', 1600)
  await click(row(/Team offsite/))
  await sleep(1200)
  seen.push(`reading: ${document.querySelectorAll('.reader-message.folded').length} folded, ${document.querySelectorAll('.reader-message:not(.folded)').length} open`)
  await say('Dark mode, the older messages folded', 2200)

  await say('⌘P prints it')
  await press('⌘P', () => keydown(document.body, 'p', { metaKey: true }))
  const printed = await nextPdf()
  seen.push(`printed: ${printed.name}`)
  await showPage(printed)
  await say('Every message, folded or not, in light colors', 2600)
  await say('Who it’s from and to, the date, the mail as sent, the files by name', 3200)
  await showPage(null)
  await say('')

  await palette('save as pdf')
  const pdf = await nextPdf()
  seen.push(`saved: ${pdf.name} (${pdf.size} bytes)`)
  await say(`⌘K → Save as PDF saves “${pdf.name}”`, 1200)
  await showPage(pdf)
  await sleep(2600)
  await showPage(null)

  await say('Just one message: P goes to it…')
  await press('P', () => keydown(document.body, 'p'))
  await press('P', () => keydown(document.body, 'p'))
  await sleep(600)
  seen.push(`on: ${$('[data-focused] .reader-who strong')?.textContent}`)
  await say('…and ⌘K → Print this message')
  await palette('print this')
  const one = await nextPdf()
  seen.push(`printed one: ${one.name}`)
  await showPage(one)
  await say('Only that message', 2600)
  await showPage(null)
  await say('')
  return seen
}
