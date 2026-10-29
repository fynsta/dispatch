// Translate: ⌘K → Translate this message shows a German message in English, in place of its text, and Show original puts
// it back. The provider is a stand-in for Anthropic (scripts/demo/ai-stub.mjs) answering with the seed's reply.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row }) => {
  const seen = []
  const until = async (done, ms = 20000) => {
    for (const end = Date.now() + ms; !done() && Date.now() < end; ) await sleep(100)
  }
  const text = () => $('.reader-message .plain')?.textContent.trim().slice(0, 60)

  await say('A message in German', 1600)
  await click(row(/Mietvertrag/))
  await until(() => $('.reader-message .plain'))
  await sleep(1200)
  seen.push(`opened: ${text()}`)
  await say('⌘K → Translate this message')
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until(() => $('.palette input'))
  await typeIn($('.palette input'), 'translate', 70)
  await sleep(500)
  seen.push(`palette: ${[...document.querySelectorAll('.palette-item')].map((o) => o.textContent).join(' | ')}`)
  await press('↵', () => keyHere('Enter'))
  await until(() => $('.translation-note') && !$('.translation-note[aria-busy]'))
  seen.push(`note: ${$('.translation-note')?.textContent}`)
  seen.push(`translated: ${text()}`)
  await say('In your language, in place of the message', 3000)
  await say('Show original puts it back')
  await click([...document.querySelectorAll('.translation-note button')].find((b) => b.textContent === 'Show original'))
  await sleep(1500)
  seen.push(`original: ${text()}`)
  await say('')
  return seen
}
