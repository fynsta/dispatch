// Files too large to send go as links to the account's Drive, above the signature, and a pasted link to a document the
// recipients may not open says so before sending. Run with PROVIDERS=1, for the Google account whose Drive the stand-in
// answers.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, field, top, body, paste, act }) => {
  const seen = []
  const markdown = () => body().value.split('\n\n-- \n')[0]
  const files = () => [...document.querySelectorAll('.composer .files .file-card-name')].map((f) => f.textContent.trim())

  await say('A recording too large to send', 1800)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@northwind.test')
  keyHere('Enter')
  await typeIn(field('Subject'), 'Pitch rehearsal')
  await typeIn(top(), 'Hi Anna,\n\nhere is the recording of the rehearsal.', 40)

  // In place of the file picker: a 40 MB video and the notes.
  const input = $('.composer input[type=file]')
  input.click = () => {
    const picked = new DataTransfer()
    picked.items.add(new File([new Uint8Array(40_000_000)], 'Rehearsal.mov', { type: 'video/quicktime' }))
    picked.items.add(new File(['Notes from the rehearsal'], 'Notes.pdf', { type: 'application/pdf' }))
    input.files = picked.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await click($('.composer-foot button[aria-label="Attach"]'))
  await until('the warning', () => $('.too-large'), 6000).catch(() => null)
  seen.push(`files: ${files().join(', ')}`)
  seen.push(`note: ${$('.too-large')?.textContent}`)
  await sleep(1500)

  await say('Shared as a link to Drive instead')
  await click([...document.querySelectorAll('.too-large button')].find((b) => b.textContent === 'Share it as a link'))
  await until('the file replaced', () => !/Rehearsal\.mov/.test(files().join()), 10000).catch(() => null)
  await sleep(600)
  seen.push(`files after: ${files().join(', ')}`)
  seen.push(`text: ${JSON.stringify(markdown())}`)
  seen.push(`too large: ${Boolean($('.too-large'))}`)
  await sleep(1500)

  await say('A document Anna can’t open')
  await act(() => {
    const at = body().value.indexOf('rehearsal.') + 'rehearsal.'.length
    body().setSelectionRange(at, at)
  })()
  await typeIn(body(), '\n\nAnd the budget: ', 40)
  await press('⌘V', () => paste(body(), { 'text/plain': 'https://docs.google.com/spreadsheets/d/1Q3bUdGeTnUmBeRs2026/edit?usp=sharing' }))
  await until('the warning', () => $('.closed-documents'), 6000).catch(() => null)
  seen.push(`named: ${[...body().querySelectorAll('a')].map((a) => a.textContent).join(', ')}`)
  seen.push(`warned: ${$('.closed-documents')?.textContent}`)
  await sleep(2200)

  await say('Sending asks first')
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(400)
  const asked = $('.ask[role=alertdialog]')
  seen.push(`asked: ${asked?.getAttribute('aria-label')}: ${asked?.querySelector('span')?.textContent}`)
  await sleep(2600)
  await press('Esc', () => keydown($('.ask button.primary'), 'Escape'))
  await sleep(600)
  seen.push(`still open: ${Boolean($('.composer'))}`)
  await say('Share it in Drive, or send it anyway', 2200)
  return seen
}
