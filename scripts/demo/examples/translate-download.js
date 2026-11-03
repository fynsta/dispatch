// A German message, with German not downloaded for Apple's translation: Translate says so, and Download German asks for
// it with Apple's prompt (here the stand-in in test/fake-translate.ts, which agrees), then translates. Stills: SHOTS=<folder>.
async ({ sleep, $, say, click, row, shot }) => {
  const seen = []
  const until = async (done, ms = 20000) => {
    for (const end = Date.now() + ms; !done() && Date.now() < end; ) await sleep(100)
  }
  const button = (label) => [...document.querySelectorAll('.strip button')].find((b) => b.textContent === label)
  const strip = () => $('.translation-note')?.textContent

  await click(row(/Mietvertrag/))
  await until(() => $('.translate-offer'))
  await sleep(800)
  await say('German isn’t downloaded for Apple’s translation yet')
  await click(button('Translate'))
  await until(() => $('.translation-note.failed'))
  await sleep(1200)
  seen.push(`missing: ${strip()}`)
  await shot('translate-download')
  await say('Download German asks for it with Apple’s prompt', 2000)
  await click(button('Download German'))
  await until(() => $('.reader-message .translation'))
  await sleep(2000)
  seen.push(`then: ${strip()}; text: ${$('.reader-message .translation')?.textContent.slice(0, 50)}`)
  await shot('translate-downloaded')
  await say('')
  return seen
}
