// A reply written with R and sent at once shows in its conversation straight away, outlined as sending while Undo can
// call it back, then as the message sent.
async ({ sleep, say, press, keydown, keyHere, typeIn, click, row, top }) => {
  const seen = []
  const states = () =>
    [...document.querySelectorAll('.conversation .reader-message')].map((m) => `${m.querySelector('strong')?.textContent} in ${m.dataset.id.split(':')[1] || '(not in a folder)'}:${m.classList.contains('is-sending') ? 'sending' : m.classList.contains('is-draft') ? 'draft' : 'message'}`).join(', ')

  await click(row(/Team offsite in May/))
  await sleep(1500)
  seen.push(`before: ${states()}`)
  await say('Reply, and send it right away')
  await press('R', () => keydown(document.body, 'r'))
  await sleep(900)
  await typeIn(top(), 'The second week works best for me. ', 40)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(500)
  seen.push(`after ⌘↵: ${states()}`)
  await say('It shows below at once, outlined while Undo can call it back', 3000)
  await sleep(2500)
  seen.push(`once sent: ${states()}`)
  await say('Sent: now it is a message like any', 2600)
  return seen
}
