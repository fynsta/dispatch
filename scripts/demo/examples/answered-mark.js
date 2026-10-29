// A conversation you have answered shows an arrow before who is in it, and one you have forwarded an arrow the other way:
// one answered in another mail app already does, and one answered or forwarded here gets it once it has gone. The number
// after who is in it counts your answers in Sent too.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row, top, field }) => {
  const seen = []
  const marks = () =>
    [...document.querySelectorAll('.list-row')].map((r) => {
      const arrows = [...r.querySelectorAll('.sender > .answered')].map((a) => a.getAttribute('aria-label'))
      return `${r.querySelector('.subject').textContent} [${arrows.join(' ')}] ${r.querySelector('.number')?.textContent ?? 1}`
    })
  const send = () => keyHere('Enter', { metaKey: true })

  await sleep(1200)
  await say('Lena’s lunch invitation was answered from the phone: an arrow, and 2 with the answer in Sent', 3600)
  seen.push(`at the start: ${marks()}`)

  await click(row(/Pitch deck review/))
  await sleep(1500)
  await say('R answers Jonas', 1600)
  await press('R', () => keydown(document.body, 'r'))
  await sleep(1000)
  await typeIn(top(), 'Sure, I’ll look over it tomorrow.', 36)
  await press('⌘↵', send)
  await sleep(6500)
  await press('U', () => keydown(document.body, 'u'))
  await sleep(2500)
  seen.push(`once answered: ${marks()}`)
  await say('Once the reply has gone, his conversation shows the arrow, and 2', 3000)

  await click(row(/Room booking/))
  await sleep(1500)
  await say('F forwards Mia’s room booking to Lena', 1800)
  await press('F', () => keydown(document.body, 'f'))
  await sleep(1200)
  await typeIn(field('To'), 'lena', 80)
  await sleep(600)
  await press('↵', () => keyHere('Enter'))
  await sleep(500)
  await press('⌘↵', send)
  await sleep(6500)
  await press('U', () => keydown(document.body, 'u'))
  await sleep(2500)
  seen.push(`once forwarded: ${marks()}`)
  await say('A forwarded conversation gets an arrow the other way', 3000)
  return seen
}
