// The shield for blocked trackers opens who would have counted the open; Settings → Privacy shows every sender's images,
// and trackers still don't load.
async ({ sleep, until, $, click, keydown, row, shot }) => {
  const seen = []
  const strip = () => $('.strip.images-off')?.textContent
  try {
    await until('the order mail', () => row(/Your order has shipped/))
    await click(row(/Your order has shipped/))
    await until('the trackers shield', () => $('.trackers'))
    await click($('.trackers'))
    await until('the trackers list', () => $('.trackers-list'))
    seen.push(`list: ${[...document.querySelectorAll('.trackers-list li')].map((li) => li.textContent).join(' | ')}`)
    await shot('trackers-open')

    keydown(document.body, ',', { metaKey: true })
    await until('Privacy settings', () => $('#settings-privacy'))
    await click($('#settings-privacy'))
    await until('the privacy page', () => $('.privacy'))
    seen.push(`privacy: ${$('.privacy').textContent.slice(0, 160)}`)
    await shot('settings-privacy')

    await click([...document.querySelectorAll('.privacy [role=radio]')].find((b) => b.textContent === 'Always show'))
    await sleep(400)
    await shot('settings-privacy-always')
    keydown(document.body, 'Escape')
    await sleep(600)
    await until('the images to show', () => !strip()?.includes('Images are off'))
    seen.push(`strip after: ${strip()}`)
    await shot('images-always')
  } catch (e) {
    seen.push(`failed: ${e.message}`, `strip: ${strip()}`)
  }
  return seen
}
