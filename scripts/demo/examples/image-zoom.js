// A picture in a mail opens larger on a click; a click there zooms it to its own size and pinching zooms between.
// Pinching the mail itself zooms its text.
async ({ sleep, $, say, press, keydown, click, row, until }) => {
  const seen = []
  const frameDoc = () => $('iframe.mail')?.contentDocument
  /** A trackpad pinch as Chromium hands it to the page: wheel events with Ctrl held, `out` for steps of pinching out. */
  async function pinch(el, steps, by = -12) {
    const r = el.getBoundingClientRect()
    for (let i = 0; i < steps; i++) {
      el.dispatchEvent(new el.ownerDocument.defaultView.WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: by, clientX: r.left + r.width * 0.7, clientY: r.top + r.height * 0.4 }))
      await sleep(40)
    }
  }

  await click(await until('the mail', () => row(/New week view/)))
  const picture = await until('the picture', () => [...(frameDoc()?.images ?? [])].find((img) => img.complete && img.naturalWidth))
  seen.push(`cursor on the picture: ${picture.ownerDocument.defaultView.getComputedStyle(picture).cursor}`)
  await say('Clicking a picture in a mail shows it larger', 1800)
  await click(picture)
  const shown = await until('the viewer', () => $('.file-viewer-picture img'))
  seen.push(`viewer: ${$('.file-viewer-name')?.textContent}, save shown: ${Boolean($('.file-viewer-save'))}`)
  await sleep(800)
  await say('A click zooms to its own size, where it was clicked', 1800)
  // `detail` makes click() send the pointer's position, where a plain el.click() sends none.
  await click(shown, { detail: 1 })
  await sleep(600)
  seen.push(`after a click: ${shown.style.width || 'fitted'}, scrolled to ${$('.file-viewer-picture').scrollLeft},${$('.file-viewer-picture').scrollTop}`)
  await sleep(1200)
  await say('Another click fits it again', 1400)
  await click(shown)
  seen.push(`after another: ${shown.style.width || 'fitted'}`)
  await sleep(800)
  await say('Pinching zooms in and out', 1400)
  await pinch(shown, 30, -4)
  seen.push(`after pinching in: ${Math.round(parseFloat(shown.style.width))}px`)
  await sleep(900)
  await pinch(shown, 40, 12)
  seen.push(`after pinching out: ${shown.style.width || 'fitted'}`)
  await sleep(600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(700)
  seen.push(`viewer open: ${Boolean($('.file-viewer'))}`)

  await say('Pinching the mail zooms its text', 1800)
  const before = frameDoc().body.style.zoom || '1'
  await pinch(frameDoc().body.querySelector('p'), 15, -4)
  seen.push(`mail zoom: ${before} → ${Number(frameDoc().body.style.zoom).toFixed(2)}`)
  await sleep(1500)
  await pinch(frameDoc().body.querySelector('p'), 40, 12)
  seen.push(`pinched back: ${frameDoc().body.style.zoom || '1'}`)
  await sleep(1200)
  return seen
}
