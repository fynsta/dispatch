async ({ sleep, until, $, say, press, keydown, click }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const state = () =>
    `${$('.beside')?.className}; person button ${$('.top [aria-label="Show person"], .top [aria-label="Hide person"]')?.getAttribute('aria-label') ?? 'none'}; panel ${$('aside.person') ? 'shown' : 'none'}`

  await say('Mail opens below the list', 1600)
  await press('↵', () => keydown(document.body, 'Enter'))
  await sleep(1200)
  seen.push(`message: ${state()}`)
  await say('A message shows its sender beside it', 2000)
  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('Six Colors'), 10000).catch(() => null)
  await click(feedRow('Six Colors'))
  await sleep(1000)
  await press('↵', () => keydown(document.body, 'Enter'))
  await sleep(1200)
  seen.push(`feed item: ${state()}`)
  await say('A feed’s item has nobody to show, so no person button', 2400)
  await press('I', () => keydown(document.body, 'i'))
  await sleep(600)
  seen.push(`after I: ${state()}`)
  await say('')
  return seen
}
