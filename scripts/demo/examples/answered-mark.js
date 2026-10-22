// A conversation you have answered shows an arrow before who is in it: one answered in another mail app already does,
// and one answered here gets it once the reply has gone.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row, top }) => {
  const seen = []
  const marked = () => [...document.querySelectorAll('.row')].filter((r) => r.querySelector('.sender > .answered')).map((r) => r.querySelector('.subject').textContent)

  await say('Lena’s lunch invitation was answered from the phone: it shows an arrow', 3200)
  seen.push(`answered at the start: ${marked()}`)

  await click(row(/Pitch deck review/))
  await sleep(1500)
  await say('R answers Jonas', 1600)
  await press('R', () => keydown(document.body, 'r'))
  await sleep(1000)
  await typeIn(top(), 'Sure, I’ll look over it tomorrow.', 36)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(6500)
  await press('U', () => keydown(document.body, 'u'))
  await sleep(2500)
  seen.push(`answered once sent: ${marked()}`)
  await say('Once the reply has gone, his conversation shows the arrow too', 3000)
  seen.push(`arrow title: ${$('.row .answered title')?.textContent}`)
  return seen
}
