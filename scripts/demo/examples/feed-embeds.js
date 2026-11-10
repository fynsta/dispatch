// A feed item's embeds as links: a YouTube video as its thumbnail under a play button, a chart as a card.
async ({ sleep, $, click, shot }) => {
  const seen = []
  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  for (let i = 0; i < 40 && !$('.list .list-row'); i++) await sleep(250)
  await click($('.list .list-row'))
  let picture = null
  for (let i = 0; i < 40 && !picture?.complete; i++) {
    await sleep(250)
    picture = [...document.querySelectorAll('iframe')].flatMap((f) => [...(f.contentDocument?.querySelectorAll('a img') ?? [])])[0]
  }
  seen.push(`picture: ${picture?.src} ${picture?.naturalWidth}x${picture?.naturalHeight}, link: ${picture?.closest('a')?.href}`)
  await sleep(800)
  await shot('feed-embeds')
  return seen
}
