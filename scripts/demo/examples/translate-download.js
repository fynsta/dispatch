async ({ sleep, until, $, say, click, row, shot }) => {
  const seen = []
  const button = (label) => [...document.querySelectorAll('.strip button')].find((b) => b.textContent === label)
  const strip = () => $('.translation-note')?.textContent

  await click(row(/Mietvertrag/))
  await until('the offer', () => $('.translate-offer')).catch(() => null)
  await sleep(800)
  await say('German isn’t downloaded for Apple’s translation yet')
  await click(button('Translate'))
  await until('the failure', () => $('.translation-note.failed')).catch(() => null)
  await sleep(1200)
  seen.push(`missing: ${strip()}`)
  await shot('translate-download')
  await say('Download German asks for it with Apple’s prompt', 2000)
  await click(button('Download German'))
  const body = () => $('.reader-message .plain')
  await until('the translation', () => body()?.querySelector('[data-piece]') && !body().querySelector('[data-dispatch-pending]'))
  await sleep(2000)
  seen.push(`then: ${strip()}; text: ${body().textContent.replace(/\s+/g, ' ')}`)
  await shot('translate-downloaded')
  await say('')
  return seen
}
