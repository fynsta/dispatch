// The count of blocked trackers opens who would have counted the open; Settings → Privacy shows every sender's images,
// and trackers still don't load.
async ({ sleep, $, click, keydown, row, shot }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const strip = () => $('.strip.images-off')?.textContent
  try {
    await until(() => row(/Your order has shipped/))
    await click(row(/Your order has shipped/))
    await until(() => $('.strip .trackers'))
    await click($('.strip .trackers'))
    await until(() => $('.trackers-list'))
    seen.push(`list: ${[...document.querySelectorAll('.trackers-list li')].map((li) => li.textContent).join(' | ')}`)
    await shot('trackers-open')

    keydown(document.body, ',', { metaKey: true })
    await until(() => $('#settings-privacy'))
    await click($('#settings-privacy'))
    await until(() => $('.privacy'))
    seen.push(`privacy: ${$('.privacy').textContent.slice(0, 160)}`)
    await shot('settings-privacy')

    await click([...document.querySelectorAll('.privacy [role=radio]')].find((b) => b.textContent === 'Always show'))
    await sleep(400)
    await shot('settings-privacy-always')
    keydown(document.body, 'Escape')
    await sleep(600)
    await until(() => !strip()?.includes('Images are off'))
    seen.push(`strip after: ${strip()}`)
    await shot('images-always')
  } catch (e) {
    seen.push(`failed: ${e.message}`, `strip: ${strip()}`)
  }
  return seen
}
