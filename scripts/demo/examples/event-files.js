// The Drive files a Google event links to show with it, and a file from this Mac added in the editor goes to Drive for
// the event to link to. Run with PROVIDERS=1, for the Google account whose calendar and Drive the stand-ins answer.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  const eventNamed = (re) => [...document.querySelectorAll('.week .event')].find((e) => re.test(e.querySelector('.event-title')?.textContent ?? ''))
  const files = (scope) => texts(`${scope} .event-files .file`)

  // The account's calendars, shown as Settings would.
  await press('⌘K', () => key('k', { metaKey: true }))
  await typeIn($('.palette-input input'), 'Manage calendars', 40)
  keyHere('Enter')
  const access = () => [...document.querySelectorAll('.sheet button')].find((b) => /Access its calendars/.test(b.textContent))
  await until('the calendars sheet', () => $('.sheet .calendar-row') || access())
  if (access()) await click(access())
  await until('the calendars', () => $('.sheet .calendar-row'))
  key('Escape')
  await sleep(400)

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
  // In place of the file picker: the slides Anna asked for.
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
  // What Google was given, which the backend's log prints as demo-calendar.
  await sleep(2500)
  return seen
}
