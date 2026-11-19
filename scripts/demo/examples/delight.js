// Sending throws a paper plane into the toast, which fades as it goes; done rows slide away, and the inbox's stamp lands
// once the last one is done.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, field, top }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.rows > .list-row')].map((r) => r.querySelector('.subject')?.textContent)
  const done = async () => {
    let sliding
    await press('E', async () => {
      keydown(document.body, 'e')
      await sleep(40)
      sliding = $('.row-ghosts')?.childElementCount
    })
    seen.push(`sliding away: ${sliding}, rows: ${rows().join(' | ')}`)
    await sleep(900)
  }

  await say('Sending', 1400)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'lena@test.local')
  await typeIn(field('Subject'), 'Offsite: second week works')
  await typeIn(top(), 'Hi Lena,\n\nthe second week works for me.', 34)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(6000)
  seen.push(`toast: ${$('.toast')?.textContent}, plane: ${Boolean($('.toast-plane'))}`)
  await say('A plane for mail that has gone, and the toast fades as it goes', 4200)
  seen.push(`toast after: ${$('.toast')?.textContent ?? 'gone'}`)

  await say('Done rows slide away, and the rest close up', 1200)
  for (let i = rows().length; i > 0; i--) await done()
  seen.push(`empty: ${$('.empty')?.textContent}, emptied: ${$('.empty-art')?.classList.contains('emptied')}`)
  await say('All done: the stamp lands', 3000)
  await say('')
  return seen
}
