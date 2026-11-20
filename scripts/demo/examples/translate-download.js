// A German message, with German not downloaded for Apple's translation: Translate says so, and Download German asks for
// it with Apple's prompt (here the stand-in in test/fake-translate.ts, which agrees), then translates. Stills: SHOTS=<folder>.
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
  await until('the translation', () => $('.reader-message .translation')).catch(() => null)
  await sleep(2000)
  seen.push(`then: ${strip()}; text: ${$('.reader-message .translation')?.textContent.slice(0, 50)}`)
  await shot('translate-downloaded')
  await say('')
  return seen
}
