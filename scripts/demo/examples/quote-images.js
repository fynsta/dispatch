// A reply's quote shows the images the reader shows: off, they stay boxes that show one at a time on a click; shown in
// the reader, or from a sender allowed, they show in the quote too.
async ({ sleep, until, $, say, press, keydown, click, button, row }) => {
  const seen = []
  const quote = () => $('.quoted iframe')?.contentDocument
  // Each picture in the quote: shown once it has loaded, or a box.
  const pictures = () => [...(quote()?.querySelectorAll('img') ?? [])].map((img) => (img.hasAttribute('data-blocked-src') ? 'box' : img.complete && img.naturalWidth ? 'shown' : 'loading')).join(', ')
  const reply = async () => {
    await press('R', () => keydown(document.body, 'r'))
    await until('the quoted message button', () => button(/^\s*Quoted message$/))
    await click(button(/^\s*Quoted message$/))
    await until('the quote’s images', () => quote()?.querySelector('img'))
  }
  try {
    await until('the photos mail', () => row(/Photos from the offsite/))
    await click(row(/Photos from the offsite/))
    await until('the images-off strip', () => $('.images-off'))
    await say('Images are off in Anna’s mail', 1800)
    await reply()
    await sleep(800)
    seen.push(`quote, images off: ${pictures()}`)
    await say('…so the reply’s quote keeps them off too: a click shows one', 2600)
    quote().querySelector('img[data-blocked-src]').click()
    await until('the pictures shown', () => pictures().startsWith('shown'))
    seen.push(`after a click: ${pictures()}`)
    await sleep(1600)
    await press('Esc', () => keydown(document.activeElement ?? document.body, 'Escape'))
    await sleep(800)

    await say('Allowed in the reader, they show in the quote as well', 2200)
    await click(button(/^Allow sender$/))
    await sleep(1200)
    await reply()
    await until('the pictures loaded', () => !pictures().includes('box') && !pictures().includes('loading'))
    seen.push(`quote, sender allowed: ${pictures()}`)
    await sleep(3000)
    await say('')
  } catch (e) {
    seen.push(`failed: ${e.message}`)
  }
  return seen
}
