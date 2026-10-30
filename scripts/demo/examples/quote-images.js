// A reply's quote shows the images the reader shows: off, they stay boxes that show one at a time on a click; shown in
// the reader, or from a sender allowed, they show in the quote too.
async ({ sleep, $, say, press, keydown, click, button, row }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const quote = () => $('.quoted iframe')?.contentDocument
  // Each picture in the quote: shown once it has loaded, or a box.
  const pictures = () => [...(quote()?.querySelectorAll('img') ?? [])].map((img) => (img.hasAttribute('data-blocked-src') ? 'box' : img.complete && img.naturalWidth ? 'shown' : 'loading')).join(', ')
  const reply = async () => {
    await press('R', () => keydown(document.body, 'r'))
    await until(() => button(/^\s*Quoted message$/))
    await click(button(/^\s*Quoted message$/))
    await until(() => quote()?.querySelector('img'))
  }
  try {
    await until(() => row(/Photos from the offsite/))
    await click(row(/Photos from the offsite/))
    await until(() => $('.images-off'))
    await say('Images are off in Anna’s mail', 1800)
    await reply()
    await sleep(800)
    seen.push(`quote, images off: ${pictures()}`)
    await say('…so the reply’s quote keeps them off too: a click shows one', 2600)
    quote().querySelector('img[data-blocked-src]').click()
    await until(() => pictures().startsWith('shown'))
    seen.push(`after a click: ${pictures()}`)
    await sleep(1600)
    await press('Esc', () => keydown(document.activeElement ?? document.body, 'Escape'))
    await sleep(800)

    await say('Allowed in the reader, they show in the quote as well', 2200)
    await click(button(/^Allow sender$/))
    await sleep(1200)
    await reply()
    await until(() => !pictures().includes('box') && !pictures().includes('loading'))
    seen.push(`quote, sender allowed: ${pictures()}`)
    await sleep(3000)
    await say('')
  } catch (e) {
    seen.push(`failed: ${e.message}`)
  }
  return seen
}
