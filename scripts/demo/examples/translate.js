// Translate: a German message offers itself translated; Translate shows it in English in place of its text, with Apple's
// translation on this Mac, and Show original puts it back. Settings → Reading → Translate with picks AI instead. Never
// for German stops the offer, and Settings → Reading offers it again. ⌘K → Translate this conversation does the same as the
// offer. Apple's translation is a stand-in (test/fake-translate.ts) and the AI provider a stand-in for Anthropic
// (scripts/demo/ai-stub.mjs), each answering with the seed's reply.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const until = async (done, ms = 20000) => {
    for (const end = Date.now() + ms; !done() && Date.now() < end; ) await sleep(100)
  }
  const text = () => $('.reader-message .plain')?.textContent.trim().slice(0, 60)
  const button = (scope, label) => [...document.querySelectorAll(`${scope} button`)].find((b) => b.textContent === label)
  const translated = async () => {
    await click(button('.translate-offer', 'Translate'))
    await until(() => $('.translation-note') && !$('.translation-note[aria-busy]'))
    seen.push(`note: ${$('.translation-note')?.textContent}; text: ${text()}`)
  }
  const settings = async () => {
    await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
    await until(() => $('.settings'))
    await sleep(600)
    await click([...document.querySelectorAll('.settings nav button, .settings [role=tab], .settings a')].find((item) => item.textContent.trim() === 'Reading'))
    await sleep(800)
  }
  const close = async () => {
    await press('Esc', () => keydown(document.body, 'Escape'))
    await sleep(1000)
  }

  await say('A message in German', 1600)
  await click(row(/Mietvertrag/))
  await until(() => $('.reader-message .plain'))
  await sleep(1200)
  seen.push(`offer: ${$('.translate-offer')?.textContent}`)
  await say('Dispatch offers to translate it')
  await translated()
  await say('Apple’s translation, on this Mac, needs no AI', 3000)
  await click(button('.translation-note', 'Show original'))
  await sleep(1000)

  await say('Settings → Reading picks what translates')
  await settings()
  const choice = [...document.querySelectorAll('.stacked')].find((s) => s.textContent.startsWith('Translate with'))
  seen.push(`setting: ${choice?.textContent}`)
  await click(button('.stacked [role=radiogroup]', 'AI'))
  await sleep(1000)
  seen.push(`picked: ${choice?.querySelector('[aria-checked=true]')?.textContent}`)
  await close()
  await say('Now AI translates it')
  await translated()
  await sleep(2000)
  await click(button('.translation-note', 'Show original'))
  await sleep(1000)

  await say('If you read German, never offer it')
  await click(button('.translate-offer', 'Never for German'))
  await sleep(1500)
  seen.push(`after never: offer ${$('.translate-offer') ? 'shown' : 'gone'}`)
  await say('Settings → Reading offers it again')
  await settings()
  await click([...document.querySelectorAll('.setting-link')].find((link) => link.textContent.includes('Not offered to translate')))
  await sleep(800)
  seen.push(`settings: ${$('.set-aside')?.textContent}`)
  await click(button('.set-aside', 'Offer again'))
  await sleep(1000)
  await close()
  seen.push(`back in the message: offer ${$('.translate-offer') ? 'shown' : 'gone'}`)
  await say('')
  return seen
}
