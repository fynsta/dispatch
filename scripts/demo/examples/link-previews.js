// A link in a feed's item shows what its page says of itself once the pointer rests on it: Wikipedia's articles and a
// GitHub repository load from the web; a link through a click tracker only says where it goes, as loading it would
// count as a click.
async ({ sleep, $, say, press, keydown, click, pointAt, row }) => {
  const seen = []
  const frame = () => $('.reader iframe')
  const link = (text) => [...(frame()?.contentDocument?.querySelectorAll('a') ?? [])].find((a) => a.textContent.includes(text))
  const tip = () => $('.link-tip')?.innerText.replace(/\s+/g, ' ').trim() ?? 'none'
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await press('G F', () => (keydown(document.body, 'g'), keydown(document.body, 'f')))
  await until('the item', () => row(/Down the Rhine/))
  await click(row(/Down the Rhine/))
  await until('its text', () => link('the Rhine'))
  await sleep(600)

  await say('In a feed, resting the pointer on a link shows what it leads to')
  for (const text of ['the Rhine', 'Lorelei', 'our repository']) {
    await pointAt(link(text), 300)
    await until(`the card of ${text}`, () => $('.link-card'), 15000)
    await sleep(2200)
    seen.push(`${text}: ${tip()}`)
  }

  await say('A link through a click tracker is never loaded: it only says where it goes', 1200)
  await pointAt(link('newsletter'), 2400)
  seen.push(`newsletter: card ${$('.link-card') ? 'shown' : 'none'}; ${tip()}`)
  await pointAt(null)
  await say('')
  return seen
}
