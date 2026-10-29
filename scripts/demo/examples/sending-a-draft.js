// A draft in a conversation, sent with its Send button or from the composer, is outlined as sending while Undo can call
// it back, and once sent shows as the message sent.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, row, top }) => {
  const seen = []
  const states = () =>
    [...document.querySelectorAll('.conversation .reader-message')].map((m) => `${m.querySelector('strong')?.textContent} in ${m.dataset.id.split(':')[1]}:${m.classList.contains('is-sending') ? 'sending' : m.classList.contains('is-draft') ? 'draft' : 'message'}${m.querySelector('.draft-tag') ? `(${m.querySelector('.draft-tag').textContent})` : ''}`).join(', ')

  await say('A reply waits in Drafts', 1600)
  await click(row(/Lunch on Thursday/))
  await sleep(1500)
  seen.push(`lunch: ${states()}`)
  await say('Send, from the draft itself')
  await click([...document.querySelectorAll('.draft-actions button')].find((b) => /Send/.test(b.textContent)))
  await sleep(600)
  seen.push(`lunch after Send: ${states()}`)
  await say('Outlined as sending, while Undo can still call it back', 3000)
  await sleep(2500)
  seen.push(`lunch once sent: ${states()}`)
  await say('Sent: now it is a message like any', 2400)

  await say('Another draft, finished in the composer')
  await press('U', () => keydown(document.body, 'u'))
  await sleep(700)
  await click(row(/Q3 numbers/))
  await sleep(1500)
  seen.push(`numbers: ${states()}`)
  await click(button(/Edit draft/))
  await sleep(900)
  await typeIn(top(), 'All good from my side. ', 40)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(700)
  seen.push(`numbers after ⌘↵: composer ${$('.composer') ? 'open' : 'closed'}; ${states()}`)
  await say('The same: sending…', 2600)
  await sleep(2500)
  seen.push(`numbers once sent: ${states()}; it says: ${[...document.querySelectorAll('.conversation .reader-message')].at(-1)?.textContent.match(/All good|I looked/g)}`)
  await say('…then sent', 2600)
  return seen
}
