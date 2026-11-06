// Read receipts: mail that asks for one says who asks, and sends it at a click; one that comes back says who opened which
// message, and Find message opens it; ⌘⇧R in the composer asks for one; Settings → General says what to do when asked.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, pointAt, button, row, field, top }) => {
  const seen = []
  const ask = () => $('.receipt-ask')?.textContent.trim() ?? 'none'
  const card = () => $('.note.receipt')

  await say('Read receipts', 1600)
  await click(row(/Signed offer/))
  await sleep(1400)
  seen.push(`asks: ${ask()}`)
  await say('Anna asks to know you opened her mail', 2400)
  await click(button(/^Send receipt$/))
  // The backend sends it in real time, slower than the page's clock.
  for (const end = Date.now() + 15000; !/sent to/.test(ask()) && Date.now() < end; ) await sleep(200)
  await sleep(600)
  seen.push(`after Send receipt: ${ask()}`)
  await say('One click sends it, and it isn’t asked again', 2400)

  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(700)
  await click(row(/Return Receipt|Contract/))
  await sleep(1400)
  seen.push(`card: ${card()?.getAttribute('aria-label') ?? 'none'} — ${card()?.querySelector('.note-line.muted')?.textContent ?? ''}`)
  seen.push(`files: ${[...document.querySelectorAll('.reader .file-card-name')].map((f) => f.textContent.trim()).join(', ') || 'none'}`)
  await say('A receipt that comes back says who opened which message', 2800)
  await click(button(/Find message/))
  await sleep(2000)
  seen.push(`Find message opened: ${$('.reader h1, .reader .subject')?.textContent?.trim() ?? 'nothing'}`)
  await say('Find message opens yours', 2000)
  keydown(document.body, 'Escape')
  await sleep(600)

  await say('Asking for one')
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'jonas@test.local')
  await typeIn(field('Subject'), 'Budget for Q4')
  await typeIn(top(), 'Hi Jonas,\n\nthe budget for Q4 is in the shared folder now. Please have a look before Monday.', 34)
  const receipt = $('.composer button[aria-label="Receipt"]')
  await pointAt(receipt, 2400)
  await pointAt(null)
  await press('⌘⇧R', () => keyHere('R', { metaKey: true, shiftKey: true }))
  seen.push(`composer Receipt pressed: ${receipt?.getAttribute('aria-pressed')}`)
  await say('⌘⇧R asks for a read receipt', 2200)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  // Sending waits five seconds, in which Z takes it back.
  await sleep(6500)

  await say('Settings → General: ask each time, always send, or never', 1200)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(900)
  const setting = [...document.querySelectorAll('.settings-body .stacked')].find((el) => el.querySelector('span')?.textContent === 'Read receipts')
  setting?.scrollIntoView({ block: 'center' })
  seen.push(`setting: ${setting?.querySelector('[aria-checked=true]')?.textContent ?? 'not found'}`)
  await pointAt(setting, 2600)
  await pointAt(null)
  await say('')
  return seen
}
