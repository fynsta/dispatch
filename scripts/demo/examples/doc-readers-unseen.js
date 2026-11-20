// A linked document whose readers Drive doesn't show (someone else's file) is named in the note beside one not shared
// with the recipient; sending asks only about the second. Run with PROVIDERS=1 and SHOTS=<folder> for stills.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, field, top, body, paste, shot }) => {
  const seen = []
  await say('Two documents for Anna', 1200)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@northwind.test')
  keyHere('Enter')
  await typeIn(field('Subject'), 'Budget and script')
  await typeIn(top(), 'Hi Anna,\n\nthe budget: ', 20)
  await press('⌘V', () => paste(body(), { 'text/plain': 'https://docs.google.com/spreadsheets/d/1Q3bUdGeTnUmBeRs2026/edit?usp=sharing' }))
  await typeIn(body(), '\n\nand Jonas’s script: ', 20)
  await press('⌘V', () => paste(body(), { 'text/plain': 'https://docs.google.com/document/d/1PiTcHdEcKbYJoNaS2026/edit' }))
  await until('the note', () => $('.closed-documents')?.children.length === 2, 6000).catch(() => null)
  await sleep(600)
  seen.push(`note: ${$('.closed-documents')?.textContent}`)
  seen.push(`buttons: ${[...document.querySelectorAll('.closed-documents button')].map((b) => b.textContent).join(', ')}`)
  await shot('doc-readers-unseen-note')

  await say('Sending asks about the one not shared')
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(500)
  const asked = $('.ask[role=alertdialog]')
  seen.push(`asked: ${asked?.getAttribute('aria-label')}: ${asked?.querySelector('span')?.textContent}`)
  await shot('doc-readers-unseen-asked')
  await press('Esc', () => keydown($('.ask button.primary'), 'Escape'))
  await sleep(400)
  return seen
}
