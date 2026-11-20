// Trackers in mail are found and never loaded, even with images shown, and a shield at the mail's corner lists them; images
// left off keep their places as boxes, and one of them can be shown alone, by a click or a right-click. run.sh prints
// the images the stand-in for the web was asked for: no tracker among them.
async ({ sleep, until, $, say, press, keydown, click, pointAt, row }) => {
  const seen = []
  const line = () => $('.images-off')?.textContent.replace(/\s+/g, ' ').trim() ?? 'nothing'
  const mail = () => $('.mail-frame iframe')?.contentDocument
  const boxes = () => [...(mail()?.querySelectorAll('img[data-blocked-src]') ?? [])]
  const loaded = () => [...(mail()?.images ?? [])].filter((img) => img.getAttribute('src')?.startsWith('http') && img.complete && img.naturalWidth > 0).length
  const box = (name) => boxes().find((img) => img.getAttribute('data-blocked-src').includes(name))

  await until('the Autumn roasts row', () => row(/Autumn roasts/), 50000).catch(() => null)
  await say('A newsletter, with its images off', 1400)
  await click(row(/Autumn roasts/))
  await until('the blocked images', () => $('.images-off') && boxes().length, 50000).catch(() => null)
  await sleep(800)
  seen.push(`line: ${line()}`, `boxes: ${boxes().length}`, `trackers: ${$('.trackers')?.title}`)
  await pointAt($('.trackers'), 600)
  await say('It had two trackers: Mailchimp’s and a hidden pixel', 2600)
  await pointAt(null)

  await say('Each image keeps its place as a box. A click shows one alone', 1600)
  await click(box('Ethiopia'))
  await until('one image loaded', () => loaded() === 1, 50000).catch(() => null)
  await sleep(600)
  seen.push(`after a click: ${loaded()} loaded, ${boxes().length} boxes`)
  await say('Only that one image loaded', 1800)

  await say('A right-click offers the same, here on a linked image')
  const huila = box('Huila')
  await pointAt(huila, 500)
  const r = huila.getBoundingClientRect()
  huila.dispatchEvent(new (huila.ownerDocument.defaultView.MouseEvent)('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }))
  await until('the menu', () => $('.context-menu, [role="menu"]'), 50000).catch(() => null)
  await sleep(700)
  seen.push(`menu: ${[...document.querySelectorAll('[role="menuitem"]')].map((b) => b.firstChild?.textContent).join(' | ')}`)
  await click([...document.querySelectorAll('[role="menuitem"]')].find((b) => /^Show image/.test(b.textContent)))
  await until('two images loaded', () => loaded() === 2, 50000).catch(() => null)
  await sleep(600)
  seen.push(`after Show image: ${loaded()} loaded, ${boxes().length} boxes`)

  await say('Show lets in all the images…', 1400)
  await click([...document.querySelectorAll('.images-off button')].find((b) => b.textContent === 'Show'))
  await until('three images loaded', () => loaded() === 3, 50000).catch(() => null)
  await sleep(900)
  seen.push(`after Show: ${loaded()} loaded; line: ${line()}`)
  await say('…but the trackers still never load', 2400)

  await say('Mail from a sender whose images are allowed', 1400)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await until('the Images load slowly row', () => row(/Images load slowly/), 50000).catch(() => null)
  await click(row(/Images load slowly/))
  await until('the tracker line', () => /GitHub|tracker/.test(line()), 50000).catch(() => null)
  await sleep(800)
  seen.push(`GitHub: ${line()}; ${$('.trackers')?.title}`)
  await pointAt($('.trackers'), 600)
  await say('says its tracker was blocked too', 2400)
  await pointAt(null)
  await say('')
  return seen
}
