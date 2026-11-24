async ({ sleep, until, $, say, press, keydown, click }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())
  const eventNamed = (re) => [...document.querySelectorAll('.week .event')].find((e) => re.test(e.querySelector('.event-title')?.textContent ?? ''))
  const files = (scope) => texts(`${scope} .event-files .file-card-name`)

  await press('G C', () => (key('g'), key('c')))
  await until('the kickoff', () => eventNamed(/Northwind kickoff/))
  await say('A Google event with files on it', 1800)
  await click(eventNamed(/Northwind kickoff/))
  await until('the event', () => $('.event-detail .event-files'))
  seen.push(`files shown: ${files('.event-detail').join(', ')}`)
  await say('…shows the Drive files it links to, each opening in Drive', 3000)

  await press('E', () => key('e'))
  await until('the editor', () => $('.event-editor .event-row-files'))
  await say('Add a file puts one from this Mac in Drive, for the event to link to', 2600)
  const input = $('.event-editor input[type=file]')
  input.click = () => {
    const picked = new DataTransfer()
    picked.items.add(new File([new Uint8Array(2_000_000)], 'Northwind slides.pdf', { type: 'application/pdf' }))
    input.files = picked.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await click($('.event-editor .event-file-add'))
  await until('the slides in the editor', () => files('.event-editor').includes('Northwind slides.pdf'))
  seen.push(`files in the editor: ${files('.event-editor').join(', ')}`)
  await sleep(1200)
  await press('⌘↵', () => keydown($('.event-editor'), 'Enter', { metaKey: true }))
  await until('the editor to close', () => !$('.event-editor'))
  await until('the event with the slides', () => files('.event-detail').includes('Northwind slides.pdf'))
  seen.push(`files after saving: ${files('.event-detail').join(', ')}`)
  await say('Saved, Google Calendar links to it too', 2600)
  await sleep(2500)
  return seen
}
