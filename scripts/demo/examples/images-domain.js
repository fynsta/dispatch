// The images-off note allows images from the sender's whole domain, so the next sender there shows them at once.
async ({ sleep, $, say, press, keydown, click, button, row }) => {
  const seen = []
  const note = () => ($('.images-off') ? `note: ${[...document.querySelectorAll('.images-off button')].map((b) => b.textContent.trim()).join(' | ')}` : 'no note')

  for (let i = 0; i < 40 && !$('.row'); i++) await sleep(250)
  await sleep(1500)
  await say('Images are off until you allow them', 1800)
  await click(row(/Autumn sale/))
  for (let i = 0; i < 40 && !$('.images-off'); i++) await sleep(250)
  await sleep(800)
  seen.push(`news@shop.test: ${note()}`)
  await say('Allow them for the sender, or for everyone at its domain')
  await click(button(/^Always from shop\.test$/))
  await sleep(1200)
  seen.push(`after Always from shop.test: ${note()}`)
  await say('Another sender at shop.test shows its images at once')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)
  await click(row(/order has shipped/))
  await sleep(1400)
  seen.push(`orders@shop.test: ${note()}`)
  await sleep(800)
  return seen
}
