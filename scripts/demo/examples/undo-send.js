// Undo send: Z takes a message back in its five seconds, and once sent again it goes once, held by Dispatch's server
// rather than the window, so that it would go though Dispatch quit meanwhile.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row, field, top }) => {
  const seen = []
  const toast = () => $('.toast')?.textContent?.trim() ?? 'no toast'
  const open = () => ($('.composer') ? 'composer open' : 'composer closed')

  await click(row(/Team offsite/))
  await sleep(1200)
  await say('R, a few words, ⌘↵')
  await press('R', () => keydown(document.body, 'r'))
  await sleep(800)
  await typeIn(top(), 'The second week works for me.')
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(600)
  seen.push(`after ⌘↵: ${toast()}, ${open()}`)
  await say('Z takes it back while the seconds last', 2200)
  await press('Z', () => keydown(document.body, 'z'))
  await sleep(900)
  seen.push(`after Z: ${toast()}, ${open()}`)
  await say('Back in the composer, to send again')
  await typeIn(top(), ' Thanks for organising!', 40)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(600)
  seen.push(`sent again: ${toast()}, ${open()}`)
  await say('It goes once the five seconds are up', 2000)
  await sleep(5500)
  seen.push(`then: ${toast()}`)
  await sleep(1000)
  await say('')
  return seen
}
