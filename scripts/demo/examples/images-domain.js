// The images-off note allows images from the sender's whole domain, so the next sender there shows them at once.
async ({ sleep, until, $, say, press, keydown, click, button, row }) => {
  const seen = []
  const note = () => ($('.images-off') ? `note: ${[...document.querySelectorAll('.images-off button')].map((b) => b.textContent.trim()).join(' | ')}` : 'no note')

  await until('the list', () => $('.list-row'), 10000).catch(() => null)
  await sleep(1500)
  await say('Images are off until you allow them', 1800)
  await click(row(/Autumn sale/))
  await until('the images note', () => $('.images-off'), 10000).catch(() => null)
  await sleep(800)
  seen.push(`news@shop.test: ${note()}`)
  await say('Allow them for the sender, or for everyone at its domain')
  await click(button(/^Allow domain$/))
  await sleep(1200)
  seen.push(`after Allow domain: ${note()}`)
  await say('Another sender at shop.test shows its images at once')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)
  await click(row(/order has shipped/))
  await sleep(1400)
  seen.push(`orders@shop.test: ${note()}`)
  await sleep(800)
  return seen
}
